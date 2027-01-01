

import { callRoute } from '../data/rea-routes.js';
import { MACHINE_STATE } from '../data/machine-state.js';
import { createStartRefusalWatch } from './start-refusal-watch.js';
import { createStore } from './store.js';

/**
 * The machine's state and substate, and how stale the last frame is.
 */
export const REQUEST_STATUS = Object.freeze({
    IDLE: 'idle',
    SENDING: 'sending',
    /** 200. The request reached the machine. NOT "the machine is in that state". */
    SENT: 'sent',
    /** A typed 400, with the server's own body in `problem`, or a start that the machine
     *  refused, with its code in `reason`. */
    REFUSED: 'refused',
    /** Anything else. */
    FAILED: 'failed',
});

const STARTS = new Set([
    MACHINE_STATE.ESPRESSO, MACHINE_STATE.HOT_WATER, MACHINE_STATE.STEAM, MACHINE_STATE.FLUSH, MACHINE_STATE.AIR_PURGE,
]);

const SUPERSEDED_ERROR = 'Machine write was superseded';

const isSuperseded = (result) => result.status === 409
    && Boolean(result.problem) && typeof result.problem === 'object'
    && result.problem.error === SUPERSEDED_ERROR;

const EMPTY_STATE = Object.freeze({
    status: REQUEST_STATUS.IDLE,
    /** The state name asked for, or null. */
    requested: null,
    /** The server's own refusal body, verbatim, or null. */
    problem: null,
    reason: null,
    error: null,
    at: null,
});

export function createMachineStateStore({ transport, logger = null, now = () => Date.now(), later = null } = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createMachineStateStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger && logger.scope ? logger.scope('machineState') : logger;
    const store = createStore({ ...EMPTY_STATE }, { label: 'machineState', logger: log });
    const refusals = createStartRefusalWatch({ transport, later, logger: log });
    let latest = 0;

    async function watchStart(state, before, ticket) {
        const reason = await refusals.reasonAfter(before, () => ticket === latest);
        if (reason === null) return;
        store.set({ ...EMPTY_STATE, status: REQUEST_STATUS.REFUSED, requested: state, reason, at: now() });
    }

    return {
        subscribe(listener) { return store.subscribe(listener); },
        get() { return store.get(); },

        async request(state, { explain = true } = {}) {
            if (typeof state !== 'string' || state === '') return store.get();
            const ticket = ++latest;
            store.set({ ...EMPTY_STATE, status: REQUEST_STATUS.SENDING, requested: state, at: now() });
            const before = explain && later && STARTS.has(state) ? await refusals.read() : null;
            if (ticket !== latest) return store.get();
            const result = await callRoute(transport, 'putMachineStateByNewState', {
                params: { newState: state },
            });
            if (ticket !== latest) {
                if (log && log.info) log.info(`state '${state}' answered after a later request`);
                return store.get();
            }
            if (isSuperseded(result)) {
                if (log && log.info) log.info(`state '${state}' superseded`);
                return store.set({ ...EMPTY_STATE, at: now() });
            }
            if (result.ok) {
                void watchStart(state, before, ticket);
                return store.set({ ...EMPTY_STATE, status: REQUEST_STATUS.SENT, requested: state, at: now() });
            }
            if (result.status === 400) {
                if (log && log.info) log.info(`state '${state}' refused: ${result.message}`);
                return store.set({
                    ...EMPTY_STATE,
                    status: REQUEST_STATUS.REFUSED,
                    requested: state,
                    problem: result.problem ?? null,
                    at: now(),
                });
            }
            if (log && log.warn) log.warn(`state '${state}' failed: ${result.message}`);
            return store.set({
                ...EMPTY_STATE, status: REQUEST_STATUS.FAILED, requested: state, error: result, at: now(),
            });
        },

        clear() { return store.set({ ...EMPTY_STATE, at: now() }); },

        stop() { store.destroy(); },
    };
}
