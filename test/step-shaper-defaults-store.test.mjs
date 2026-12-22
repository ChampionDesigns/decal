import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStepShaperDefaultsStore } from '../src/stores/step-shaper-defaults-store.js';
import { DEFAULTS_SOURCE, FIRMWARE_DEFAULT_BLOCK } from '../src/lib/step-shaper-defaults.js';
import { readMachineSnapshot } from '../src/data/rea-address.js';
import { MACHINE_STATE } from '../src/data/machine-state.js';
import { createStore } from '../src/stores/store.js';

const ROUTE = '/machine/stepShaperDefaults';

const MACHINE_BLOCK = Object.freeze({
    version: 2,
    pump_curve: [
        { pressure: 1.0, flow: 16.0 },
        { pressure: 3.0, flow: 8.0 },
        { pressure: 9.0, flow: 4.0 },
    ],
    flow_tau: 0.5,
    flow_mode: 'rise',
    pressure_tau: 1.2,
    pressure_mode: 'both',
    pressure_filter_tau: 0.4,
    pressure_ramp_tau: 1.0,
    flow_ramp_tau: 0.8,
});

const ok = (data, code = 200) => ({ ok: true, kind: 'json', status: code, data });
const failed = (code, data = null) => ({ ok: false, kind: 'http', status: code, data, message: 'x' });

function fakeTransport(...answers) {
    const calls = [];
    const waiting = [];
    return {
        calls,
        waiting,
        request(path, options = {}) {
            calls.push({ path, method: options.method ?? 'GET' });
            const answer = answers.length > 1 ? answers.shift() : answers[0];
            if (answer === 'hold') return new Promise((resolve) => waiting.push(resolve));
            if (answer instanceof Error) return Promise.reject(answer);
            return Promise.resolve(answer);
        },
    };
}

function snapshotFeed() {
    const store = createStore({ status: 'never', value: null, receivedAt: null });
    return {
        subscribe: store.subscribe,
        get: store.get,
        push(state, substate = 'ready') {
            store.set({
                status: 'live',
                value: readMachineSnapshot({ timestamp: '2026-12-22T00:00:00.000Z', state: { state, substate } }),
                receivedAt: 1,
            });
        },
    };
}

function quietLogger() {
    const lines = [];
    const put = (level) => (...args) => lines.push({ level, text: args.join(' ') });
    return { lines, warn: put('warn'), info: put('info'), error: put('error'), debug: put('debug') };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

function idleSetup(...answers) {
    const transport = fakeTransport(...answers);
    const machine = snapshotFeed();
    machine.push(MACHINE_STATE.IDLE);
    const logger = quietLogger();
    const store = createStepShaperDefaultsStore({ transport, machine, logger });
    return { transport, machine, logger, store };
}

describe('the firmware default shaping block, read from the machine', () => {
    test('before any read the built-in values are the default', () => {
        const { store, transport } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        assert.deepEqual(store.get().block, FIRMWARE_DEFAULT_BLOCK);
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
        assert.equal(transport.calls.length, 0);
    });

    test('a 200 body replaces the built-in values', async () => {
        const { store, transport } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        store.connect();
        await settle();
        assert.deepEqual(transport.calls, [{ path: ROUTE, method: 'GET' }]);
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
        assert.deepEqual(store.get().block.pump_curve, MACHINE_BLOCK.pump_curve);
        assert.equal(store.get().block.flow_tau, 0.5);
        assert.equal(store.get().block.flow_mode, 'rise');
        assert.equal(store.get().block.pressure_ramp_tau, 1.0);
        assert.ok(Object.isFrozen(store.get().block.pump_curve[0]));
    });

    test('a 404 keeps the built-in values', async () => {
        const { store, transport } = idleSetup(failed(404, { error: 'stepShaperDefaults not supported' }));
        store.connect();
        await settle();
        assert.equal(transport.calls.length, 1);
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
        assert.deepEqual(store.get().block, FIRMWARE_DEFAULT_BLOCK);
    });

    test('a network error keeps the built-in values and does not read again', async () => {
        const { store, transport } = idleSetup(new TypeError('Failed to fetch'));
        store.connect();
        await settle();
        await settle();
        assert.equal(transport.calls.length, 1);
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
    });

    test('a 500 or a 504 keeps the built-in values and does not read again', async () => {
        for (const code of [500, 503, 504]) {
            const { store, transport } = idleSetup(failed(code));
            store.connect();
            await settle();
            assert.equal(transport.calls.length, 1, String(code));
            assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN, String(code));
        }
    });

    test('a body that the block rules refuse keeps the built-in values and logs once', async () => {
        const bad = { ...MACHINE_BLOCK, flow_tau: 99 };
        const { store, logger } = idleSetup(ok({ version: 2, settings: bad }));
        store.connect();
        await settle();
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
        assert.deepEqual(store.get().block, FIRMWARE_DEFAULT_BLOCK);
        assert.equal(logger.lines.filter((l) => l.level === 'warn').length, 1);
    });

    test('a body of another version or with no settings keeps the built-in values', async () => {
        for (const data of [{ version: 3, settings: MACHINE_BLOCK }, { version: 2 }, null, [], 'x']) {
            const { store } = idleSetup(ok(data));
            store.connect();
            await settle();
            assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN, JSON.stringify(data));
        }
    });

    test('a reconnect reads again', async () => {
        const second = { ...MACHINE_BLOCK, flow_tau: 0.3 };
        const { store, transport } = idleSetup(
            ok({ version: 2, settings: MACHINE_BLOCK }),
            ok({ version: 2, settings: second }),
        );
        store.connect();
        await settle();
        assert.equal(store.get().block.flow_tau, 0.5);
        store.connect();
        await settle();
        assert.equal(transport.calls.length, 2);
        assert.equal(store.get().block.flow_tau, 0.3);
    });

    test('a reconnect whose read fails falls back to the built-in values', async () => {
        const { store } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }), failed(404));
        store.connect();
        await settle();
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
        store.connect();
        await settle();
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
    });

    test('a link that comes back keeps the machine values while it reads again', async () => {
        const second = { ...MACHINE_BLOCK, flow_tau: 0.3 };
        const { store, transport } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }), 'hold');
        store.connect();
        await settle();
        store.recover();
        await settle();
        assert.equal(transport.calls.length, 2);
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
        assert.equal(store.get().block.flow_tau, 0.5);
        transport.waiting[0](ok({ version: 2, settings: second }));
        await settle();
        assert.equal(store.get().block.flow_tau, 0.3);
    });

    test('a link that comes back keeps the machine values when the read gets no answer', async () => {
        for (const answer of [new Error('down'), failed(503), failed(504)]) {
            const { store, transport } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }), answer);
            store.connect();
            await settle();
            store.recover();
            await settle();
            assert.equal(transport.calls.length, 2);
            assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
        }
    });

    test('a link that comes back falls back to the built-in values on a 404 or a refused body', async () => {
        for (const answer of [failed(404), ok({ version: 2, settings: { ...MACHINE_BLOCK, flow_tau: -1 } })]) {
            const { store } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }), answer);
            store.connect();
            await settle();
            store.recover();
            await settle();
            assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
            assert.equal(store.get().block, FIRMWARE_DEFAULT_BLOCK);
        }
    });

    test('a link that comes back during a shot keeps the machine values and reads after the shot', async () => {
        const second = { ...MACHINE_BLOCK, flow_tau: 0.3 };
        const { store, transport, machine } = idleSetup(
            ok({ version: 2, settings: MACHINE_BLOCK }),
            ok({ version: 2, settings: second }),
        );
        store.connect();
        await settle();
        machine.push(MACHINE_STATE.ESPRESSO, 'pouring');
        store.recover();
        await settle();
        assert.equal(transport.calls.length, 1);
        assert.equal(store.get().block.flow_tau, 0.5);
        machine.push(MACHINE_STATE.IDLE);
        await settle();
        assert.equal(transport.calls.length, 2);
        assert.equal(store.get().block.flow_tau, 0.3);
    });

    test('a link that comes back with no connect before it reads as a connect does', async () => {
        const { store, transport } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        store.recover();
        await settle();
        assert.equal(transport.calls.length, 1);
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
    });

    test('a disconnect drops the read values', async () => {
        const { store } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        store.connect();
        await settle();
        store.forget();
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
        assert.deepEqual(store.get().block, FIRMWARE_DEFAULT_BLOCK);
    });

    test('a read that ends after a disconnect changes nothing', async () => {
        const { store, transport } = idleSetup('hold');
        store.connect();
        await settle();
        store.forget();
        transport.waiting[0](ok({ version: 2, settings: MACHINE_BLOCK }));
        await settle();
        assert.equal(store.get().source, DEFAULTS_SOURCE.BUILTIN);
    });

    test('a read of the old connection does not stop the read of the new one', async () => {
        const { store, transport } = idleSetup('hold', 'hold');
        store.connect();
        await settle();
        store.connect();
        await settle();
        assert.equal(transport.calls.length, 2);
        transport.waiting[1](ok({ version: 2, settings: MACHINE_BLOCK }));
        await settle();
        transport.waiting[0](failed(404));
        await settle();
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
    });

    test('subscribers see the read values', async () => {
        const { store } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        const seen = [];
        store.subscribe((state) => seen.push(state.source));
        store.connect();
        await settle();
        assert.deepEqual(seen.at(-1), DEFAULTS_SOURCE.MACHINE);
    });
});

describe('no read during a shot', () => {
    test('a connect during a shot waits until the shot ends', async () => {
        const { store, transport, machine } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        machine.push(MACHINE_STATE.ESPRESSO, 'pouring');
        store.connect();
        await settle();
        assert.equal(transport.calls.length, 0);
        machine.push(MACHINE_STATE.ESPRESSO, 'pouringDone');
        await settle();
        assert.equal(transport.calls.length, 0);
        machine.push(MACHINE_STATE.IDLE);
        await settle();
        assert.equal(transport.calls.length, 1);
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
        machine.push(MACHINE_STATE.ESPRESSO, 'pouring');
        machine.push(MACHINE_STATE.IDLE);
        await settle();
        assert.equal(transport.calls.length, 1);
    });

    test('a connect with no machine reading yet waits for one', async () => {
        const transport = fakeTransport(ok({ version: 2, settings: MACHINE_BLOCK }));
        const machine = snapshotFeed();
        const store = createStepShaperDefaultsStore({ transport, machine, logger: quietLogger() });
        store.connect();
        await settle();
        assert.equal(transport.calls.length, 0);
        machine.push(MACHINE_STATE.ESPRESSO, 'preinfusion');
        await settle();
        assert.equal(transport.calls.length, 0);
        machine.push(MACHINE_STATE.SLEEPING);
        await settle();
        assert.equal(transport.calls.length, 1);
    });

    test('the editor read waits for the end of a shot too', async () => {
        const { store, transport, machine } = idleSetup(failed(404), ok({ version: 2, settings: MACHINE_BLOCK }));
        store.connect();
        await settle();
        machine.push(MACHINE_STATE.ESPRESSO, 'pouring');
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 1);
        machine.push(MACHINE_STATE.IDLE);
        await settle();
        assert.equal(transport.calls.length, 2);
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
    });

    test('a disconnect during the wait cancels the read', async () => {
        const { store, transport, machine } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        machine.push(MACHINE_STATE.ESPRESSO, 'pouring');
        store.connect();
        store.forget();
        machine.push(MACHINE_STATE.IDLE);
        await settle();
        assert.equal(transport.calls.length, 0);
    });
});

describe('the read when the editor opens', () => {
    test('the editor reads once when the connect read gave no value', async () => {
        const { store, transport } = idleSetup(failed(504), ok({ version: 2, settings: MACHINE_BLOCK }), failed(404));
        store.connect();
        await settle();
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 2);
        assert.equal(store.get().source, DEFAULTS_SOURCE.MACHINE);
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 2);
    });

    test('the editor read happens at most once per connection', async () => {
        const { store, transport } = idleSetup(failed(404));
        store.connect();
        await settle();
        store.ensure();
        await settle();
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 2);
        store.connect();
        await settle();
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 4);
    });

    test('the editor does not read when the value is there or a read is open', async () => {
        const { store, transport } = idleSetup('hold');
        store.connect();
        await settle();
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 1);
        transport.waiting[0](ok({ version: 2, settings: MACHINE_BLOCK }));
        await settle();
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 1);
    });

    test('the editor does not read with no machine', async () => {
        const { store, transport } = idleSetup(ok({ version: 2, settings: MACHINE_BLOCK }));
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 0);
        store.connect();
        await settle();
        store.forget();
        store.ensure();
        await settle();
        assert.equal(transport.calls.length, 1);
    });
});
