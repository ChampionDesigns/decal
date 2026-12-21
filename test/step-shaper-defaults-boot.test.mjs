import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';
import { DEFAULTS_SOURCE } from '../src/lib/step-shaper-defaults.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };
const ROUTE = '/api/v1/machine/stepShaperDefaults';

const MACHINE_BLOCK = {
    version: 2,
    pump_curve: [{ pressure: 1.0, flow: 16.0 }, { pressure: 9.0, flow: 4.0 }],
    flow_tau: 0.5,
    flow_mode: 'both',
    pressure_tau: 1.2,
    pressure_mode: 'both',
    pressure_filter_tau: 0.4,
    pressure_ramp_tau: 1.0,
    flow_ramp_tau: 0.8,
};

const settle = async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function bootHarness() {
    const reads = [];
    const fetchImpl = async (url) => {
        const answer = (status, body) => ({
            ok: status === 200, status, headers: { get: () => null }, text: async () => JSON.stringify(body),
        });
        if (url.endsWith(ROUTE)) {
            reads.push(url);
            return answer(200, { version: 2, settings: MACHINE_BLOCK });
        }
        return answer(500, { e: 'device not connected' });
    };
    const sockets = [];
    const createSocket = (url) => {
        const listeners = new Map();
        const socket = {
            url,
            closed: false,
            addEventListener(t, f) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); },
            removeEventListener(t, f) { listeners.get(t)?.delete(f); },
            close() { this.closed = true; },
            send() {},
            emit(type, event = {}) { for (const f of [...(listeners.get(type) ?? [])]) f({ type, ...event }); },
        };
        sockets.push(socket);
        return socket;
    };
    const later = () => () => {};
    const boot = createAppBoot({
        fetch: fetchImpl, createSocket, location: LOCATION, importModule: async () => ({}), later,
    });
    const newest = (path) => [...sockets].reverse().find((s) => String(s.url).includes(path));
    const devices = () => newest(WS_CHANNELS.devices.path);
    return {
        boot,
        reads,
        async state(state, substate) {
            const socket = newest(WS_CHANNELS.machineSnapshot.path);
            socket.emit('open', {});
            socket.emit('message', { data: JSON.stringify({
                timestamp: new Date().toISOString(), state: { state, substate },
            }) });
            await settle();
        },
        async connect(id = 'm-1') {
            const socket = devices();
            socket.emit('open', {});
            socket.emit('message', { data: JSON.stringify({
                devices: [{ id, name: 'a machine', type: 'machine', state: 'connected' }],
                scanning: false,
                connectionStatus: { phase: 'ready', foundMachines: [], foundScales: [], pendingAmbiguity: null },
            }) });
            await settle();
        },
        async disconnect() {
            devices().emit('message', { data: JSON.stringify({
                devices: [], scanning: false,
                connectionStatus: { phase: 'idle', foundMachines: [], foundScales: [], pendingAmbiguity: null },
            }) });
            await settle();
        },
        async relink() {
            devices().emit('close', {});
            devices().emit('open', {});
            await settle();
        },
    };
}

describe('the app reads the machine default shaping block once per connection', () => {
    test('one read at connect, one after a relink, none for a disconnect', async () => {
        const h = bootHarness();
        try {
            await h.boot.start();
            await h.state('idle', 'ready');
            assert.equal(h.reads.length, 0);
            await h.connect();
            assert.equal(h.reads.length, 1);
            assert.equal(h.boot.stepShaperDefaults.get().source, DEFAULTS_SOURCE.MACHINE);
            assert.equal(h.boot.stepShaperDefaults.get().block.flow_tau, 0.5);
            await h.relink();
            assert.equal(h.reads.length, 2);
            await h.disconnect();
            assert.equal(h.reads.length, 2);
            assert.equal(h.boot.stepShaperDefaults.get().source, DEFAULTS_SOURCE.BUILTIN);
            await h.connect('m-2');
            assert.equal(h.reads.length, 3);
        } finally {
            h.boot.destroy();
        }
    });

    test('a relink during a shot keeps the machine values and reads only after the shot', async () => {
        const h = bootHarness();
        try {
            await h.boot.start();
            await h.state('idle', 'ready');
            await h.connect();
            assert.equal(h.reads.length, 1);
            await h.state('espresso', 'pouring');
            await h.relink();
            await h.state('espresso', 'pouring');
            assert.equal(h.reads.length, 1);
            assert.equal(h.boot.stepShaperDefaults.get().source, DEFAULTS_SOURCE.MACHINE,
                'the machine values stay while the link is read again');
            await h.state('idle', 'ready');
            assert.equal(h.reads.length, 2);
        } finally {
            h.boot.destroy();
        }
    });
});
