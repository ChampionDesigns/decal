import { callRoute } from '../data/rea-routes.js';
import { createStore } from './store.js';
import { READ_EVERY_MS, readingOf } from './descale-store.js';
import { DESCALE_PENDING, isDescaleState, isTankCheck, readDescaleStatus } from '../lib/descale.js';

export const RETRY_EVERY_MS = 5000;

const NO_READING = Object.freeze({ machineState: null, substate: null });

export function createDescaleWatch({ transport, machine, call = callRoute, later, logger = null } = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createDescaleWatch: a transport must be injected (see createReaTransport)');
    }
    if (typeof later !== 'function') throw new Error('createDescaleWatch: a timer must be injected');
    const log = logger && logger.scope ? logger.scope('descale watch') : logger;
    const store = createStore({ tankCheck: false }, { label: 'descaleWatch', logger: log });

    let round = 0;
    let open = false;
    let busy = false;
    let active = false;
    let reading = NO_READING;
    let cancelNext = null;
    let stopMachine = null;

    const say = (tankCheck) => {
        if (store.get().tankCheck !== tankCheck) store.set({ tankCheck });
    };
    const halt = () => {
        round += 1;
        busy = false;
        if (cancelNext) cancelNext();
        cancelNext = null;
    };

    async function ask() {
        try {
            return await call(transport, 'getMachineDescale');
        } catch (error) {
            if (log && log.warn) log.warn(`the descale read threw: ${error && error.message}`);
            return { ok: false };
        }
    }

    async function read() {
        if (!open || busy || reading.machineState === null) return;
        if (cancelNext) cancelNext();
        cancelNext = null;
        const mine = round;
        busy = true;
        const result = await ask();
        if (mine !== round) return;
        busy = false;
        const status = result.ok ? readDescaleStatus(result.data) : null;
        if (status) {
            active = status.step !== 0 || status.prompt !== 0;
            say(isTankCheck(status));
        }
        const running = active || isDescaleState(true, reading.machineState);
        if (!running && status) return;
        cancelNext = later(() => {
            cancelNext = null;
            void read();
        }, running ? READ_EVERY_MS : RETRY_EVERY_MS);
    }

    function take(state) {
        const before = reading;
        reading = readingOf(state);
        const { machineState, substate } = reading;
        const back = before.machineState === null;
        const moved = machineState !== before.machineState || substate !== before.substate;
        if (back || (moved && (isDescaleState(true, machineState) || substate === DESCALE_PENDING))) void read();
    }

    return {
        get: store.get,
        subscribe: store.subscribe,

        open() {
            if (open || !machine || typeof machine.subscribe !== 'function') return;
            open = true;
            if (typeof machine.get === 'function') take(machine.get());
            stopMachine = machine.subscribe(take);
        },

        close() {
            if (!open) return;
            open = false;
            if (typeof stopMachine === 'function') stopMachine();
            stopMachine = null;
            reading = NO_READING;
            halt();
        },

        forget() {
            halt();
            active = false;
            say(false);
            void read();
        },
    };
}
