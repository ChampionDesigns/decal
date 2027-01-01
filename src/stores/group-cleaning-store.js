import { callRoute } from '../data/rea-routes.js';
import { MACHINE_STATE } from '../data/machine-state.js';
import { createStore } from './store.js';
import { READ_EVERY_MS, REFUSED_AFTER_MS, readingOf } from './descale-store.js';
import {
    COMMAND, SCREEN, cleaningScreen, isCleaningOn, isWorking, readCleaningStatus, refusalWords, userScreenOf,
} from '../lib/group-cleaning.js';

const NOT_ACCEPTED = 'The machine did not accept this.';
const COMMAND_SCREEN = Object.freeze({
    [COMMAND.CHOOSE]: SCREEN.CHOOSE, [COMMAND.PREPARE]: SCREEN.PREPARE, [COMMAND.AGAIN]: SCREEN.AGAIN,
});

const EMPTY = Object.freeze({
    status: null,
    machineState: null,
    left: null,
    view: null,
    run: null,
    starting: false,
    refused: null,
    lost: false,
    lostInRun: false,
    answered: false,
});

export function createGroupCleaningStore({
    transport,
    machine = null,
    supported = () => false,
    canFlush = () => false,
    requestState = null,
    call = callRoute,
    now = () => Date.now(),
    later,
    logger = null,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createGroupCleaningStore: a transport must be injected (see createReaTransport)');
    }
    if (typeof later !== 'function') throw new Error('createGroupCleaningStore: a timer must be injected');
    const log = logger && logger.scope ? logger.scope('group cleaning') : logger;
    const store = createStore({ ...EMPTY }, { label: 'groupCleaning', logger: log });

    let epoch = 0;
    let pages = 0;
    let round = 0;
    let start = null;
    let leftCleaning = false;
    let endsAt = null;
    let cancelNext = null;
    let cancelTick = null;
    let stopMachine = null;

    const patch = (next) => store.set({ ...store.get(), ...next });

    async function ask(id, options) {
        try {
            return await call(transport, id, options);
        } catch (error) {
            if (log && log.warn) log.warn(`${id} threw: ${error && error.message}`);
            return { ok: false };
        }
    }

    async function request(state) {
        try {
            return typeof requestState === 'function' && (await requestState(state)) === true;
        } catch (error) {
            if (log && log.warn) log.warn(`the request for ${state} threw: ${error && error.message}`);
            return false;
        }
    }

    function stopCount() {
        cancelTick?.();
        cancelTick = null;
    }

    function countOn() {
        cancelTick = later(() => {
            const left = Math.max(0, Math.ceil((endsAt - now()) / 1000));
            patch({ left });
            if (left > 0) countOn();
        }, 1000);
    }

    async function refusals() {
        const result = await ask('getMachineStartRefusal');
        return result.ok && Number.isInteger(result.data?.count) ? result.data : null;
    }

    async function judgeStart() {
        const watched = start;
        const after = await refusals();
        if (start !== watched) return;
        const isNew = after !== null && watched.count !== null && after.count !== watched.count;
        if (!isNew && now() - watched.at < REFUSED_AFTER_MS) return;
        start = null;
        patch({ starting: false, refused: refusalWords(isNew ? after.reason : null) });
    }

    async function read() {
        const mine = epoch;
        const result = await ask('getMachineCleaning');
        if (mine !== epoch) return;
        const status = result.ok ? readCleaningStatus(result.data) : null;
        stopCount();
        if (!status) {
            patch({ lost: true, lostInRun: store.get().lostInRun || isWorking(store.get()) });
            return;
        }
        const { machineState, view, lostInRun } = store.get();
        const works = isWorking({ status, machineState });
        const left = isCleaningOn(status) ? status.secondsLeft : null;
        patch({
            status,
            left,
            lost: false,
            answered: true,
            lostInRun: lostInRun && !works && !status.safeToOpen,
            view: works ? null : view ?? userScreenOf(status),
        });
        if (left && pages > 0) {
            endsAt = now() + left * 1000;
            countOn();
        }
        if (start && start.at !== null) await judgeStart();
    }

    function poll(mine) {
        if (mine !== round) return;
        const wait = new Promise((done) => {
            cancelNext = later(() => {
                cancelNext = null;
                done();
            }, READ_EVERY_MS);
        });
        void read().then(() => wait).then(() => poll(mine));
    }

    function take(reading) {
        const { machineState } = readingOf(reading);
        const before = store.get();
        if (machineState === before.machineState) return;
        const cleans = machineState === MACHINE_STATE.CLEANING;
        const next = { machineState };
        if (start && machineState === start.awaits) {
            start = null;
            next.starting = false;
        }
        if (cleans) {
            epoch += 1;
            Object.assign(next, { view: null, refused: null, lostInRun: false });
            if (!isCleaningOn(before.status)) next.status = null;
        }
        patch(next);
        if (cleans) leftCleaning = true;
        else if (leftCleaning && machineState !== null) {
            leftCleaning = false;
            if (supported()) void read();
        }
    }

    async function begin(command) {
        const flush = command.kind === COMMAND.FLUSH;
        const watched = { awaits: flush ? MACHINE_STATE.FLUSH : MACHINE_STATE.CLEANING, count: null, at: null };
        start = watched;
        patch({ starting: true, refused: null });
        watched.count = (await refusals())?.count ?? null;
        if (start !== watched) return;
        const sent = flush
            ? await request(MACHINE_STATE.FLUSH)
            : (await ask('postMachineCleaningStart', { body: { run: command.run } })).ok;
        if (start !== watched) return;
        watched.at = sent ? now() : -Infinity;
        if (!sent) await judgeStart();
    }

    async function press(command) {
        if (command.kind === COMMAND.STOP) {
            const accepted = await request(MACHINE_STATE.IDLE);
            patch({ refused: accepted ? null : NOT_ACCEPTED });
            return;
        }
        if (store.get().starting) return;
        const view = COMMAND_SCREEN[command.kind];
        if (view) patch({ view, run: command.run ?? null, refused: null });
        else await begin(command);
    }

    return {
        get: store.get,
        subscribe: store.subscribe,
        screen: () => cleaningScreen({ ...store.get(), canFlush: canFlush() }),
        press,

        attach() {
            if (stopMachine || !machine || typeof machine.subscribe !== 'function') return;
            if (typeof machine.get === 'function') take(machine.get());
            stopMachine = machine.subscribe(take);
        },

        detach() {
            stopMachine?.();
            stopMachine = null;
        },

        check() {
            if (supported() && pages === 0) void read();
        },

        open() {
            pages += 1;
            if (pages === 1) {
                patch({ status: null });
                poll(++round);
            }
            let closed = false;
            return () => {
                if (closed) return;
                closed = true;
                pages -= 1;
                if (pages > 0) return;
                round += 1;
                start = null;
                cancelNext?.();
                cancelNext = null;
                stopCount();
                patch({ starting: false, refused: null });
            };
        },

        forget() {
            epoch += 1;
            start = null;
            leftCleaning = false;
            stopCount();
            store.set({ ...EMPTY, machineState: store.get().machineState });
        },
    };
}
