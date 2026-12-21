import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    createPistonPurgeStore, READ_RETRY_MS, READ_RETRY_EVERY_MS,
} from '../src/stores/piston-purge-store.js';
import { createMachineStateStore } from '../src/stores/machine-state-store.js';
import {
    PURGE_PHASE, PURGE_STEPS, REFUSAL, flatPurgeStatus, nextStep, purgeSubstate,
} from '../src/lib/piston-purge.js';
import { isPistonPurgeNeeded } from '../src/screens/live-notices.js';
import { readMachineSnapshot } from '../src/data/rea-address.js';
import { MACHINE_STATE, MACHINE_SUBSTATE as S } from '../src/data/machine-state.js';
import { createStore } from '../src/stores/store.js';

const flat = (over = {}) => ({ required: true, cause: 1, stage: 0, lastResult: 0, ...over });
const NESTED = {
    supported: true,
    status: {
        purgeRequired: true, cause: 'transport', causeCode: 1, stage: null, stageCode: 0,
        lastResult: 'none', lastResultCode: 0, raw: 257,
    },
};

const ok = (data, code = 200) => ({ ok: true, kind: 'json', status: code, data });
const failed = (code) => ({ ok: false, kind: 'http', status: code, message: 'x' });

function routedTransport(answers) {
    const calls = [];
    return {
        calls,
        request: async (path, options = {}) => {
            const method = options.method ?? 'GET';
            calls.push({ path, method });
            const answer = answers[method];
            return typeof answer === 'function' ? answer(path) : answer;
        },
    };
}

function fakeSockets() {
    const opened = [];
    return {
        opened,
        channel(spec) {
            opened.push(spec);
            return { subscribe() { return () => {}; } };
        },
    };
}

function fakeLater() {
    const timers = [];
    return {
        later: (fn, ms) => {
            const timer = { fn, ms, live: true };
            timers.push(timer);
            return () => { timer.live = false; };
        },
        pending: () => timers.filter((t) => t.live).map((t) => t.ms),
    };
}

const frame = (state, substate, extra = {}) => ({
    timestamp: '2026-12-21T00:00:00.000Z', state: { state, substate }, ...extra,
});

function snapshotFeed() {
    const store = createStore({ status: 'never', value: null, receivedAt: null });
    return {
        subscribe: store.subscribe,
        get: store.get,
        push(raw) {
            store.set({ status: 'live', value: readMachineSnapshot(raw), receivedAt: 1 });
        },
        stale() {
            store.set({ ...store.get(), status: 'stale' });
        },
    };
}

const tick = () => new Promise((done) => { setImmediate(done); });

function rig({ get = ok(flat()), put = ok(null), post = ok({ requestSent: true }, 202) } = {}) {
    const transport = routedTransport({ GET: get, PUT: put, POST: post });
    const sockets = fakeSockets();
    const machine = snapshotFeed();
    const clock = fakeLater();
    const machineState = createMachineStateStore({ transport });
    const store = createPistonPurgeStore({
        transport, sockets, machine, later: clock.later,
        requestIdle: async () => (await machineState.request(MACHINE_STATE.IDLE)).status === 'sent',
    });
    store.attach();
    return { store, transport, sockets, machine, clock };
}

const writes = (transport) => transport.calls.filter((c) => c.method !== 'GET');
const reads = (transport) => transport.calls.filter((c) => c.method === 'GET');

describe('the flat status body', () => {
    test('a flat body reads as the same status the nested body carries', () => {
        assert.deepEqual(flatPurgeStatus(flat()), NESTED.status);
    });

    test('each code has the same name as in the nested body', () => {
        const s = flatPurgeStatus({ required: false, cause: 4, stage: 3, lastResult: 9 });
        assert.equal(s.purgeRequired, false);
        assert.equal(s.cause, 'service');
        assert.equal(s.stage, 'fill');
        assert.equal(s.stageCode, 3);
        assert.equal(s.lastResult, 'overPressure');
        assert.equal(s.raw, (4 << 8) | (3 << 16) | (9 << 24));
        assert.equal(flatPurgeStatus(flat({ cause: 5 })).cause, 'readError');
        assert.equal(flatPurgeStatus(flat({ cause: 2 })).cause, 'reserved');
        assert.equal(flatPurgeStatus(flat({ stage: 14 })).stage, 'done');
        assert.equal(flatPurgeStatus(flat({ lastResult: 13 })).lastResult, 'pumpFault');
    });

    test('a code without a name reads as unknown with its number', () => {
        const s = flatPurgeStatus({ required: true, cause: 9, stage: 40, lastResult: 200 });
        assert.equal(s.cause, 'unknown (9)');
        assert.equal(s.stage, 'unknown (40)');
        assert.equal(s.lastResult, 'unknown (200)');
        assert.equal(s.raw, 1 + (9 << 8) + (40 << 16) + 200 * 2 ** 24);
    });

    test('a body that is not a flat status gives no status', () => {
        assert.equal(flatPurgeStatus(null), null);
        assert.equal(flatPurgeStatus(NESTED), null);
        assert.equal(flatPurgeStatus(flat({ required: 'yes' })), null);
        assert.equal(flatPurgeStatus(flat({ cause: -1 })), null);
        assert.equal(flatPurgeStatus(flat({ stage: 1.5 })), null);
        assert.equal(flatPurgeStatus(flat({ lastResult: 256 })), null);
        assert.equal(flatPurgeStatus(flat({ lastResult: undefined })), null);
    });
});

describe('the short substate names', () => {
    const SHORT = [
        'purgeCheck', 'purgeOpen', 'purgeFill', 'purgeFast', 'purgeBottom',
        'purgeRetractM1', 'purgeWalkM1', 'purgeSeatM1', 'purgeRetractM2', 'purgeWalkM2', 'purgeSeatM2',
        'purgeRetractSlow', 'purgeFlush', 'purgeDone',
    ];
    const LONG = [
        S.PISTON_PURGE_CHECK, S.PISTON_PURGE_OPEN, S.PISTON_PURGE_FILL, S.PISTON_PURGE_FAST, S.PISTON_PURGE_BOTTOM,
        S.PISTON_PURGE_RETRACT_M1, S.PISTON_PURGE_WALK_M1, S.PISTON_PURGE_SEAT_M1,
        S.PISTON_PURGE_RETRACT_M2, S.PISTON_PURGE_WALK_M2, S.PISTON_PURGE_SEAT_M2,
        S.PISTON_PURGE_RETRACT_SLOW, S.PISTON_PURGE_FLUSH, S.PISTON_PURGE_DONE,
    ];

    test('each short name reads as its long name, and other names pass through', () => {
        SHORT.forEach((name, i) => assert.equal(purgeSubstate(name), LONG[i]));
        assert.equal(purgeSubstate('purgeUnknown'), 'purgeUnknown');
        assert.equal(purgeSubstate(S.PUMP_PURGE_NEEDED), S.PUMP_PURGE_NEEDED);
        assert.equal(purgeSubstate(S.PISTON_PURGE_FILL), S.PISTON_PURGE_FILL);
        assert.equal(purgeSubstate(null), null);
    });

    test('the short names move the step bar as the long names do', () => {
        let short = -1;
        let long = -1;
        const walk = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 8, 9, 10, 5, 6, 7, 11, 12];
        for (const i of walk) {
            short = nextStep(short, SHORT[i]);
            long = nextStep(long, LONG[i]);
            assert.equal(short, long);
        }
        assert.equal(short, PURGE_STEPS - 1);
        assert.equal(nextStep(short, 'purgeDone'), PURGE_STEPS);
        assert.equal(nextStep(4, 'purgeUnknown'), 4);
    });
});

describe('a server with the flat status body', () => {
    test('the page shows, and no purge socket opens', async () => {
        const { store, transport, sockets } = rig();
        await store.load();
        assert.equal(reads(transport)[0].path.endsWith('/machine/pistonPurge'), true);
        assert.equal(store.get().supported, true);
        assert.equal(store.get().status.cause, 'transport');
        assert.equal(sockets.opened.length, 0);
        store.attach();
        assert.equal(sockets.opened.length, 0);
    });

    test('a 404 on the status read is unsupported, and Start sends nothing', async () => {
        const { store, transport } = rig({ get: failed(404) });
        await store.load();
        assert.equal(store.get().supported, false);
        await store.start();
        assert.equal(writes(transport).length, 0);
    });

    test('a flat body with a code it cannot read keeps the page, with no status', async () => {
        const { store, transport, machine, sockets } = rig({ get: ok(flat({ cause: 300 })) });
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await store.load();
        assert.equal(store.get().supported, true);
        assert.equal(store.get().status, null);
        assert.equal(store.get().needed, true);
        assert.equal(sockets.opened.length, 0);
        await store.start();
        assert.deepEqual(writes(transport).map((c) => c.method), ['PUT']);
    });

    test('Start sends one state request, a null 200 is sent, and the next read shows the stage', async () => {
        let answer = flat({ required: true });
        const { store, transport, machine } = rig({ get: () => ok(answer) });
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await store.load();
        answer = flat({ stage: 1 });
        await store.start();
        await tick();
        const sent = writes(transport);
        assert.equal(sent.length, 1);
        assert.equal(sent[0].method, 'PUT');
        assert.match(sent[0].path, /\/machine\/state\/pistonPurge$/);
        assert.equal(store.get().phase, PURGE_PHASE.WAITING);
        assert.equal(store.get().status.stage, 'check');
        assert.equal(store.get().status.stageCode, 1);
    });

    test('a 409 on Start shows that the machine is busy', async () => {
        const { store, machine } = rig({ put: failed(409) });
        machine.push(frame(MACHINE_STATE.IDLE, S.READY));
        await store.load();
        await store.start();
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().refusal, REFUSAL.NOT_IDLE);
        assert.equal(store.get().supported, true);
    });

    test('a 409 on Start keeps a more exact reason when the machine gives one', async () => {
        const { store, machine } = rig({ put: failed(409) });
        machine.push(frame(MACHINE_STATE.IDLE, S.ERROR_FRONT_SWITCH_OFF));
        await store.load();
        await store.start();
        assert.equal(store.get().refusal, REFUSAL.FRONT_SWITCH);
    });

    test('a 404 on Start is unsupported', async () => {
        const { store } = rig({ put: failed(404) });
        await store.load();
        await store.start();
        assert.equal(store.get().supported, false);
        assert.equal(store.get().phase, PURGE_PHASE.IDLE);
    });

    test('a 503 on Start is a failed request', async () => {
        const { store } = rig({ put: failed(503) });
        await store.load();
        await store.start();
        assert.equal(store.get().phase, PURGE_PHASE.FAILED);
        assert.equal(store.get().error, 503);
    });

    test('the snapshot flag: true shows the notice, false clears it, null shows nothing', async () => {
        const { store, machine } = rig({ get: ok(flat({ required: false, cause: 0 })) });
        await store.load();
        const notice = () => isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: null }));
        assert.equal(notice(), false);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        assert.equal(notice(), true);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: false }));
        assert.equal(notice(), false);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY));
        assert.equal(notice(), false);
    });

    test('a snapshot flag that came before the first read counts at once', async () => {
        const { store, machine } = rig({ get: ok(flat({ required: false, cause: 0 })) });
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await store.load();
        assert.equal(store.get().needed, true);
    });

    test('a null snapshot flag does not clear a need the status read gave', async () => {
        const { store, machine } = rig({ get: ok(flat({ required: true })) });
        await store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: null }));
        assert.equal(store.get().needed, true);
    });

    test('a change on the snapshot reads the status again, and an unchanged frame does not', async () => {
        const { store, transport, machine } = rig({ get: ok(flat({ required: false, cause: 0 })) });
        await store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: false }));
        await tick();
        const first = reads(transport).length;
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: false }));
        await tick();
        assert.equal(reads(transport).length, first);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, first + 1);
        machine.push(frame(MACHINE_STATE.SLEEPING, S.READY, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, first + 2);
    });

    test('the short substates move the step bar, and the purge then finishes', async () => {
        const { store, machine } = rig();
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await store.load();
        await store.start();
        machine.push(frame(MACHINE_STATE.PISTON_PURGE, 'purgeCheck', { pumpPurgeRequired: true }));
        assert.equal(store.get().phase, PURGE_PHASE.RUNNING);
        assert.equal(store.get().step, 0);
        machine.push(frame(MACHINE_STATE.PISTON_PURGE, 'purgeFill', { pumpPurgeRequired: true }));
        assert.equal(store.get().step, 2);
        machine.push(frame(MACHINE_STATE.PISTON_PURGE, 'purgeFlush', { pumpPurgeRequired: true }));
        assert.equal(store.get().step, PURGE_STEPS - 1);
        machine.push(frame(MACHINE_STATE.PISTON_PURGE, 'purgeDone', { pumpPurgeRequired: true }));
        assert.equal(store.get().step, PURGE_STEPS);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: false }));
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
    });

    test('a finished purge takes its result from the flat status', async () => {
        let answer = flat({ required: true });
        const { store, machine } = rig({ get: () => ok(answer) });
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await store.load();
        await store.start();
        machine.push(frame(MACHINE_STATE.PISTON_PURGE, 'purgeCheck', { pumpPurgeRequired: true }));
        answer = flat({ required: false, cause: 0, lastResult: 1 });
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: false }));
        await tick();
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.equal(store.get().outcome?.kind, 'success');
    });
});

describe('Stop on both forms', () => {
    for (const [name, get] of [['flat', ok(flat())], ['nested', ok(NESTED)]]) {
        test(`the ${name} form sends the idle state request`, async () => {
            const { store, transport, machine } = rig({ get });
            machine.push(frame(MACHINE_STATE.IDLE, S.READY));
            await store.load();
            await store.start();
            machine.push(frame(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK));
            await store.stop();
            const last = writes(transport).at(-1);
            assert.equal(last.method, 'PUT');
            assert.match(last.path, /\/machine\/state\/idle$/);
        });
    }

    test('the nested form still starts with its own route', async () => {
        const { store, transport } = rig({ get: ok(NESTED) });
        await store.load();
        await store.start();
        assert.deepEqual(writes(transport).map((c) => c.method), ['POST']);
        assert.match(writes(transport)[0].path, /\/machine\/pistonPurge$/);
    });
});

describe('a first status read that fails', () => {
    const thenAnswer = (code, body) => {
        let count = 0;
        return () => {
            count += 1;
            return count === 1 ? failed(code) : ok(body);
        };
    };

    function closingSockets() {
        const opened = [];
        let closed = 0;
        return {
            opened,
            closed: () => closed,
            channel(spec) {
                opened.push(spec);
                return { subscribe() { return () => { closed += 1; }; } };
            },
        };
    }

    for (const code of [500, 503, 504]) {
        test(`a ${code} first, then a flat body: the next snapshot change reads again and shows the need`, async () => {
            const transport = routedTransport({ GET: thenAnswer(code, flat()), PUT: ok(null) });
            const sockets = closingSockets();
            const machine = snapshotFeed();
            const store = createPistonPurgeStore({ transport, sockets, machine, later: fakeLater().later });
            store.attach();
            await store.load();
            assert.equal(store.get().supported, null);
            machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: null }));
            await tick();
            machine.push(frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true }));
            await tick();
            await tick();
            assert.equal(reads(transport).length >= 2, true);
            assert.equal(store.get().supported, true);
            assert.equal(store.get().needed, true);
            assert.equal(isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE), true);
            assert.equal(sockets.closed(), sockets.opened.length);
        });
    }

    test('a failed first read on the nested form also reads again, and its socket stays open', async () => {
        const transport = routedTransport({ GET: thenAnswer(503, NESTED) });
        const sockets = closingSockets();
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets, machine, later: fakeLater().later });
        store.attach();
        await store.load();
        assert.equal(sockets.opened.length, 1);
        machine.push(frame(MACHINE_STATE.IDLE, S.READY));
        await tick();
        await tick();
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().supported, true);
        assert.equal(sockets.closed(), 0);
    });

    test('a snapshot before the first read ends starts no second read', async () => {
        let release;
        const gate = new Promise((done) => { release = done; });
        const transport = routedTransport({ GET: async () => { await gate; return ok(flat()); } });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: fakeLater().later });
        store.attach();
        const loading = store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, 1);
        release();
        await loading;
        assert.equal(reads(transport).length, 1);
        assert.equal(store.get().needed, true);
    });

    test('a second 404 after a reconnect starts no more reads', async () => {
        const transport = routedTransport({ GET: failed(404) });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: fakeLater().later });
        store.attach();
        await store.load();
        await store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, 2);
    });

    test('a 503 and then a 404 stops the reads', async () => {
        let count = 0;
        const transport = routedTransport({ GET: () => { count += 1; return failed(count === 1 ? 503 : 404); } });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: fakeLater().later });
        store.attach();
        await store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.READY, { pumpPurgeRequired: null }));
        await tick();
        await tick();
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().supported, false);
        machine.push(frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, 2);
    });

    test('a first read that throws also reads again on the next snapshot change', async () => {
        let count = 0;
        const transport = routedTransport({
            GET: async () => {
                count += 1;
                if (count === 1) throw new Error('link down');
                return ok(flat());
            },
        });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: fakeLater().later });
        store.attach();
        await store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true }));
        await tick();
        await tick();
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().needed, true);
    });

    test('a failed read that ends after the machine changed starts no more reads', async () => {
        let release;
        const gate = new Promise((done) => { release = done; });
        const transport = routedTransport({ GET: async () => { await gate; return failed(503); } });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: fakeLater().later });
        store.attach();
        const loading = store.load();
        store.forget();
        release();
        await loading;
        machine.push(frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, 1);
    });

    test('a 404 first read stays unsupported, and snapshot changes read nothing more', async () => {
        const transport = routedTransport({ GET: failed(404) });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: fakeLater().later });
        store.attach();
        await store.load();
        machine.push(frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true }));
        await tick();
        assert.equal(reads(transport).length, 1);
        assert.equal(store.get().supported, false);
    });
});

describe('a failed first read is read again on a timer', () => {
    function handClock() {
        const timers = [];
        return {
            later: (fn, ms) => {
                const timer = { fn, ms, live: true };
                timers.push(timer);
                return () => { timer.live = false; };
            },
            pending: () => timers.filter((t) => t.live).map((t) => t.ms),
            all: () => timers.map((t) => t.ms),
            async run(ms) {
                const timer = timers.find((t) => t.live && t.ms === ms);
                assert.ok(timer, `a ${ms} ms timer is armed`);
                timer.live = false;
                await timer.fn();
                await tick();
                await tick();
            },
        };
    }

    function heldReads(answers) {
        let count = 0;
        let release = null;
        const transport = routedTransport({
            GET: async () => {
                const answer = answers[Math.min(count, answers.length - 1)];
                count += 1;
                if (answer === 'hold') {
                    return new Promise((done) => { release = done; });
                }
                return answer;
            },
        });
        return { transport, release: (result) => release(result) };
    }

    const steady = () => frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED, { pumpPurgeRequired: true });

    const heard = () => frame(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);

    function steadyRig(answers, { silent = false } = {}) {
        const { transport, release } = heldReads(answers);
        const machine = snapshotFeed();
        const clock = handClock();
        const store = createPistonPurgeStore({ transport, sockets: fakeSockets(), machine, later: clock.later });
        store.attach();
        if (!silent) machine.push(heard());
        return { store, transport, machine, clock, release };
    }

    for (const code of [504, 500]) {
        test(`a ${code} first read with a frame during it and only equal frames after reads again at 2 s`, async () => {
            const { store, transport, machine, clock, release } = steadyRig(['hold', ok(flat())]);
            store.forget();
            const loading = store.load();
            machine.push(steady());
            await tick();
            release(failed(code));
            await loading;
            for (let i = 0; i < 20; i += 1) {
                machine.push(steady());
                await tick();
            }
            assert.equal(reads(transport).length, 1);
            assert.equal(isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE), false);
            assert.deepEqual(clock.pending(), [READ_RETRY_MS[0]]);
            assert.equal(READ_RETRY_MS[0], 2000);
            await clock.run(2000);
            assert.equal(reads(transport).length, 2);
            assert.equal(store.get().supported, true);
            assert.equal(store.get().needed, true);
            assert.equal(isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE), true);
            assert.deepEqual(clock.pending(), []);
        });
    }

    test('the retry waits 2, 4, 8 and 16 s, then every 30 s, with one timer at a time', async () => {
        const { store, transport, clock } = steadyRig([failed(503)]);
        await store.load();
        assert.deepEqual([...READ_RETRY_MS, READ_RETRY_EVERY_MS], [2000, 4000, 8000, 16000, 30000]);
        const waits = [2000, 4000, 8000, 16000, 30000, 30000, 30000];
        for (const [i, ms] of waits.entries()) {
            assert.deepEqual(clock.pending(), [ms]);
            await clock.run(ms);
            assert.equal(reads(transport).length, i + 2);
        }
        assert.deepEqual(clock.pending(), [30000]);
        assert.equal(store.get().supported, null);
    });

    test('a 404 on a retry stops the timer', async () => {
        const { store, transport, clock } = steadyRig([failed(503), failed(404)]);
        await store.load();
        await clock.run(2000);
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().supported, false);
        assert.deepEqual(clock.pending(), []);
    });

    test('a 404 first read arms no timer', async () => {
        const { store, clock } = steadyRig([failed(404)]);
        await store.load();
        assert.deepEqual(clock.all(), []);
    });

    test('a good read from a snapshot change stops the timer', async () => {
        const { store, transport, machine, clock } = steadyRig([failed(503), ok(flat())]);
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        machine.push(steady());
        await tick();
        await tick();
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().needed, true);
        assert.deepEqual(clock.pending(), []);
    });

    test('forget stops the timer', async () => {
        const { store, transport, clock } = steadyRig([failed(503)]);
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        store.forget();
        assert.deepEqual(clock.pending(), []);
        assert.equal(reads(transport).length, 1);
    });

    test('a failed read that ends after forget arms no timer', async () => {
        const { store, transport, clock, release } = steadyRig(['hold']);
        const loading = store.load();
        await tick();
        store.forget();
        release(failed(503));
        await loading;
        assert.deepEqual(clock.all(), []);
        assert.equal(reads(transport).length, 1);
    });

    test('a timer from before forget reads nothing when it fires late', async () => {
        const timers = [];
        const transport = routedTransport({ GET: failed(503) });
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({
            transport, sockets: fakeSockets(), machine,
            later: (fn, ms) => { timers.push({ fn, ms }); return () => {}; },
        });
        store.attach();
        machine.push(heard());
        await store.load();
        assert.deepEqual(timers.map((t) => t.ms), [2000]);
        store.forget();
        await timers[0].fn();
        await tick();
        assert.equal(reads(transport).length, 1);
    });

    test('detach stops the timer, and nothing is armed after it', async () => {
        const { store, transport, machine, clock } = steadyRig([failed(503)]);
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        store.detach();
        assert.deepEqual(clock.pending(), []);
        machine.push(steady());
        await tick();
        assert.equal(reads(transport).length, 1);
        assert.deepEqual(clock.pending(), []);
    });

    test('a failed first read before detach is read again on the timer after attach', async () => {
        const { store, transport, machine, clock } = steadyRig([failed(503), ok(flat())]);
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        store.detach();
        store.attach();
        for (let i = 0; i < 5; i += 1) {
            machine.push(heard());
            await tick();
        }
        assert.equal(reads(transport).length, 1);
        assert.deepEqual(clock.pending(), [2000]);
        await clock.run(2000);
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().supported, true);
        assert.deepEqual(clock.pending(), []);
    });

    test('a failed read that ends after detach arms no timer', async () => {
        const { store, transport, clock, release } = steadyRig(['hold']);
        const loading = store.load();
        await tick();
        store.detach();
        release(failed(503));
        await loading;
        assert.deepEqual(clock.all(), []);
        assert.equal(reads(transport).length, 1);
    });

    test('the timer starts no read while a load read is in flight', async () => {
        const { store, transport, clock, release } = steadyRig([failed(503), 'hold', ok(flat())]);
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        const loading = store.load();
        await tick();
        assert.equal(reads(transport).length, 2);
        await clock.run(2000);
        assert.equal(reads(transport).length, 2);
        release(failed(503));
        await loading;
        assert.deepEqual(clock.pending(), [4000]);
        await clock.run(4000);
        assert.equal(reads(transport).length, 3);
        assert.equal(store.get().supported, true);
        assert.deepEqual(clock.pending(), []);
    });

    test('a read of the old machine still in flight does not stop the timer for the new machine', async () => {
        const { store, transport, machine, clock, release } = steadyRig(['hold', failed(504), ok(flat())]);
        const old = store.load();
        await tick();
        store.forget();
        machine.push(steady());
        await tick();
        await store.load();
        assert.equal(reads(transport).length, 2);
        assert.deepEqual(clock.pending(), [2000]);
        await clock.run(2000);
        assert.equal(reads(transport).length, 3);
        assert.deepEqual(clock.pending(), []);
        release(failed(504));
        await old;
        for (let i = 0; i < 20; i += 1) {
            machine.push(steady());
            await tick();
        }
        assert.equal(reads(transport).length, 3);
        assert.equal(store.get().supported, true);
        assert.equal(store.get().needed, true);
        assert.equal(isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE), true);
        assert.deepEqual(clock.pending(), []);
    });

    test('a refresh of the old machine still in flight does not stop the timer for the new machine', async () => {
        const { store, transport, machine, clock, release } = steadyRig(
            [failed(503), 'hold', failed(504), ok(flat())],
        );
        await store.load();
        machine.push(steady());
        await tick();
        assert.equal(reads(transport).length, 2);
        store.forget();
        machine.push(steady());
        await tick();
        await store.load();
        assert.equal(reads(transport).length, 3);
        assert.deepEqual(clock.pending(), [2000]);
        await clock.run(2000);
        assert.equal(reads(transport).length, 4);
        assert.equal(store.get().supported, true);
        assert.equal(isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE), true);
        assert.deepEqual(clock.pending(), []);
        release(failed(504));
        await tick();
        await tick();
        assert.equal(reads(transport).length, 4);
        assert.equal(isPistonPurgeNeeded(store.get(), MACHINE_STATE.IDLE), true);
        assert.deepEqual(clock.pending(), []);
    });

    test('a read of the old machine that ends late leaves one timer and starts no read', async () => {
        const { store, transport, machine, clock, release } = steadyRig(['hold', failed(504), failed(504)]);
        const old = store.load();
        await tick();
        store.forget();
        machine.push(steady());
        await tick();
        await store.load();
        await clock.run(2000);
        assert.equal(reads(transport).length, 3);
        assert.deepEqual(clock.pending(), [4000]);
        release(failed(504));
        await old;
        await tick();
        assert.equal(reads(transport).length, 3);
        assert.deepEqual(clock.pending(), [4000]);
        await clock.run(4000);
        assert.equal(reads(transport).length, 4);
        assert.deepEqual(clock.pending(), [8000]);
    });

    test('a first read that answers 200 with no body is read again on the timer', async () => {
        const { store, transport, clock } = steadyRig([ok(null), ok(flat())]);
        await store.load();
        assert.equal(store.get().supported, null);
        assert.deepEqual(clock.pending(), [2000]);
        await clock.run(2000);
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().supported, true);
    });

    test('a nested body from the purge socket stops the timer', async () => {
        const transport = routedTransport({ GET: failed(503) });
        let push = null;
        const sockets = {
            channel() {
                return { subscribe(fn) { push = fn; return () => {}; } };
            },
        };
        const clock = handClock();
        const machine = snapshotFeed();
        const store = createPistonPurgeStore({ transport, sockets, machine, later: clock.later });
        store.attach();
        machine.push(heard());
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        push(NESTED);
        assert.equal(store.get().supported, true);
        assert.deepEqual(clock.pending(), []);
    });

    test('a failed first read with no snapshot arms no timer, and the first snapshot reads again', async () => {
        const { store, transport, machine, clock } = steadyRig([failed(500), ok(flat())], { silent: true });
        await store.load();
        assert.deepEqual(clock.all(), []);
        machine.push(steady());
        await tick();
        await tick();
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().needed, true);
        assert.deepEqual(clock.pending(), []);
    });

    test('a timer that fires after the snapshot went stale reads nothing, and the next snapshot reads again', async () => {
        const { store, transport, machine, clock } = steadyRig([failed(503), ok(flat())]);
        await store.load();
        assert.deepEqual(clock.pending(), [2000]);
        machine.stale();
        await clock.run(2000);
        assert.equal(reads(transport).length, 1);
        assert.deepEqual(clock.pending(), []);
        machine.push(steady());
        await tick();
        await tick();
        assert.equal(reads(transport).length, 2);
        assert.equal(store.get().needed, true);
    });
});
