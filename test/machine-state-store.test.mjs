/**
 * Asking the machine for a state — and what a 200 does NOT mean.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createMachineStateStore, REQUEST_STATUS } from '../src/stores/machine-state-store.js';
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

/** An app whose machine counts the refused starts; `reason` is what it gives for the next one. */
function refusingTransport({ reason = null, served = true, after = 0 } = {}) {
    const calls = [];
    let count = 4;
    let last = 0;
    let reads = 0;
    let due = null;
    return {
        calls,
        request: async (path, { method = 'GET' } = {}) => {
            calls.push(`${method} ${path.split('/').pop()}`);
            if (method === 'PUT') {
                if (reason !== null) due = reads + after;
                return OK;
            }
            if (!served) return { ok: false, kind: 'http', status: 404, message: 'nf', problem: null };
            if (due !== null && reads >= due) { due = null; count += 1; last = reason; }
            reads += 1;
            return { ...OK, data: { count, requestedState: 4, reason: last } };
        },
    };
}

const atOnce = (fn) => { setImmediate(fn); return () => {}; };
const quiet = async () => { for (let i = 0; i < 20; i += 1) await new Promise((done) => { setImmediate(done); }); };

test('a start that the machine refuses carries the reason of the machine', async () => {
    for (const reason of [25, 777]) {
        for (const after of [0, 2]) {
            const store = createMachineStateStore({ transport: refusingTransport({ reason, after }), later: atOnce });
            const sent = await store.request(MACHINE_STATE.ESPRESSO);
            assert.equal(sent.status, REQUEST_STATUS.SENT);
            await quiet();
            assert.equal(store.get().status, REQUEST_STATUS.REFUSED, `${reason} after ${after}`);
            assert.equal(store.get().reason, reason);
            assert.equal(store.get().requested, MACHINE_STATE.ESPRESSO);
        }
    }
});

test('a start that the machine accepts stays sent, and the watch ends', async () => {
    const transport = refusingTransport();
    const store = createMachineStateStore({ transport, later: atOnce });
    await store.request(MACHINE_STATE.STEAM);
    await quiet();
    assert.equal(store.get().status, REQUEST_STATUS.SENT);
    assert.equal(transport.calls.filter((call) => call.startsWith('GET')).length, 4);
});

test('an app without the reason sends the start and reads nothing after it', async () => {
    const transport = refusingTransport({ reason: 25, served: false });
    const store = createMachineStateStore({ transport, later: atOnce });
    await store.request(MACHINE_STATE.ESPRESSO);
    await quiet();
    assert.equal(store.get().status, REQUEST_STATUS.SENT);
    assert.deepEqual(transport.calls, ['GET start-refusal', 'PUT espresso']);
});

test('a Stop waits for no reason, and a start that it overtakes is not sent', async () => {
    const transport = refusingTransport();
    const store = createMachineStateStore({ transport, later: atOnce });
    const start = store.request(MACHINE_STATE.ESPRESSO);
    await store.request(MACHINE_STATE.IDLE);
    await start;
    await quiet();
    assert.deepEqual(transport.calls.filter((call) => call.startsWith('PUT')), ['PUT idle']);
    assert.equal(store.get().requested, MACHINE_STATE.IDLE);
});
