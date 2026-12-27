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
    return {
        boot,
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
    };
}

test('the descale page forgets the session for another machine, not for one that drops off and comes back', async () => {
    const h = bootHarness();
    try {
        let forgotten = 0;
        const { forget } = h.boot.descale;
        h.boot.descale.forget = () => { forgotten += 1; forget(); };
        await h.boot.start();
        await h.connect('m-1');
        const first = forgotten;
        await h.disconnect();
        await h.connect('m-1');
        assert.equal(forgotten, first);
        await h.disconnect();
        await h.connect('m-2');
        assert.equal(forgotten, first + 1);
    } finally {
        h.boot.destroy();
    }
});
