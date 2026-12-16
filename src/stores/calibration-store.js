/**
 * The two calibration surfaces, over four routes.
 */

import { monotonicNow } from '../lib/monotonic.js';
import { callRoute } from '../data/rea-routes.js';
import { createStore } from './store.js';

const NOOP_LOGGER = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} });

/** `ScaleCalibrationStep`, in wire order (`scale_calibration.dart:1-18`). */
export const CAL_STEP = Object.freeze({
    IDLE: 'idle',
    ZEROING: 'zeroing',
    CAL_LATCH: 'calLatch',
    TARING: 'taring',
    COMPLETE: 'complete',
    ERROR: 'error',
});

/** `ScaleCalibrationSubState` (`:20-35`). */
export const CAL_SUBSTATE = Object.freeze({
    SETTLING: 'settling',
    AVERAGING: 'averaging',
    DONE: 'done',
    ERROR: 'error',
});

export const CAL_STATUS = Object.freeze([
    'ok', 'incomplete', 'noZero', 'notSettled', 'badWeight',
    'badDelta', 'illConditioned', 'outOfRange', 'notIsolated',
]);

/** The 0xFF sentinel. "Nothing has run", never "everything is fine". */
export const CAL_STATUS_NONE = 'none';

/** `ScaleCalibrationCell` (`:60-74`) — the auto-detection's answer. */
export const CAL_CELL = Object.freeze(['none', 'a', 'b']);

/** The three commands the handler accepts. Anything else is a documented 400. */
export const CAL_COMMAND = Object.freeze({ ABORT: 'abort', ZERO: 'zero', LATCH: 'latch' });

/** What this store knows about the load cells. */
export const CAL_LOAD = Object.freeze({
    NOT_LOADED: 'notLoaded',
    READY: 'ready',
    /** 404 — `_bengleFirmwareGate(de1, 'scaleCalibration')`. The wizard must not render. */
    UNSUPPORTED: 'unsupported',
    /** The request never landed, or the body was not a state. */
    UNAVAILABLE: 'unavailable',
});

/** Why a command did not take. `REJECTED` is the machine's own 409. */
export const CAL_REFUSAL = Object.freeze({
    REJECTED: 'rejected',
    BAD_REQUEST: 'badRequest',
    UNSUPPORTED: 'unsupported',
    FAILED: 'failed',
    NOT_READY: 'notReady',
    NOT_STARTED: 'notStarted',
});

/** Where the last command is. Only a step change read after the command counts as a start. */
export const CAL_COMMAND_PHASE = Object.freeze({
    SENDING: 'sending',
    WAITING: 'waiting',
    STARTED: 'started',
    NOT_STARTED: 'notStarted',
    SENT: 'sent',
    REFUSED: 'refused',
});

const NOT_READY_REASON = 'notReady';

const LEADS_TO = Object.freeze({
    [CAL_COMMAND.ZERO]: CAL_STEP.ZEROING,
    [CAL_COMMAND.LATCH]: CAL_STEP.CAL_LATCH,
    [CAL_COMMAND.ABORT]: CAL_STEP.IDLE,
});

const UNKNOWN_STATE = Object.freeze({
    step: CAL_STEP.IDLE,
    detectedCell: 'none',
    subState: CAL_SUBSTATE.SETTLING,
    secondsRemaining: 0,
    status: CAL_STATUS_NONE,
});

const EMPTY = Object.freeze({
    load: CAL_LOAD.NOT_LOADED,
    /** The machine's own five fields, or null when nothing has been read. */
    state: null,
    /** The last refusal, with the machine's `reason` where it gave one. */
    refusal: null,
    reason: null,
    /** The last command: its name, its number and its phase. */
    command: null,
    /** True when a working step has shown the same countdown for the stall time. */
    stalled: false,
    /** The flow-calibration factor, or null. A separate route, a separate absence. */
    flowMultiplier: null,
    flowLoaded: false,
    version: 0,
});

/** In progress exactly as ReaPrime defines it (`scale_calibration.dart:101-103`). */
export const isCalibrationInProgress = (state) => !!state
    && (state.step === CAL_STEP.ZEROING || state.step === CAL_STEP.CAL_LATCH);

/** Terminal exactly as ReaPrime defines it (`:105-107`). */
export const isCalibrationTerminal = (state) => !!state
    && (state.step === CAL_STEP.COMPLETE || state.step === CAL_STEP.ERROR);

export function readCalibrationState(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const { step, detectedCell, subState, secondsRemaining, status } = body;
    if (typeof step !== 'string' || typeof detectedCell !== 'string'
        || typeof subState !== 'string' || typeof status !== 'string'
        || !Number.isFinite(secondsRemaining)) return null;
    return Object.freeze({
        step, detectedCell, subState, status,
        secondsRemaining: Math.max(0, Math.trunc(secondsRemaining)),
    });
}

export function createCalibrationStore({
    transport,
    logger = NOOP_LOGGER,
    pollMs = 1000,
    confirmMs = 500,
    confirmLimitMs = 3000,
    stallMs = 30000,
    now = monotonicNow,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    clearTimer = (id) => clearTimeout(id),
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createCalibrationStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger.scope ? logger.scope('calibration') : logger;
    const store = createStore({ ...EMPTY }, { label: 'calibration', logger: log, freeze: false });

    let ticket = null;
    let stopped = false;

    let sent = 0;
    let waiting = null;
    const confirmReads = Math.max(1, Math.floor(confirmLimitMs / confirmMs));
    let progressKey = null;
    let progressSince = 0;

    /* A generation for the machine, a number for every read and command, and one queue,
     * so an answer a newer one has replaced is discarded rather than published. */
    let epoch = 0;
    let issued = 0;
    let newestAnswer = 0;
    let commands = Promise.resolve();
    const enqueue = (run) => {
        const answer = commands.then(run, run);
        commands = answer.then(() => {}, () => {});
        return answer;
    };
    const STALE = Symbol('a calibration answer a newer one has replaced');

    const publish = (patch) => store.set({ ...store.get(), ...patch, version: store.get().version + 1 });

    /** Disarm. Called on every terminal state, every failure and every teardown. */
    function disarm() {
        if (ticket !== null) clearTimer(ticket);
        ticket = null;
    }

    function arm(state) {
        disarm();
        if (stopped || !isCalibrationInProgress(state)) return;
        ticket = setTimer(() => { ticket = null; void api.read(); }, pollMs);
    }

    function setPhase(phase, patch = {}) {
        const { command } = store.get();
        if (!command) return;
        publish({ command: Object.freeze({ ...command, phase }), ...patch });
    }

    const moved = (from, state) => state.step !== from
        && (from !== null || isCalibrationInProgress(state));

    /** Decide from a state whether the command started, and what to read next. */
    function follow(state, op) {
        if (waiting === null) {
            arm(state);
            return;
        }
        if (op <= waiting.op) {
            confirmLater();
            return;
        }
        if (moved(waiting.from, state)) {
            waiting = null;
            setPhase(CAL_COMMAND_PHASE.STARTED, { refusal: null, reason: null });
            arm(state);
            return;
        }
        if (waiting.reads >= confirmReads) {
            const { name } = waiting;
            waiting = null;
            log.warn(`scaleCalibration ${name}: the step did not change`);
            setPhase(CAL_COMMAND_PHASE.NOT_STARTED, { refusal: CAL_REFUSAL.NOT_STARTED });
            arm(state);
            return;
        }
        confirmLater();
    }

    function confirmLater() {
        disarm();
        if (stopped || waiting === null) return;
        ticket = setTimer(() => {
            ticket = null;
            if (waiting) waiting.reads += 1;
            void api.read();
        }, confirmMs);
    }

    function stallOf(state) {
        if (!isCalibrationInProgress(state)) {
            progressKey = null;
            return false;
        }
        if (progressKey === null || progressKey.step !== state.step
            || progressKey.seconds !== state.secondsRemaining) {
            progressKey = { step: state.step, seconds: state.secondsRemaining };
            progressSince = now();
        }
        return now() - progressSince >= stallMs;
    }

    /** Take a state from any reply that carries one, and re-arm from what it says. */
    function absorb(body, op, asOf, patch = {}) {
        const state = readCalibrationState(body);
        if (state === null) return null;
        if (asOf !== epoch) {
            log.info('discarding a calibration state for a machine that is gone');
            return STALE;
        }
        if (op < newestAnswer) {
            log.info('discarding a calibration state a newer answer has replaced');
            return STALE;
        }
        newestAnswer = op;
        publish({ load: CAL_LOAD.READY, state, stalled: stallOf(state), ...patch });
        follow(state, op);
        return state;
    }

    async function send(command, weightGrams, asOf) {
        if (asOf !== epoch) {
            log.info(`a queued calibration ${command} was dropped: the machine it was made against is gone`);
            return Object.freeze({ ok: false, refusal: null, reason: null });
        }
        const body = command === CAL_COMMAND.LATCH
            ? { command, weightGrams }
            : { command };
        const before = store.get().state;
        waiting = null;
        sent += 1;
        publish({ command: Object.freeze({ name: command, seq: sent, phase: CAL_COMMAND_PHASE.SENDING }) });
        const result = await callRoute(transport, 'putMachineScaleCalibration', { body });
        if (asOf !== epoch) {
            log.info(`discarding a calibration ${command} answer for a machine that is gone`);
            return Object.freeze({ ok: false, refusal: null, reason: null });
        }

        const problem = result.problem && typeof result.problem === 'object' ? result.problem : null;
        const said = result.ok
            ? readCalibrationState(result.data && result.data.state)
            : readCalibrationState(problem && problem.state);
        const reason = problem && typeof problem.reason === 'string' ? problem.reason : null;

        if (result.ok || (result.status === 409 && reason !== NOT_READY_REASON)) {
            const from = before ? before.step : (said ? said.step : null);
            const op = ++issued;
            const resting = command === CAL_COMMAND.ABORT
                && (from === CAL_STEP.IDLE || from === CAL_STEP.COMPLETE);
            const startedNow = said !== null && moved(from, said)
                && (result.ok || said.step === LEADS_TO[command]);
            const phase = resting
                ? CAL_COMMAND_PHASE.SENT
                : (startedNow ? CAL_COMMAND_PHASE.STARTED : CAL_COMMAND_PHASE.WAITING);
            const refused = !result.ok && !startedNow;
            const refusal = refused ? CAL_REFUSAL.REJECTED : null;
            const outcome = { refusal, reason: refused ? reason : null };
            if (phase === CAL_COMMAND_PHASE.WAITING) waiting = { name: command, from, op, reads: 0 };
            const taken = absorb(said, op, asOf, {
                command: Object.freeze({ ...store.get().command, phase }),
                ...outcome,
            });
            if (taken === null || taken === STALE) setPhase(phase, outcome);
            if (taken === null && waiting) confirmLater();
            return Object.freeze({ ok: result.ok, refusal, reason: refused ? reason : null });
        }

        if (result.status === 409) {
            absorb(said, ++issued, asOf);
            setPhase(CAL_COMMAND_PHASE.REFUSED, { refusal: CAL_REFUSAL.NOT_READY, reason });
            return Object.freeze({ ok: false, refusal: CAL_REFUSAL.NOT_READY, reason });
        }
        setPhase(CAL_COMMAND_PHASE.REFUSED);
        disarm();
        const refusal = result.status === 404
            ? CAL_REFUSAL.UNSUPPORTED
            : (result.status === 400 ? CAL_REFUSAL.BAD_REQUEST : CAL_REFUSAL.FAILED);
        if (refusal === CAL_REFUSAL.UNSUPPORTED) publish({ load: CAL_LOAD.UNSUPPORTED, state: null });
        const error = problem && typeof problem.error === 'string' ? problem.error : null;
        publish({ refusal, reason: error });
        log.warn(`scaleCalibration ${command} refused: ${result.status ?? 'no status'}`);
        return Object.freeze({ ok: false, refusal, reason: error });
    }

    const api = {
        subscribe: (listener) => store.subscribe(listener),
        get: () => store.get(),

        /** The machine's five fields, or null. */
        state: () => store.get().state,

        /** True while the machine reports it is working. */
        get busy() { return isCalibrationInProgress(store.get().state); },

        /**
         * Read the calibration state. 404 is the feature gate — hide the wizard.
         */
        async read() {
            const asOf = epoch;
            const op = ++issued;
            const result = await callRoute(transport, 'getMachineScaleCalibration');
            const outranked = () => {
                if (asOf !== epoch) {
                    log.info('discarding a calibration read for a machine that is gone');
                    return true;
                }
                if (op < newestAnswer) {
                    log.info('discarding a calibration read a newer answer has replaced');
                    return true;
                }
                return false;
            };
            if (!result.ok) {
                if (outranked()) return store.get();
                newestAnswer = op;
                disarm();
                if (waiting) {
                    waiting = null;
                    setPhase(CAL_COMMAND_PHASE.NOT_STARTED);
                }
                const load = result.status === 404 ? CAL_LOAD.UNSUPPORTED : CAL_LOAD.UNAVAILABLE;
                log.info(`scaleCalibration read: ${load} (${result.status ?? 'no status'})`);
                return publish({ load, state: null });
            }
            const taken = absorb(result.data, op, asOf);
            if (taken === STALE) return store.get();
            if (taken === null) {
                if (outranked()) return store.get();
                newestAnswer = op;
                disarm();
                log.warn('scaleCalibration answered a body that is not a state');
                return publish({ load: CAL_LOAD.UNAVAILABLE, state: null });
            }
            return store.get();
        },

        async command(command, weightGrams = null) {
            const asOf = epoch;
            return enqueue(() => send(command, weightGrams, asOf));
        },

        /** The three, named. Nothing above this store spells a command string. */
        zero: () => api.command(CAL_COMMAND.ZERO),
        latch: (weightGrams) => api.command(CAL_COMMAND.LATCH, weightGrams),
        abort: () => api.command(CAL_COMMAND.ABORT),

        /** `GET /api/v1/machine/calibration` -> `{flowMultiplier}`. */
        async readFlow() {
            const asOf = epoch;
            const result = await callRoute(transport, 'getMachineCalibration');
            if (asOf !== epoch) {
                log.info('discarding a flow calibration read for a machine that is gone');
                return store.get();
            }
            if (!result.ok) {
                log.info(`flow calibration read failed: ${result.status ?? 'no status'}`);
                return publish({ flowLoaded: true, flowMultiplier: null });
            }
            const value = result.data && typeof result.data === 'object'
                ? result.data.flowMultiplier
                : null;
            return publish({
                flowLoaded: true,
                flowMultiplier: Number.isFinite(value) ? value : null,
            });
        },

        async writeFlow(flowMultiplier) {
            if (!Number.isFinite(flowMultiplier)) return false;
            const asOf = epoch;
            const result = await callRoute(transport, 'postMachineCalibration', {
                body: { flowMultiplier },
            });
            if (asOf !== epoch) {
                log.info('a flow calibration write was made against a machine that is gone');
                return false;
            }
            if (!result.ok) {
                log.warn(`flow calibration write refused: ${result.status ?? 'no status'}`);
                return false;
            }
            await api.readFlow();
            return true;
        },

        clearRefusal() {
            if (store.get().refusal === null) return store.get();
            return publish({ refusal: null, reason: null });
        },

        /** The machine went away. */
        forget() {
            epoch += 1;
            waiting = null;
            progressKey = null;
            disarm();
            store.set({ ...EMPTY });
        },

        stop() {
            stopped = true;
            waiting = null;
            epoch += 1;
            disarm();
            store.destroy();
        },
    };

    return api;
}
