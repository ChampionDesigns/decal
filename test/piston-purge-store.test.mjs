import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    createPistonPurgeStore, START_WINDOW_MS, QUEUED_WINDOW_MS, RESULT_WINDOW_MS,
} from '../src/stores/piston-purge-store.js';
import { PURGE_PHASE, PURGE_STEPS, REFUSAL, OUTCOME } from '../src/lib/piston-purge.js';
import { MACHINE_STATE, MACHINE_SUBSTATE as S } from '../src/data/machine-state.js';
import { createStore } from '../src/stores/store.js';
import { createMachineStateStore } from '../src/stores/machine-state-store.js';
import { createStartRefusalWatch } from '../src/stores/start-refusal-watch.js';

const status = (over = {}) => ({
    purgeRequired: true, cause: 'transport', causeCode: 1, stage: null, stageCode: 0,
    lastResult: 'none', lastResultCode: 0, raw: 257, ...over,
});
const BENGLE = { supported: true, status: status() };
const UNSUPPORTED = { supported: false, status: null };

function routedTransport(answers) {
    const calls = [];
    return {
        calls,
        request: async (path, options = {}) => {
            const method = options.method ?? 'GET';
            calls.push({ path, method });
            const answer = answers[method];
            return typeof answer === 'function' ? answer() : answer;
        },
    };
}

const ok = (data, code = 200) => ({ ok: true, kind: 'json', status: code, data });
const conflict = (problem) => ({ ok: false, kind: 'http', status: 409, message: 'x', problem });
const UNSUPPORTED_BODY = Object.freeze({
    error: 'pistonPurge not supported by the connected machine', type: 'piston_purge_unsupported',
});
const SUPERSEDED_BODY = Object.freeze({
    error: 'Machine write was superseded', message: 'MachineStateRequestSupersededException: idle',
});

function fakeSockets() {
    const opened = [];
    return {
        opened,
        channel(spec) {
            const listeners = new Set();
            const entry = { spec, listeners, push: (frame) => { for (const l of listeners) l(frame); } };
            opened.push(entry);
            return { subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
        },
    };
}

function fakeLater() {
    const timers = [];
    const later = (fn, ms) => {
        const timer = { fn, ms, live: true };
        timers.push(timer);
        return () => { timer.live = false; };
    };
    const fire = async () => {
        const live = timers.filter((t) => t.live);
        for (const t of live) { t.live = false; await t.fn(); }
        return live.map((t) => t.ms);
    };
    return { later, timers, fire, pending: () => timers.filter((t) => t.live).map((t) => t.ms) };
}

function machineFeed() {
    const store = createStore({ status: 'never', value: null, receivedAt: null });
    return {
        subscribe: store.subscribe,
        get: store.get,
        show(state, substate = S.IDLE) {
            store.set({ status: 'live', value: { state, substate }, receivedAt: 1 });
        },
        stale() {
            store.set({ ...store.get(), status: 'stale' });
        },
    };
}

function rig({ get = ok(BENGLE), post = ok({ requestSent: true }, 202), idleAnswer = async () => true } = {}) {
    const transport = routedTransport({ GET: get, POST: post });
    const machine = machineFeed();
    const clock = fakeLater();
    const idle = [];
    const store = createPistonPurgeStore({
        transport, machine, later: clock.later,
        requestIdle: async () => { idle.push(true); return idleAnswer(); },
    });
    store.attach();
    return { store, transport, machine, clock, idle };
}

const tick = () => new Promise((done) => { setImmediate(done); });

describe('support', () => {
    test('the store refuses to be built without a transport', () => {
        assert.throws(() => createPistonPurgeStore({}), /transport must be injected/);
    });

    test('a supported Bengle: the status is read', async () => {
        const { store, transport } = rig();
        await store.load();
        assert.equal(transport.calls[0].method, 'GET');
        assert.match(transport.calls[0].path, /\/machine\/pistonPurge$/);
        assert.equal(store.get().supported, true);
        assert.equal(store.get().needed, true);
    });

    test('an unsupported Bengle: nothing is needed, and start sends nothing', async () => {
        const { store, transport, machine } = rig({ get: ok(UNSUPPORTED) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        assert.equal(store.get().supported, false);
        assert.equal(store.get().needed, false);
        await store.start();
        assert.equal(transport.calls.filter((c) => c.method === 'POST').length, 0);
    });

    test('a DE1 on an app without the route: a 404 reads as unsupported', async () => {
        const { store } = rig({ get: { ok: false, kind: 'http', status: 404, message: 'nf' } });
        await store.load();
        assert.equal(store.get().supported, false);
    });

    test('a 409 that says unsupported means the machine changed: unsupported', async () => {
        const { store } = rig({ post: conflict(UNSUPPORTED_BODY) });
        await store.load();
        await store.start();
        assert.equal(store.get().supported, false);
        assert.equal(store.get().needed, false);
        assert.equal(store.get().phase, PURGE_PHASE.IDLE);
    });

    for (const [name, problem] of [
        ['the superseded body', SUPERSEDED_BODY],
        ['an empty body', null],
        ['a body that is not JSON', '<html>busy</html>'],
        ['a body with another type', { error: 'x', type: 'block_no_scale' }],
    ]) {
        test(`a 409 with ${name} ends the start and keeps the purge`, async () => {
            let body = BENGLE;
            const { store, transport } = rig({ get: () => ok(body), post: conflict(problem) });
            await store.load();
            const seen = [];
            store.subscribe((s) => seen.push(s.phase));
            await store.start();
            const after = store.get();
            assert.equal(after.supported, true);
            assert.equal(after.needed, true, 'the notice and the start control show again');
            assert.equal(after.phase, PURGE_PHASE.IDLE);
            assert.equal(after.step, -1);
            assert.equal(after.error, null);
            assert.equal(after.refusal, null);
            assert.equal(after.outcome, null);
            assert.ok(seen.includes(PURGE_PHASE.SENDING));
            body = { supported: true, status: status({ purgeRequired: false, raw: 0 }) };
            await store.load();
            assert.equal(store.get().needed, false, 'a later read still feeds the store');
            body = BENGLE;
            await store.load();
            await store.start();
            assert.equal(transport.calls.filter((c) => c.method === 'POST').length, 2, 'a new start is sent');
        });
    }

    test('a Stop while the start waits in the queue: the superseded 409 leaves the purge offered', async () => {
        let answer;
        const { store, machine, clock, idle } = rig({
            post: () => new Promise((resolve) => { answer = resolve; }),
        });
        await store.load();
        machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        const started = store.start();
        await tick();
        assert.equal(store.get().phase, PURGE_PHASE.SENDING);
        await store.stop();
        assert.equal(idle.length, 1);
        answer(conflict(SUPERSEDED_BODY));
        await started;
        assert.equal(store.get().supported, true);
        assert.equal(store.get().needed, true);
        assert.equal(store.get().phase, PURGE_PHASE.IDLE);
        assert.equal(store.get().stopFailed, false);
        assert.deepEqual(clock.pending(), [], 'no window is armed');
        machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        assert.equal(store.get().phase, PURGE_PHASE.IDLE);
    });

    test('a Stop the app did not take, then a superseded 409: idle, with no stop failure left behind', async () => {
        let answer;
        const { store, idle } = rig({
            post: () => new Promise((resolve) => { answer = resolve; }),
            idleAnswer: async () => false,
        });
        await store.load();
        const started = store.start();
        await tick();
        await store.stop();
        assert.equal(idle.length, 1);
        assert.equal(store.get().stopFailed, true);
        answer(conflict(SUPERSEDED_BODY));
        await started;
        assert.equal(store.get().phase, PURGE_PHASE.IDLE);
        assert.equal(store.get().supported, true);
        assert.equal(store.get().needed, true);
        assert.equal(store.get().stopFailed, false);
    });

    test('a new read updates the status and the flag', async () => {
        let body = BENGLE;
        const { store } = rig({ get: () => ok(body) });
        await store.load();
        assert.equal(store.get().needed, true);
        body = { supported: true, status: status({ purgeRequired: false, raw: 0 }) };
        await store.load();
        assert.equal(store.get().needed, false);
    });

    test('the Idle substate pumpPurgeNeeded also says a purge is needed', async () => {
        const { store, machine } = rig({ get: ok({ supported: true, status: status({ purgeRequired: false }) }) });
        await store.load();
        assert.equal(store.get().needed, false);
        machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        assert.equal(store.get().needed, true);
    });

    test('forget clears everything', async () => {
        const { store } = rig();
        await store.load();
        store.forget();
        assert.equal(store.get().supported, null);
    });
});

describe('the request', () => {
    test('start posts, then waits for the machine', async () => {
        const { store, transport, clock, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        assert.equal(transport.calls.at(-1).method, 'POST');
        assert.equal(store.get().phase, PURGE_PHASE.WAITING);
        assert.deepEqual(clock.pending(), [START_WINDOW_MS]);
    });

    test('the pistonPurge state within the window: running', async () => {
        const { store, clock, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        assert.equal(store.get().phase, PURGE_PHASE.RUNNING);
        assert.equal(store.get().step, 0);
        assert.deepEqual(clock.pending(), []);
    });

    test('no reply in the window: refused, with no reason in the status', async () => {
        const { store, clock, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        await clock.fire();
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().refusal, REFUSAL.UNKNOWN);
    });

    test('a refusal with the front switch off says so', async () => {
        const { store, clock, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE, S.ERROR_FRONT_SWITCH_OFF);
        await store.start();
        await clock.fire();
        assert.equal(store.get().refusal, REFUSAL.FRONT_SWITCH);
    });

    test('a refusal during a pump maintenance hold says so', async () => {
        const { store, clock, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        await store.start();
        assert.equal(store.get().phase, PURGE_PHASE.WAITING);
        await clock.fire();
        assert.equal(store.get().refusal, REFUSAL.MAINTENANCE);
    });

    test('Busy then pistonPurge: queued, then running', async () => {
        const { store, clock, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        assert.equal(store.get().phase, PURGE_PHASE.QUEUED);
        assert.deepEqual(clock.pending(), [QUEUED_WINDOW_MS]);
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        assert.equal(store.get().phase, PURGE_PHASE.RUNNING);
    });

    test('Busy then Idle with no purge: refused', async () => {
        const { store, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        machine.show(MACHINE_STATE.IDLE, S.ERROR_PUMP_NEEDS_CALIBRATION);
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().refusal, REFUSAL.NEEDS_SETUP);
    });

    test('a failed request is a failure, not a refusal', async () => {
        const { store } = rig({ post: { ok: false, kind: 'http', status: 503, message: 'full' } });
        await store.load();
        await store.start();
        assert.equal(store.get().phase, PURGE_PHASE.FAILED);
        assert.equal(store.get().error, 503);
    });

    test('a second start while one waits sends nothing', async () => {
        const { store, transport, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        await store.start();
        assert.equal(transport.calls.filter((c) => c.method === 'POST').length, 1);
    });
});

describe('the reason of a refused purge', () => {
    async function bench({ hangs = false } = {}) {
        let refusal = { count: 4, requestedState: 0, reason: 0 };
        const sent = [];
        const clock = fakeLater();
        const machine = machineFeed();
        const transport = {
            request: async (path, { method = 'GET' } = {}) => {
                if (method !== 'GET') {
                    sent.push(path.split('/').pop());
                    return ok({ requestSent: true }, 202);
                }
                if (!path.endsWith('/start-refusal')) return ok(BENGLE);
                return hangs ? new Promise(() => {}) : ok(refusal);
            },
        };
        const refusals = createStartRefusalWatch({
            transport, machine, later: (fn, ms) => { if (ms < 1000) setImmediate(fn); },
        });
        const read = refusals.read();
        if (!hangs) await read;
        const machineState = createMachineStateStore({ transport, refusals });
        const store = createPistonPurgeStore({
            transport, machine, refusals, later: clock.later,
            requestIdle: async () => (await machineState.request(MACHINE_STATE.IDLE)).status === 'sent',
        });
        store.attach();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        return {
            store, machine, sent,
            refuse: (reason) => { refusal = { count: refusal.count + 1, requestedState: 23, reason }; },
            settle: async () => { for (let i = 0; i < 10; i += 1) await tick(); },
        };
    }

    test('a refused purge shows the reason of the machine', async () => {
        for (const reason of [25, 777]) {
            const { store, refuse, settle } = await bench();
            const started = store.start();
            refuse(reason);
            await started;
            await settle();
            assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
            assert.equal(store.get().reason, reason);
        }
    });

    test('a purge that is not refused waits for the machine', async () => {
        const { store, settle } = await bench();
        await store.start();
        await settle();
        assert.equal(store.get().phase, PURGE_PHASE.WAITING);
        assert.equal(store.get().reason, null);
    });

    test('a refusal from before the press is not the reason of a purge that runs', async () => {
        const { store, machine, refuse, settle } = await bench();
        refuse(25);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        await settle();
        assert.equal(store.get().phase, PURGE_PHASE.RUNNING);
        assert.equal(store.get().reason, null);
    });

    test('a purge goes out when the read of the reason never answers', async () => {
        const { store, sent } = await bench({ hangs: true });
        await store.start();
        assert.deepEqual(sent, ['pistonPurge']);
        assert.equal(store.get().phase, PURGE_PHASE.WAITING);
    });

    test('no purge goes out after the idle of a Stop directly after the press', async () => {
        const { store, sent, settle } = await bench();
        const started = store.start();
        await store.stop();
        await started;
        await settle();
        assert.deepEqual(sent, ['pistonPurge', 'idle']);
    });
});

describe('progress, stop and the result', () => {
    const ORDER = [S.PISTON_PURGE_CHECK, S.PISTON_PURGE_OPEN, S.PISTON_PURGE_FILL, S.PISTON_PURGE_FAST,
        S.PISTON_PURGE_BOTTOM, S.PISTON_PURGE_RETRACT_M1, S.PISTON_PURGE_WALK_M1, S.PISTON_PURGE_SEAT_M1,
        S.PISTON_PURGE_RETRACT_M2, S.PISTON_PURGE_WALK_M2, S.PISTON_PURGE_SEAT_M2,
        S.PISTON_PURGE_RETRACT_M2, S.PISTON_PURGE_WALK_M2, S.PISTON_PURGE_SEAT_M2,
        S.PISTON_PURGE_RETRACT_M1, S.PISTON_PURGE_WALK_M1, S.PISTON_PURGE_SEAT_M1,
        S.PISTON_PURGE_RETRACT_SLOW, S.PISTON_PURGE_FLUSH];

    test('the step is the position in the list of 19', async () => {
        const { store, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        const steps = [];
        for (const substate of ORDER) {
            machine.show(MACHINE_STATE.PISTON_PURGE, substate);
            steps.push(store.get().step);
        }
        assert.deepEqual(steps, ORDER.map((_, i) => i));
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_DONE);
        assert.equal(store.get().step, PURGE_STEPS);
    });

    test('a purge the skin did not start is shown too', async () => {
        const { store, machine } = rig();
        await store.load();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FILL);
        assert.equal(store.get().phase, PURGE_PHASE.RUNNING);
        assert.equal(store.get().step, 2);
    });

    test('stop asks for idle', async () => {
        const { store, idle } = rig();
        await store.load();
        await store.stop();
        assert.equal(idle.length, 1);
    });

    test('done with the flag clear is a success, read from the new status', async () => {
        let body = BENGLE;
        const { store, machine, clock } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FLUSH);
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        assert.equal(store.get().phase, PURGE_PHASE.FINISHING);
        machine.show(MACHINE_STATE.IDLE);
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        await tick();
        assert.equal(store.get().outcome, null);
        assert.deepEqual(clock.pending(), [RESULT_WINDOW_MS]);
        body = { supported: true, status: status({ purgeRequired: false, lastResult: 'done', lastResultCode: 1, raw: 0x01000000 }) };
        await clock.fire();
        await tick();
        assert.equal(store.get().outcome.kind, OUTCOME.SUCCESS);
        assert.equal(store.get().needed, false);
    });

    test('stopped: the old status is not taken as the result; a read after the window is', async () => {
        const stopped = status({ lastResult: 'stopped', lastResultCode: 3, raw: 0x03000101 });
        let body = { supported: true, status: stopped };
        const { store, machine, clock } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FILL);
        machine.show(MACHINE_STATE.IDLE);
        assert.equal(store.get().outcome, null);
        assert.deepEqual(clock.pending(), [RESULT_WINDOW_MS]);
        body = { supported: true, status: { ...stopped, cause: 'service', causeCode: 2, raw: 0x03000201 } };
        await clock.fire();
        await tick();
        assert.equal(store.get().outcome.kind, OUTCOME.RESULT);
        assert.equal(store.get().outcome.result, 'stopped');
        assert.equal(store.get().needed, true);
    });

    test('needsSetup as the result says call service', async () => {
        let body = BENGLE;
        const { store, machine } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        body = { supported: true, status: status({ lastResult: 'needsSetup', lastResultCode: 5, raw: 0x05000101 }) };
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().outcome.kind, OUTCOME.SERVICE);
    });

    test('dismiss returns to idle', async () => {
        const { store, machine, clock } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        await clock.fire();
        store.dismiss();
        assert.equal(store.get().phase, PURGE_PHASE.IDLE);
        assert.equal(store.get().refusal, null);
    });
});

describe('the edges a review found', () => {
    const failed = (code) => ({ ok: false, kind: 'http', status: code, message: 'x' });

    test('a failed read other than 404 leaves support unknown, and the next machine reading reads again', async () => {
        for (const code of [500, 503, 504]) {
            let answer = failed(code);
            const { store, machine } = rig({ get: () => answer });
            await store.load();
            assert.equal(store.get().supported, null, `${code}`);
            answer = ok(BENGLE);
            machine.show(MACHINE_STATE.IDLE);
            await tick();
            assert.equal(store.get().supported, true, `${code}`);
            assert.equal(store.get().needed, true);
        }
        const network = rig({ get: { ok: false, kind: 'network', status: null, message: 'down' } });
        await network.store.load();
        assert.equal(network.store.get().supported, null);
    });

    test('Stop while queued ends the purge, it is not a refusal', async () => {
        const { store, machine, idle } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        assert.equal(store.get().phase, PURGE_PHASE.QUEUED);
        await store.stop();
        assert.equal(idle.length, 1);
        machine.show(MACHINE_STATE.IDLE);
        assert.notEqual(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.equal(store.get().refusal, null);
    });

    test('a Stop the machine does not take is shown, and a later Stop clears it', async () => {
        let answer = false;
        const { store, machine } = rig({ idleAnswer: async () => answer });
        await store.load();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FILL);
        await store.stop();
        assert.equal(store.get().stopFailed, true);
        answer = true;
        await store.stop();
        assert.equal(store.get().stopFailed, false);
    });

    test('a Stop request that throws is shown, not lost', async () => {
        const { store, machine } = rig({ idleAnswer: async () => { throw new Error('gone'); } });
        await store.load();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FILL);
        await store.stop();
        assert.equal(store.get().stopFailed, true);
    });

    test('a start request that throws is a failure, not a stuck send', async () => {
        const { store, machine } = rig({ post: () => { throw new Error('boom'); } });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        assert.equal(store.get().phase, PURGE_PHASE.FAILED);
    });

    test('the end of the purge reads the result at once', async () => {
        let body = BENGLE;
        const { store, machine, clock } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FLUSH);
        body = { supported: true, status: status({ purgeRequired: false, lastResult: 'done', lastResultCode: 1, raw: 0x01000000 }) };
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().outcome?.kind, OUTCOME.SUCCESS, 'no timer had to fire');
        assert.deepEqual(clock.pending(), []);
    });

    test('a read with a purge stage is not taken as the result', async () => {
        let body = BENGLE;
        const { store, machine } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FLUSH);
        body = { supported: true, status: status({ stage: 'pistonPurgeFlush', stageCode: 0x55, lastResult: 'stopped', lastResultCode: 3, raw: 0x03550101 }) };
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().outcome, null);
    });

    test('a stale machine feed keeps the substate that said a purge is needed', async () => {
        const { store, machine } = rig({ get: ok({ supported: true, status: status({ purgeRequired: false }) }) });
        await store.load();
        assert.equal(store.get().needed, false);
        machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        assert.equal(store.get().needed, true);
        machine.stale();
        assert.equal(store.get().needed, true);
    });

    test('forget drops the last machine reading, so the next machine has its own refusal reason', async () => {
        const { store, machine, clock } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE, S.ERROR_FRONT_SWITCH_OFF);
        store.forget();
        await store.load();
        await store.start();
        await clock.fire();
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().refusal, REFUSAL.UNKNOWN);
    });
});

describe('a result the machine does not report', () => {
    const failed = { ok: false, kind: 'http', status: 503, message: 'x' };

    async function runToEnd(answers) {
        let get = ok(BENGLE);
        const parts = rig({ get: () => get });
        await parts.store.load();
        parts.machine.show(MACHINE_STATE.IDLE);
        await parts.store.start();
        parts.machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        get = answers;
        parts.machine.show(MACHINE_STATE.IDLE);
        await tick();
        return parts;
    }

    test('Stop while queued ends as Stopped at once, with nothing left to wait for', async () => {
        const { store, machine, clock } = rig();
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        await store.stop();
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.RESULT, result: 'stopped' });
        assert.deepEqual(clock.pending(), []);
    });

    test('a read with no result does not end the wait for one', async () => {
        const { store, clock } = await runToEnd(ok({ supported: true, status: status({ raw: 999 }) }));
        assert.equal(store.get().outcome, null);
        assert.deepEqual(clock.pending(), [RESULT_WINDOW_MS]);
    });

    test('a failed read at the end of the wait is an unknown result, not an old one', async () => {
        const { store, clock } = await runToEnd(failed);
        await clock.fire();
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.UNKNOWN, result: null });
        assert.deepEqual(clock.pending(), []);
    });

    test('a read with no result at the end of the wait is an unknown result', async () => {
        const { store, clock } = await runToEnd(ok(BENGLE));
        await clock.fire();
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.UNKNOWN, result: null });
    });

    test('a read at the end of the purge that holds a result settles it, and the wait ends', async () => {
        const answer = ok({ supported: true, status: status({ lastResult: 'timeLimit', lastResultCode: 2, raw: 258 }) });
        const { store, clock } = await runToEnd(answer);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.RESULT, result: 'timeLimit' });
        assert.deepEqual(clock.pending(), []);
    });

    test('a machine forgotten while Stop waits keeps no failed Stop', async () => {
        let release;
        const { store, machine } = rig({ idleAnswer: () => new Promise((done) => { release = done; }) });
        await store.load();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FILL);
        const pending = store.stop();
        store.forget();
        release(false);
        await pending;
        assert.equal(store.get().stopFailed, false);
    });
});

describe('a purge that ends with a park', () => {
    const parked = status({ lastResult: 'done', lastResultCode: 1, raw: 0x01000101 });
    const clear = status({ purgeRequired: false, lastResult: 'done', lastResultCode: 1, raw: 0x01000100 });

    async function runToPark() {
        let body = BENGLE;
        const parts = rig({ get: () => ok(body) });
        await parts.store.load();
        parts.machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        await parts.store.start();
        parts.machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        parts.machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FLUSH);
        parts.machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        body = { supported: true, status: parked };
        parts.answer = (next) => { body = next; };
        return parts;
    }

    test('done read during the park, then Idle, then the read with the flag clear: a success', async () => {
        const { store, machine, clock, answer } = await runToPark();
        assert.equal(store.get().phase, PURGE_PHASE.FINISHING);
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.equal(store.get().outcome, null);
        assert.deepEqual(clock.pending(), [RESULT_WINDOW_MS]);
        answer({ supported: true, status: clear });
        await clock.fire();
        await tick();
        assert.equal(store.get().outcome?.kind, OUTCOME.SUCCESS);
        assert.equal(store.get().needed, false);
        assert.deepEqual(clock.pending(), []);
    });

    test('the read with the flag clear before the Idle frame: a success at once', async () => {
        const { store, machine, answer } = await runToPark();
        answer({ supported: true, status: clear });
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().outcome?.kind, OUTCOME.SUCCESS);
    });

    test('Idle for a moment between the purge and the park: the done read with the flag set does not settle', async () => {
        let body = BENGLE;
        const { store, machine, clock } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_FLUSH);
        body = { supported: true, status: parked };
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().outcome, null);
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        machine.show(MACHINE_STATE.IDLE);
        body = { supported: true, status: clear };
        await clock.fire();
        await tick();
        assert.equal(store.get().outcome?.kind, OUTCOME.SUCCESS);
    });

    test('done with the flag still set at the end of the wait is the park read: not known, and not a success', async () => {
        const { store, machine, clock } = await runToPark();
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        await clock.fire();
        await tick();
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.UNKNOWN, result: null });
        assert.equal(store.get().needed, true);
        assert.deepEqual(clock.pending(), []);
    });
});

describe('a Stop whose answer is still open when the queue ends', () => {
    async function queuedWithOpenStop() {
        let release;
        const parts = rig({ idleAnswer: () => new Promise((done) => { release = done; }) });
        await parts.store.load();
        parts.machine.show(MACHINE_STATE.IDLE);
        await parts.store.start();
        parts.machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        assert.equal(parts.store.get().phase, PURGE_PHASE.QUEUED);
        const seen = [];
        parts.store.subscribe((s) => seen.push(s));
        const pending = parts.store.stop();
        parts.machine.show(MACHINE_STATE.IDLE);
        parts.machine.show(MACHINE_STATE.IDLE);
        await tick();
        return { ...parts, seen, pending, release: (value) => release(value) };
    }

    const showedStopped = (seen) => seen.some((s) => s.phase === PURGE_PHASE.FINISHED
        && s.outcome && s.outcome.result === 'stopped');

    test('no Stopped before the answer, and Stopped when the answer says the stop took', async () => {
        const { store, seen, pending, release } = await queuedWithOpenStop();
        assert.equal(showedStopped(seen), false, 'nothing says Stopped while the answer is open');
        assert.notEqual(store.get().phase, PURGE_PHASE.REFUSED);
        release(true);
        await pending;
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.RESULT, result: 'stopped' });
        assert.equal(store.get().stopFailed, false);
        assert.equal(store.get().refusal, null);
    });

    test('a Stop the app does not take shows the failure, and never Stopped', async () => {
        const { store, seen, pending, release } = await queuedWithOpenStop();
        release(false);
        await pending;
        assert.equal(showedStopped(seen), false, 'Stopped is never shown');
        assert.equal(store.get().stopFailed, true);
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().outcome, null);
    });

    test('a Stop request that throws shows the failure, and never Stopped', async () => {
        let fail;
        const { store, machine } = rig({ idleAnswer: () => new Promise((_, reject) => { fail = reject; }) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        const seen = [];
        store.subscribe((s) => seen.push(s));
        const pending = store.stop();
        machine.show(MACHINE_STATE.IDLE);
        fail(new Error('down'));
        await pending;
        assert.equal(showedStopped(seen), false);
        assert.equal(store.get().stopFailed, true);
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
    });
});

describe('a read at the end of the wait that is not this purge\'s result', () => {
    async function runWithBody(first, last) {
        let body = { supported: true, status: first };
        const parts = rig({ get: () => ok(body) });
        await parts.store.load();
        parts.machine.show(MACHINE_STATE.IDLE);
        await parts.store.start();
        parts.machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        body = { supported: true, status: last };
        parts.machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(parts.store.get().outcome, null);
        await parts.clock.fire();
        await tick();
        return parts;
    }

    test('an earlier purge that ended done is not shown as this purge\'s success', async () => {
        const earlier = status({ purgeRequired: false, lastResult: 'done', lastResultCode: 1, raw: 0x01000000 });
        const { store, clock } = await runWithBody(earlier, earlier);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.UNKNOWN, result: null });
        assert.deepEqual(clock.pending(), []);
    });

    test('an earlier result that is the same as the start read is not known', async () => {
        const earlier = status({ lastResult: 'timeLimit', lastResultCode: 2, raw: 0x02000101 });
        const { store } = await runWithBody(earlier, earlier);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.UNKNOWN, result: null });
    });

    test('a read with a purge stage at the end of the wait is not known', async () => {
        const staged = status({ stage: 'pistonPurgeFlush', stageCode: 0x55, lastResult: 'stopped', lastResultCode: 3, raw: 0x03550101 });
        const { store } = await runWithBody(status(), staged);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.UNKNOWN, result: null });
    });

    test('a new result at the end of the wait is still this purge\'s result', async () => {
        const earlier = status({ purgeRequired: false, lastResult: 'done', lastResultCode: 1, raw: 0x01000000 });
        let body = { supported: true, status: earlier };
        const { store, machine, clock } = rig({ get: () => ok(body) });
        await store.load();
        machine.show(MACHINE_STATE.IDLE);
        await store.start();
        machine.show(MACHINE_STATE.PISTON_PURGE, S.PISTON_PURGE_CHECK);
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        body = { supported: true, status: status({ lastResult: 'lowWater', lastResultCode: 9, raw: 0x09000101 }) };
        await clock.fire();
        await tick();
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.RESULT, result: 'lowWater' });
    });
});

describe('two Stop presses', () => {
    async function queuedWithTwoStops() {
        const answers = [];
        const parts = rig({ idleAnswer: () => new Promise((done) => { answers.push(done); }) });
        await parts.store.load();
        parts.machine.show(MACHINE_STATE.IDLE);
        await parts.store.start();
        parts.machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        const seen = [];
        parts.store.subscribe((s) => seen.push(s));
        const first = parts.store.stop();
        const second = parts.store.stop();
        await tick();
        return { ...parts, seen, first, second, answers };
    }

    test('a taken Stop, then a Stop not taken, while queued: Stopped when the queue ends', async () => {
        const { store, machine, first, second, answers } = await queuedWithTwoStops();
        answers[0](true);
        await first;
        answers[1](false);
        await second;
        machine.show(MACHINE_STATE.IDLE);
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.RESULT, result: 'stopped' });
        assert.equal(store.get().stopFailed, false);
    });

    test('a Stop not taken while another is open, then the queue ends, then the other is taken: Stopped', async () => {
        const { store, machine, seen, first, second, answers } = await queuedWithTwoStops();
        answers[1](false);
        await second;
        machine.show(MACHINE_STATE.IDLE);
        assert.equal(store.get().phase, PURGE_PHASE.QUEUED, 'the open Stop is still waited for');
        answers[0](true);
        await first;
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.deepEqual(store.get().outcome, { kind: OUTCOME.RESULT, result: 'stopped' });
        assert.ok(!seen.some((s) => s.phase === PURGE_PHASE.REFUSED));
    });

    test('both Stops not taken after the queue ends: the failure, and never Stopped', async () => {
        const { store, machine, seen, first, second, answers } = await queuedWithTwoStops();
        machine.show(MACHINE_STATE.IDLE);
        answers[0](false);
        await first;
        assert.equal(store.get().phase, PURGE_PHASE.QUEUED);
        answers[1](false);
        await second;
        assert.equal(store.get().phase, PURGE_PHASE.REFUSED);
        assert.equal(store.get().stopFailed, true);
        assert.ok(!seen.some((s) => s.outcome && s.outcome.result === 'stopped'));
    });
});

describe('the contract row for the start', () => {
    test('it names both 409 bodies, and the store reads them as the row says', async () => {
        const { readFileSync } = await import('node:fs');
        const contracts = JSON.parse(readFileSync(new URL('../src/data/CONTRACTS.json', import.meta.url), 'utf8'));
        const row = contracts.rest.find((entry) => entry.id === 'postMachinePistonPurge');
        assert.match(row.responseShape, new RegExp(`type:'${UNSUPPORTED_BODY.type}'`));
        assert.match(row.responseShape, new RegExp(`error:'${SUPERSEDED_BODY.error}'`));
        const gate = row.gates.find((g) => g.kind === 'two-409-bodies');
        assert.ok(gate.meaning.includes(UNSUPPORTED_BODY.type));
        assert.ok(gate.meaning.includes(SUPERSEDED_BODY.error));

        const unsupported = rig({ post: conflict(UNSUPPORTED_BODY) });
        await unsupported.store.load();
        await unsupported.store.start();
        assert.equal(unsupported.store.get().supported, false);

        const superseded = rig({ post: conflict(SUPERSEDED_BODY) });
        await superseded.store.load();
        await superseded.store.start();
        assert.equal(superseded.store.get().supported, true);
        assert.equal(superseded.store.get().phase, PURGE_PHASE.IDLE);
    });
});

describe('the nested form with no purge socket', () => {
    test('a purge that runs to its end shows each stage and the result from the machine state and the reads', async () => {
        const sockets = fakeSockets();
        const machine = machineFeed();
        const clock = fakeLater();
        let body = BENGLE;
        const transport = routedTransport({ GET: () => ok(body), POST: ok({ requestSent: true }, 202) });
        const store = createPistonPurgeStore({ transport, sockets, machine, later: clock.later });
        store.attach();
        await store.load();
        assert.equal(store.get().supported, true);
        assert.equal(store.get().needed, true);
        machine.show(MACHINE_STATE.IDLE, S.PUMP_PURGE_NEEDED);
        await store.start();
        assert.equal(store.get().phase, PURGE_PHASE.WAITING);
        const steps = [];
        for (const substate of ['pistonPurgeCheck', 'pistonPurgeFill', 'pistonPurgeSeatM2', 'pistonPurgeFlush']) {
            machine.show(MACHINE_STATE.PISTON_PURGE, substate);
            steps.push([store.get().phase, store.get().step]);
        }
        assert.deepEqual(steps, [
            [PURGE_PHASE.RUNNING, 0], [PURGE_PHASE.RUNNING, 2], [PURGE_PHASE.RUNNING, 10], [PURGE_PHASE.RUNNING, 18],
        ]);
        machine.show(MACHINE_STATE.BUSY, S.PUMP_ZEROING);
        assert.equal(store.get().phase, PURGE_PHASE.FINISHING);
        body = { supported: true, status: status({ purgeRequired: false, lastResult: 'done', lastResultCode: 1, raw: 0x01000000 }) };
        machine.show(MACHINE_STATE.IDLE);
        await tick();
        assert.equal(store.get().phase, PURGE_PHASE.FINISHED);
        assert.equal(store.get().outcome?.kind, OUTCOME.SUCCESS);
        assert.equal(store.get().needed, false);
        assert.deepEqual(clock.pending(), []);
        assert.equal(sockets.opened.length, 0, 'no purge socket is opened');
    });
});
