import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };
const CAPABILITIES = '/api/v1/machine/capabilities';

const settle = async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function bootHarness(answers) {
    const queue = [...answers];
    const reads = [];
    const fetchImpl = async (url) => {
        const answer = (status, body) => ({
            ok: status === 200, status, headers: { get: () => null }, text: async () => JSON.stringify(body),
        });
        if (url.endsWith(CAPABILITIES)) {
            reads.push(url);
            const next = queue.length > 1 ? queue.shift() : queue[0];
            return next === 500 ? answer(500, { e: 'device not connected' }) : answer(200, { capabilities: next });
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
    const timers = [];
    const later = (fn, ms) => {
        const timer = { fn, ms, cancelled: false };
        timers.push(timer);
        return () => { timer.cancelled = true; };
    };
    const boot = createAppBoot({
        fetch: fetchImpl, createSocket, location: LOCATION, importModule: async () => ({}), later,
    });
    const devices = () => [...sockets].reverse().find((s) => String(s.url).includes(WS_CHANNELS.devices.path));
    const live = () => timers.filter((timer) => !timer.cancelled && !timer.fired);
    return {
        boot,
        reads,
        timers,
        live,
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
        async fireNext() {
            const timer = live()[0];
            assert.ok(timer, 'a retry is waiting');
            timer.fired = true;
            timer.fn();
            await settle();
            return timer.ms;
        },
    };
}

function memoryBackend() {
    const data = new Map();
    return {
        async get(key) { return data.get(key); },
        async set(key, value) { data.set(key, value); return true; },
        async remove(key) { data.delete(key); return true; },
    };
}

async function steamModelOver(boot, remembered) {
    const storage = createStorageRouter({ backends: {
        [LAYERS.local]: memoryBackend(),
        [LAYERS.session]: memoryBackend(),
        [LAYERS.kv]: memoryBackend(),
        [LAYERS.kvNumpad]: memoryBackend(),
    } });
    await storage.set('steamTempWhenOn', remembered);
    const settings = createSettingsStore({ storage, capabilities: { capability: () => 'present' } });
    const model = createSettingsLeafModel({
        settings,
        machine: { read: async () => ({ steamTargetTemperature: 0 }), write: async () => true },
        limits: () => boot.capabilities.machineLimits().value,
        machineClass: () => boot.capabilities.machineClass(),
    });
    await model.load('machine-steam');
    const row = model.allRows('machine-steam').find((view) => view.id === 'machine-steam-enabled').row;
    return { model, row };
}

describe('a capability read that fails while a machine is connected is read again', () => {
    test('500 once, then 200: the class becomes known, and Steam on then stages an in-range value', async () => {
        const h = bootHarness([500, 500, []]);
        try {
            await h.boot.start();
            await h.connect();
            assert.equal(h.boot.capabilities.machineClass(), null);
            const before = await steamModelOver(h.boot, 175);
            assert.equal((await before.model.set(before.row, true)).ok, false);

            assert.equal(await h.fireNext(), 500);
            assert.equal(h.boot.capabilities.machineClass(), 'de1');
            assert.equal(h.live().length, 0, 'no retry after a read that answered');

            const after = await steamModelOver(h.boot, 175);
            assert.equal((await after.model.set(after.row, true)).ok, true);
            assert.equal(after.model.pendingPatch.steamTargetTemperature, 160);
        } finally {
            h.boot.destroy();
        }
    });

    test('a route that always answers 500 is read a bounded number of times, with growing gaps', async () => {
        const h = bootHarness([500]);
        try {
            await h.boot.start();
            const atBoot = h.reads.length;
            assert.equal(h.live().length, 0, 'no retry while no machine is connected');
            await h.connect();
            const gaps = [];
            while (h.live().length > 0) gaps.push(await h.fireNext());
            assert.deepEqual(gaps, [500, 1000, 2000, 4000, 8000]);
            assert.equal(h.reads.length - atBoot, 6);
            assert.equal(h.boot.capabilities.machineClass(), null);
        } finally {
            h.boot.destroy();
        }
    });

    test('a link that comes back over the same machine reads again while the class is unknown', async () => {
        const h = bootHarness([500, 500, 500, 500, 500, 500, 500, ['integratedScale']]);
        try {
            await h.boot.start();
            await h.connect();
            while (h.live().length > 0) await h.fireNext();
            assert.equal(h.boot.capabilities.machineClass(), null);
            const reads = h.reads.length;
            await h.relink();
            assert.equal(h.reads.length, reads + 1);
            assert.equal(h.boot.capabilities.machineClass(), 'bengle');
        } finally {
            h.boot.destroy();
        }
    });

    test('a link that comes back with the class known does not read it again', async () => {
        const h = bootHarness([[]]);
        try {
            await h.boot.start();
            await h.connect();
            assert.equal(h.boot.capabilities.machineClass(), 'de1');
            const reads = h.reads.length;
            await h.relink();
            assert.equal(h.reads.length, reads);
        } finally {
            h.boot.destroy();
        }
    });

    test('a relink or a machine swap while a retry waits leaves one retry, and the old one reads nothing', async () => {
        const h = bootHarness([500]);
        try {
            await h.boot.start();
            await h.connect('m-1');
            assert.equal(h.live().length, 1);
            const first = h.live()[0];

            let reads = h.reads.length;
            await h.relink();
            assert.equal(h.reads.length, reads + 1);
            assert.equal(h.live().length, 1);
            assert.equal(first.cancelled, true);

            const second = h.live()[0];
            reads = h.reads.length;
            await h.connect('m-2');
            assert.equal(h.reads.length, reads + 1);
            assert.equal(h.live().length, 1);
            assert.equal(second.cancelled, true);

            reads = h.reads.length;
            first.fn();
            second.fn();
            await settle();
            assert.equal(h.reads.length, reads, 'a retry of an older round reads nothing');
            assert.equal(h.live().length, 1);
        } finally {
            h.boot.destroy();
        }
    });

    test('a machine that leaves, or a boot that ends, cancels the waiting retry', async () => {
        const gone = bootHarness([500]);
        await gone.boot.start();
        await gone.connect();
        assert.equal(gone.live().length, 1);
        await gone.disconnect();
        assert.equal(gone.live().length, 0);
        gone.boot.destroy();

        const ended = bootHarness([500]);
        await ended.boot.start();
        await ended.connect();
        assert.equal(ended.live().length, 1);
        ended.boot.destroy();
        assert.equal(ended.live().length, 0);
    });
});
