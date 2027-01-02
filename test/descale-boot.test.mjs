import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };

const settle = async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function bootHarness() {
    const fetchImpl = async () => {
        const answer = (status, body) => ({
            ok: status === 200, status, headers: { get: () => null }, text: async () => JSON.stringify(body),
        });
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
    const list = async (found, phase) => {
        devices().emit('message', { data: JSON.stringify({
            devices: found, scanning: false,
            connectionStatus: { phase, foundMachines: [], foundScales: [], pendingAmbiguity: null },
        }) });
        await settle();
    };
    return {
        boot,
        async connect(id = 'm-1') {
            devices().emit('open', {});
            await list([{ id, name: 'a machine', type: 'machine', state: 'connected' }], 'ready');
        },
        disconnect: () => list([], 'idle'),
        listAsDisconnected: (id) => list([{ id, name: 'a machine', type: 'machine', state: 'disconnected' }], 'idle'),
    };
}

test('the descale and the cleaning forget the session for another machine, not for one that drops off and comes back', async () => {
    const h = bootHarness();
    try {
        let forgotten = 0;
        const { forget } = h.boot.descale;
        h.boot.descale.forget = () => { forgotten += 1; forget(); };
        let cleaningForgotten = 0;
        const forgetCleaning = h.boot.groupCleaning.forget;
        h.boot.groupCleaning.forget = () => { cleaningForgotten += 1; forgetCleaning(); };
        await h.boot.start();
        await h.connect('m-1');
        const first = forgotten;
        await h.disconnect();
        await h.connect('m-1');
        assert.equal(forgotten, first);
        assert.equal(cleaningForgotten, first);
        await h.disconnect();
        await h.connect('m-2');
        assert.equal(forgotten, first + 1);
        assert.equal(cleaningForgotten, first + 1);
    } finally {
        h.boot.destroy();
    }
});

test('a machine that is listed but not connected is no link', async () => {
    const h = bootHarness();
    try {
        let forgotten = 0;
        const { forget } = h.boot.descale;
        h.boot.descale.forget = () => { forgotten += 1; forget(); };
        await h.boot.start();
        await h.listAsDisconnected('m-2');
        const first = forgotten;
        await h.connect('m-1');
        assert.equal(forgotten, first + 1);
        await h.listAsDisconnected('m-1');
        await h.connect('m-1');
        await h.listAsDisconnected('m-2');
        await h.connect('m-1');
        assert.equal(forgotten, first + 1);
        await h.connect('m-2');
        assert.equal(forgotten, first + 2);
    } finally {
        h.boot.destroy();
    }
});
