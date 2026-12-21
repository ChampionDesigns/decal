import { callRoute } from '../data/rea-routes.js';
import { WS_CHANNELS } from '../data/rea-ws-channels.js';
import { createStore } from './store.js';
import { valueOf } from './feed-store.js';
import { freshnessOf, READING_FRESHNESS } from '../lib/feed-freshness.js';
import {
    PURGE_PHASE,
    PURGE_STEPS,
    STOPPED_OUTCOME,
    UNKNOWN_OUTCOME,
    isPurgeNeeded,
    isPurgeQueued,
    isPurgeRunning,
    nextStep,
    purgeOutcome,
    refusalReason,
} from '../lib/piston-purge.js';

export const PISTON_PURGE_MAX_ATTEMPTS = 3;
export const START_WINDOW_MS = 5000;
export const QUEUED_WINDOW_MS = 30000;
export const RESULT_WINDOW_MS = 10000;

const UNSUPPORTED_TYPE = 'piston_purge_unsupported';

const saysUnsupported = (result) => result.status === 409
    && Boolean(result.problem) && typeof result.problem === 'object'
    && result.problem.type === UNSUPPORTED_TYPE;

const EMPTY = Object.freeze({
    supported: null,
    status: null,
    needed: false,
    phase: PURGE_PHASE.IDLE,
    step: -1,
    steps: PURGE_STEPS,
    refusal: null,
    outcome: null,
    error: null,
    stopFailed: false,
});

function statusOf(body) {
    const status = body && typeof body === 'object' ? body.status : null;
    return status && typeof status === 'object' ? status : null;
}

function readingOf(state) {
    if (freshnessOf(state) !== READING_FRESHNESS.FRESH) return null;
    const value = valueOf(state);
    if (!value || typeof value.state !== 'string') return null;
    return { state: value.state, substate: typeof value.substate === 'string' ? value.substate : null };
}

export function createPistonPurgeStore({
    transport,
    sockets = null,
    machine = null,
    requestIdle = null,
    setTimer = (fn, ms) => setTimeout(fn, ms),
    endTimer = (id) => clearTimeout(id),
    later = (fn, ms) => {
        const id = setTimer(fn, ms);
        return () => endTimer(id);
    },
    logger = null,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createPistonPurgeStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger && logger.scope ? logger.scope('pistonPurge') : logger;
    const store = createStore({ ...EMPTY }, { label: 'pistonPurge', logger: log });

    let epoch = 0;
    let reading = null;
    let lastSubstate = null;
    let stopRequested = false;
    let stopTaken = false;
    let leftQueue = false;
    let openStops = 0;
    let before = null;
    let startRaw = null;
    let cancelTimer = null;
    let stopSocket = null;
    let stopMachine = null;

    const clearTimer = () => {
        if (cancelTimer) cancelTimer();
        cancelTimer = null;
    };

    const arm = (ms, fn) => {
        clearTimer();
        cancelTimer = later(() => {
            cancelTimer = null;
            return fn();
        }, ms);
    };

    const patch = (next) => {
        const current = store.get();
        const merged = { ...current, ...next };
        merged.needed = merged.supported === true && isPurgeNeeded(merged.status, lastSubstate);
        return store.set(merged);
    };

    const isParkRead = (status) => status.lastResult === 'done' && status.purgeRequired !== false;

    const resultOf = (status) => (status !== null && status.raw !== startRaw && !status.stageCode
        && !isParkRead(status) ? purgeOutcome(status) : null);

    const settleResult = (read) => {
        const current = store.get();
        if (current.phase !== PURGE_PHASE.FINISHED || current.outcome !== null) return;
        patch({ outcome: (read && resultOf(current.status)) || UNKNOWN_OUTCOME });
    };

    const takeBody = (body) => {
        if (!body || typeof body !== 'object') return;
        const supported = body.supported === true;
        const status = supported ? statusOf(body) : null;
        patch({ supported, status });
        const current = store.get();
        const outcome = resultOf(status);
        if (current.phase === PURGE_PHASE.FINISHED && current.outcome === null && outcome !== null) {
            clearTimer();
            patch({ outcome });
        }
    };

    const endStop = () => {
        stopRequested = false;
        stopTaken = false;
        leftQueue = false;
        openStops = 0;
    };

    const refuse = (extra = {}) => {
        clearTimer();
        endStop();
        patch({ phase: PURGE_PHASE.REFUSED, refusal: refusalReason(before, reading), ...extra });
    };

    const finish = () => {
        clearTimer();
        endStop();
        patch({ phase: PURGE_PHASE.FINISHED, step: PURGE_STEPS, outcome: null });
        const mine = epoch;
        arm(RESULT_WINDOW_MS, async () => {
            const read = await readStatus();
            if (mine === epoch) settleResult(read);
        });
        void readStatus();
    };

    const stopQueued = () => {
        clearTimer();
        endStop();
        patch({ phase: PURGE_PHASE.FINISHED, step: PURGE_STEPS, outcome: STOPPED_OUTCOME, stopFailed: false });
    };

    const observe = (next) => {
        reading = next;
        if (next) lastSubstate = next.substate;
        const current = store.get();
        if (current.supported !== true) {
            patch({});
            return;
        }
        const phase = current.phase;
        if (next && isPurgeRunning(next)) {
            if (phase !== PURGE_PHASE.RUNNING) {
                clearTimer();
                if (phase !== PURGE_PHASE.WAITING && phase !== PURGE_PHASE.QUEUED) {
                    startRaw = current.status ? current.status.raw : null;
                }
            }
            patch({
                phase: PURGE_PHASE.RUNNING,
                step: nextStep(phase === PURGE_PHASE.RUNNING ? current.step : -1, next.substate),
                refusal: null,
                outcome: null,
                error: null,
            });
            return;
        }
        if (phase === PURGE_PHASE.WAITING && next && isPurgeQueued(next) && !isPurgeQueued(before)) {
            patch({ phase: PURGE_PHASE.QUEUED });
            arm(QUEUED_WINDOW_MS, refuse);
            return;
        }
        if (phase === PURGE_PHASE.QUEUED && next && !isPurgeQueued(next)) {
            if (stopTaken) stopQueued();
            else if (stopRequested) {
                leftQueue = true;
                patch({});
            } else refuse();
            return;
        }
        if (phase === PURGE_PHASE.RUNNING) {
            if (next && isPurgeQueued(next)) {
                patch({ phase: PURGE_PHASE.FINISHING, step: PURGE_STEPS });
                return;
            }
            if (next) finish();
            return;
        }
        if (phase === PURGE_PHASE.FINISHING && next && !isPurgeQueued(next)) {
            finish();
            return;
        }
        patch({});
    };

    async function readStatus() {
        const mine = epoch;
        let result;
        try {
            result = await callRoute(transport, 'getMachinePistonPurge');
        } catch (error) {
            if (log && log.warn) log.warn(`piston purge read threw: ${error && error.message}`);
            return false;
        }
        if (mine !== epoch) return false;
        if (result.ok) {
            takeBody(result.data);
            return true;
        }
        if (result.status === 404 && store.get().supported === null) {
            patch({ supported: false, status: null });
        }
        return false;
    }

    const openSocket = () => {
        if (stopSocket || !sockets || typeof sockets.channel !== 'function') return;
        const handle = sockets.channel({
            key: 'pistonPurge',
            path: WS_CHANNELS.pistonPurge.path,
            channel: WS_CHANNELS.pistonPurge,
            maxAttempts: PISTON_PURGE_MAX_ATTEMPTS,
        });
        stopSocket = handle && typeof handle.subscribe === 'function'
            ? handle.subscribe((frame) => takeBody(frame))
            : null;
    };

    const closeSocket = () => {
        if (typeof stopSocket === 'function') stopSocket();
        stopSocket = null;
    };

    return {
        get: store.get,
        subscribe: store.subscribe,

        async load() {
            await readStatus();
            if (store.get().supported !== false) openSocket();
            return store.get();
        },

        attach() {
            if (!stopMachine && machine && typeof machine.subscribe === 'function') {
                stopMachine = machine.subscribe((state) => observe(readingOf(state)));
            }
            if (store.get().supported === true) openSocket();
        },

        detach() {
            closeSocket();
            if (typeof stopMachine === 'function') stopMachine();
            stopMachine = null;
            clearTimer();
        },

        forget() {
            epoch += 1;
            closeSocket();
            clearTimer();
            reading = null;
            lastSubstate = null;
            endStop();
            before = null;
            startRaw = null;
            store.set({ ...EMPTY });
        },

        async start() {
            const current = store.get();
            if (current.supported !== true) return current;
            if ([PURGE_PHASE.SENDING, PURGE_PHASE.WAITING, PURGE_PHASE.QUEUED,
                PURGE_PHASE.RUNNING, PURGE_PHASE.FINISHING].includes(current.phase)) return current;
            const mine = ++epoch;
            before = reading;
            endStop();
            startRaw = current.status ? current.status.raw : null;
            patch({
                phase: PURGE_PHASE.SENDING, step: -1, refusal: null, outcome: null, error: null, stopFailed: false,
            });
            let result;
            try {
                result = await callRoute(transport, 'postMachinePistonPurge');
            } catch (error) {
                result = { ok: false, status: null, message: error && error.message };
            }
            if (mine !== epoch) return store.get();
            if (store.get().phase !== PURGE_PHASE.SENDING) return store.get();
            if (!result.ok) {
                if (saysUnsupported(result)) {
                    closeSocket();
                    return patch({ supported: false, status: null, phase: PURGE_PHASE.IDLE });
                }
                if (result.status === 409) {
                    endStop();
                    return patch({
                        phase: PURGE_PHASE.IDLE, step: -1, refusal: null, outcome: null, error: null, stopFailed: false,
                    });
                }
                if (log && log.warn) log.warn(`piston purge request failed: ${result.message}`);
                return patch({ phase: PURGE_PHASE.FAILED, error: result.status ?? null });
            }
            patch({ phase: PURGE_PHASE.WAITING });
            arm(START_WINDOW_MS, refuse);
            if (reading) observe(reading);
            return store.get();
        },

        async stop() {
            if (typeof requestIdle !== 'function') return store.get();
            const mine = epoch;
            stopRequested = true;
            openStops += 1;
            let sent = false;
            try {
                sent = (await requestIdle()) === true;
            } catch (error) {
                if (log && log.warn) log.warn(`piston purge stop threw: ${error && error.message}`);
            }
            if (mine !== epoch) return store.get();
            openStops = Math.max(0, openStops - 1);
            const ended = leftQueue && store.get().phase === PURGE_PHASE.QUEUED;
            if (sent) {
                stopTaken = true;
                if (ended) stopQueued();
                else patch({ stopFailed: false });
                return store.get();
            }
            if (openStops > 0) return store.get();
            if (stopTaken && store.get().phase === PURGE_PHASE.QUEUED) return store.get();
            if (ended) {
                refuse({ stopFailed: true });
                return store.get();
            }
            endStop();
            return patch({ stopFailed: true });
        },

        dismiss() {
            const phase = store.get().phase;
            if (phase === PURGE_PHASE.FINISHED || phase === PURGE_PHASE.REFUSED
                || phase === PURGE_PHASE.FAILED) {
                clearTimer();
                patch({
                    phase: PURGE_PHASE.IDLE, step: -1, refusal: null, outcome: null, error: null, stopFailed: false,
                });
            }
            return store.get();
        },

        observe,
    };
}
