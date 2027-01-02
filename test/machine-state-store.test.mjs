/**
 * Asking the machine for a state — and what a 200 does NOT mean.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMachineStateStore, REQUEST_STATUS } from '../src/stores/machine-state-store.js';
import { createStartRefusalWatch } from '../src/stores/start-refusal-watch.js';
import { createStore } from '../src/stores/store.js';
import { MACHINE_STATE } from '../src/data/machine-state.js';

/** A transport whose one answer a test scripts, recording what was asked. */
function scriptedTransport(answer) {
    const calls = [];
    return {
        calls,
        request: async (path, options = {}) => {
            calls.push({ path, method: options.method ?? 'GET' });
            return answer;
        },
    };
}

const OK = { ok: true, kind: 'json', status: 200, data: null };

test('the store refuses to be built without a transport', () => {
    assert.throws(() => createMachineStateStore({}), /transport must be injected/);
});

test('a wake is a PUT, and the state name is in the path', async () => {
    const transport = scriptedTransport(OK);
    const store = createMachineStateStore({ transport });
    await store.request(MACHINE_STATE.IDLE);
    assert.equal(transport.calls.length, 1);
    assert.equal(transport.calls[0].method, 'PUT');
    assert.match(transport.calls[0].path, /\/machine\/state\/idle$/);
});

test('a 200 publishes WHAT WAS ASKED FOR, never what the machine now is', async () => {
    const store = createMachineStateStore({ transport: scriptedTransport(OK) });
    const state = await store.request(MACHINE_STATE.IDLE);
    assert.equal(state.status, REQUEST_STATUS.SENT);
    assert.equal(state.requested, MACHINE_STATE.IDLE);
    assert.equal(state.error, null);
    assert.equal(state.problem, null);
});

test('a typed 400 is a refusal and carries the server\'s own body', async () => {
    /* The one the handler can send today: espresso with blockOnNoScale on and no scale. */
    const problem = { details: 'No scale detected, blocking espresso request', type: 'block_no_scale' };
    const store = createMachineStateStore({
        transport: scriptedTransport({ ok: false, kind: 'http', status: 400, message: 'no scale', problem }),
    });
    const state = await store.request(MACHINE_STATE.ESPRESSO);
    assert.equal(state.status, REQUEST_STATUS.REFUSED);
    assert.deepEqual(state.problem, problem);
    assert.equal(state.error, null, 'a refusal is the server working, not a fault');
});

test('anything else is a failure, and the transport result is kept whole', async () => {
    const result = { ok: false, kind: 'http', status: 500, message: 'boom', problem: null };
    const store = createMachineStateStore({ transport: scriptedTransport(result) });
    const state = await store.request(MACHINE_STATE.IDLE);
    assert.equal(state.status, REQUEST_STATUS.FAILED);
    assert.deepEqual(state.error, result);
});

test('an empty state name asks for nothing at all', async () => {
    /* `MachineState.values.byName` throws on an unknown name and `withDe1`'s catch-all
     * turns that into a 500, so a caller passes the generated enum and never a literal.
     * An empty one is not sent. */
    const transport = scriptedTransport(OK);
    const store = createMachineStateStore({ transport });
    await store.request('');
    await store.request(null);
    assert.deepEqual(transport.calls, []);
});

test('the state it publishes is the whole state, every time', async () => {
    /* No field survives from the previous attempt: a refusal followed by a success must
     * not leave the refusal's body standing beside a SENT. */
    const problem = { details: 'No scale detected, blocking espresso request', type: 'block_no_scale' };
    const store = createMachineStateStore({
        transport: {
            calls: [],
            request: async (path) => (path.endsWith('espresso')
                ? { ok: false, kind: 'http', status: 400, message: 'no scale', problem }
                : OK),
        },
    });
    await store.request(MACHINE_STATE.ESPRESSO);
    assert.equal(store.get().problem, problem);
    await store.request(MACHINE_STATE.IDLE);
    assert.equal(store.get().problem, null);
    assert.equal(store.get().status, REQUEST_STATUS.SENT);
});

const SUPERSEDED = Object.freeze({
    ok: false,
    kind: 'http',
    status: 409,
    message: 'Machine write was superseded',
    problem: {
        error: 'Machine write was superseded',
        message: 'MachineStateRequestSupersededException: an idle request superseded the queued espresso request; it was not sent to the machine',
    },
});

function heldTransport() {
    const calls = [];
    return {
        calls,
        request: (path, options = {}) => new Promise((resolve) => {
            calls.push({ path, method: options.method ?? 'GET', resolve });
        }),
    };
}

for (const dropped of [MACHINE_STATE.ESPRESSO, MACHINE_STATE.SLEEPING]) {
    test(`a dropped ${dropped} request leaves the Stop on record`, async () => {
        const transport = heldTransport();
        const store = createMachineStateStore({ transport });
        const first = store.request(dropped);
        const stop = store.request(MACHINE_STATE.IDLE);
        transport.calls[1].resolve(OK);
        await stop;
        assert.equal(store.get().status, REQUEST_STATUS.SENT);
        assert.equal(store.get().requested, MACHINE_STATE.IDLE);
        transport.calls[0].resolve(SUPERSEDED);
        await first;
        assert.equal(store.get().status, REQUEST_STATUS.SENT);
        assert.equal(store.get().requested, MACHINE_STATE.IDLE);
        assert.equal(store.get().error, null);
    });

    test(`a dropped ${dropped} request answered while the Stop is still sending leaves the Stop on record`, async () => {
        const transport = heldTransport();
        const store = createMachineStateStore({ transport });
        const first = store.request(dropped);
        const stop = store.request(MACHINE_STATE.IDLE);
        transport.calls[0].resolve(SUPERSEDED);
        await first;
        assert.equal(store.get().status, REQUEST_STATUS.SENDING);
        assert.equal(store.get().requested, MACHINE_STATE.IDLE);
        transport.calls[1].resolve(OK);
        await stop;
        assert.equal(store.get().status, REQUEST_STATUS.SENT);
        assert.equal(store.get().requested, MACHINE_STATE.IDLE);
    });
}

test('a superseded request with no later request here shows no fault', async () => {
    const store = createMachineStateStore({ transport: scriptedTransport(SUPERSEDED) });
    const state = await store.request(MACHINE_STATE.ESPRESSO);
    assert.equal(state.status, REQUEST_STATUS.IDLE);
    assert.equal(state.requested, null);
    assert.equal(state.error, null);
    assert.equal(state.problem, null);
});

for (const [name, result] of [
    ['another body', { ok: false, kind: 'http', status: 409, message: 'busy', problem: { error: 'Machine is busy' } }],
    ['no body', { ok: false, kind: 'http', status: 409, message: 'conflict', problem: null }],
    ['a text body', { ok: false, kind: 'http', status: 409, message: 'conflict', problem: 'Machine write was superseded' }],
    ['the superseded text with another status', { ...SUPERSEDED, status: 500 }],
]) {
    test(`a failure with ${name} is still a failure`, async () => {
        const store = createMachineStateStore({ transport: scriptedTransport(result) });
        const state = await store.request(MACHINE_STATE.ESPRESSO);
        assert.equal(state.status, REQUEST_STATUS.FAILED);
        assert.equal(state.requested, MACHINE_STATE.ESPRESSO);
        assert.deepEqual(state.error, result);
    });
}

test('a plain 409 for the only request still shows the failure', async () => {
    const conflict = { ok: false, kind: 'http', status: 409, message: 'conflict', problem: null };
    const store = createMachineStateStore({ transport: scriptedTransport(conflict) });
    const state = await store.request(MACHINE_STATE.ESPRESSO);
    assert.equal(state.status, REQUEST_STATUS.FAILED);
    assert.equal(state.requested, MACHINE_STATE.ESPRESSO);
});

for (const [name, late] of [
    ['OK', OK],
    ['400', { ok: false, kind: 'http', status: 400, message: 'refused', problem: { error: 'block_no_scale' } }],
    ['plain 409', { ok: false, kind: 'http', status: 409, message: 'conflict', problem: null }],
    ['failure', { ok: false, kind: 'network', status: null, message: 'offline', problem: null }],
]) {
    test(`a late ${name} answer for an earlier request leaves the later one on record`, async () => {
        const transport = heldTransport();
        const store = createMachineStateStore({ transport });
        const first = store.request(MACHINE_STATE.ESPRESSO);
        const stop = store.request(MACHINE_STATE.IDLE);
        transport.calls[1].resolve(OK);
        await stop;
        const before = store.get();
        transport.calls[0].resolve(late);
        const answer = await first;
        assert.equal(store.get(), before);
        assert.equal(answer, before);
        assert.equal(store.get().status, REQUEST_STATUS.SENT);
        assert.equal(store.get().requested, MACHINE_STATE.IDLE);
    });

    test(`a late ${name} answer for an earlier request leaves a later one that still sends`, async () => {
        const transport = heldTransport();
        const store = createMachineStateStore({ transport });
        const first = store.request(MACHINE_STATE.ESPRESSO);
        const stop = store.request(MACHINE_STATE.IDLE);
        transport.calls[0].resolve(late);
        await first;
        assert.equal(store.get().status, REQUEST_STATUS.SENDING);
        assert.equal(store.get().requested, MACHINE_STATE.IDLE);
        transport.calls[1].resolve(OK);
        await stop;
        assert.equal(store.get().status, REQUEST_STATUS.SENT);
    });
}

const quiet = async () => { for (let i = 0; i < 20; i += 1) await new Promise((done) => { setImmediate(done); }); };

/** A connected app whose machine counts the refused starts. */
async function startBench({ served = true, hangs = false } = {}) {
    const calls = [];
    const bench = {
        calls,
        refusal: { count: 4, requestedState: 0, reason: 0 },
        onStart: () => {},
        refuse: (reason, requestedState = 4) => {
            bench.refusal = { count: bench.refusal.count + 1, requestedState, reason };
        },
        puts: () => calls.filter((call) => call.startsWith('PUT')),
    };
    const transport = {
        request: async (path, { method = 'GET' } = {}) => {
            calls.push(`${method} ${path.split('/').pop()}`);
            if (method === 'PUT') {
                bench.onStart();
                return OK;
            }
            if (hangs) return new Promise(() => {});
            return served ? { ...OK, data: bench.refusal } : { ok: false, kind: 'http', status: 404, message: 'nf', problem: null };
        },
    };
    const frame = (state) => ({ status: 'live', value: { state, substate: 'idle' }, receivedAt: 1 });
    const feed = createStore(frame(MACHINE_STATE.IDLE));
    bench.show = (state) => feed.set(frame(state));
    let clock = 0;
    let timers = [];
    bench.refusals = createStartRefusalWatch({
        transport, machine: feed, later: (fn, ms) => { timers.push({ fn, at: clock + ms }); },
    });
    bench.pass = async (ms) => {
        const end = clock + ms;
        await quiet();
        for (;;) {
            const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
            if (!next) break;
            timers = timers.filter((timer) => timer !== next);
            clock = next.at;
            next.fn();
            await quiet();
        }
        clock = end;
    };
    const read = bench.refusals.read();
    if (!hangs) await read;
    bench.store = createMachineStateStore({ transport, refusals: bench.refusals });
    return bench;
}

test('a start that the machine refuses carries the reason of the machine', async () => {
    for (const reason of [25, 777]) {
        for (const after of [0, 800, 2500]) {
            const bench = await startBench();
            assert.equal((await bench.store.request(MACHINE_STATE.ESPRESSO)).status, REQUEST_STATUS.SENT);
            if (after > 0) await bench.pass(after);
            bench.refuse(reason);
            await bench.pass(4000);
            assert.equal(bench.store.get().status, REQUEST_STATUS.REFUSED, `${reason} after ${after}`);
            assert.equal(bench.store.get().reason, reason);
            assert.equal(bench.store.get().requested, MACHINE_STATE.ESPRESSO);
        }
    }
});

test('a start goes out when the read of the reason never answers', async () => {
    const bench = await startBench({ hangs: true });
    void bench.store.request(MACHINE_STATE.ESPRESSO);
    assert.deepEqual(bench.calls, ['GET start-refusal', 'PUT espresso']);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
});

test('a start that the machine takes stays sent after three reads', async () => {
    const bench = await startBench();
    await bench.store.request(MACHINE_STATE.STEAM);
    await bench.pass(10000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
    assert.deepEqual(bench.calls, ['GET start-refusal', 'PUT steam', ...Array(3).fill('GET start-refusal')]);
});

test('a refusal from before the press is not the reason of a drink that runs', async () => {
    const bench = await startBench();
    bench.refuse(25);
    await bench.store.request(MACHINE_STATE.ESPRESSO);
    await bench.pass(200);
    bench.show(MACHINE_STATE.ESPRESSO);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
});

test('a refusal after the machine reached the state is not the reason of that start', async () => {
    const bench = await startBench();
    await bench.store.request(MACHINE_STATE.ESPRESSO);
    bench.show(MACHINE_STATE.ESPRESSO);
    bench.show(MACHINE_STATE.IDLE);
    bench.refuse(25);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
});

test('a refusal of another drink is not the reason of this start', async () => {
    const bench = await startBench();
    bench.onStart = () => bench.refuse(25, 5);
    await bench.store.request(MACHINE_STATE.ESPRESSO);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
});

test('a Stop ends the watch of the start', async () => {
    const bench = await startBench();
    bench.onStart = () => bench.refuse(25);
    await bench.store.request(MACHINE_STATE.ESPRESSO);
    await bench.store.request(MACHINE_STATE.IDLE);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
    assert.equal(bench.store.get().requested, MACHINE_STATE.IDLE);
});

test('an app without the reason gets one read after a start and shows no refusal', async () => {
    const bench = await startBench({ served: false });
    await bench.store.request(MACHINE_STATE.ESPRESSO);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
    assert.deepEqual(bench.calls, ['GET start-refusal', 'PUT espresso', 'GET start-refusal']);
});

test('the count of a machine that left is not the count of the next machine', async () => {
    const bench = await startBench();
    bench.refusals.forget();
    bench.refuse(25);
    await bench.store.request(MACHINE_STATE.ESPRESSO);
    await bench.pass(4000);
    assert.equal(bench.store.get().status, REQUEST_STATUS.SENT);
});
