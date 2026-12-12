import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';
import { MANAGE_PROBE_PLUGIN_ID } from '../src/stores/plugins-store.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };
const PROBE = `/api/v1/plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;

const settle = async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function bootHarness({ listFailures = 0 } = {}) {
    const probes = [];
    const lists = [];
    let failuresLeft = listFailures;
    const fetchImpl = async (url, init = {}) => {
        const answer = (status, body) => ({
            ok: status >= 200 && status < 300,
            status,
            headers: { get: () => null },
            text: async () => JSON.stringify(body),
        });
        const path = new URL(url).pathname;
        if (path === '/api/v1/plugins') {
            lists.push(init.method ?? 'GET');
            if (failuresLeft > 0) {
                failuresLeft -= 1;
                return answer(503, { error: 'not ready' });
            }
            return answer(200, []);
        }
        if (path === PROBE) {
            probes.push({ method: init.method ?? 'GET', headers: init.headers ?? {} });
            return answer(404, { error: 'Plugin not found' });
        }
        return answer(500, { e: 'device not connected' });
    };
    const sockets = [];
    const createSocket = (url) => {
        const listeners = new Map();
        const socket = {
            url,
            addEventListener(t, f) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); },
            removeEventListener(t, f) { listeners.get(t)?.delete(f); },
            close() {},
            send() {},
            emit(type, event = {}) { for (const f of [...(listeners.get(type) ?? [])]) f({ type, ...event }); },
        };
        sockets.push(socket);
        return socket;
    };
    const boot = createAppBoot({
        fetch: fetchImpl, createSocket, location: LOCATION, importModule: async () => ({}), later: () => () => {},
    });
    const devices = () => [...sockets].reverse().find((s) => String(s.url).includes(WS_CHANNELS.devices.path));
    return {
        boot,
        probes,
        lists,
        async open() {
            devices().emit('open', {});
            devices().emit('message', { data: JSON.stringify({
                devices: [{ id: 'm-1', name: 'a machine', type: 'machine', state: 'connected' }],
                scanning: false,
                connectionStatus: { phase: 'ready', foundMachines: [], foundScales: [], pendingAmbiguity: null },
            }) });
            await settle();
        },
        async close() {
            devices().emit('close', {});
            await settle();
        },
    };
}

describe('the app boot asks once if this skin may change plugins, and again after a reconnect', () => {
    test('one probe at launch, none for the first link, one for each link that comes back', async () => {
        const h = bootHarness();
        try {
            await h.boot.start();
            await settle();
            assert.equal(h.probes.length, 1, 'one probe after the plugin list loads');
            assert.equal(h.boot.plugins.canManage, true);

            await h.open();
            assert.equal(h.probes.length, 1, 'the first link is not a reconnect');

            await h.close();
            assert.equal(h.probes.length, 1, 'a closed link sends nothing');
            await h.open();
            assert.equal(h.probes.length, 2, 'the link came back');

            await h.close();
            await h.open();
            assert.equal(h.probes.length, 3);
            await settle();
            assert.equal(h.probes.length, 3, 'no probe loop');
        } finally {
            h.boot.destroy?.();
        }
    });

    test('the probe is a POST with no Authorization header', async () => {
        const h = bootHarness();
        try {
            await h.boot.start();
            await settle();
            assert.equal(h.probes[0].method, 'POST');
            const names = Object.keys(h.probes[0].headers).map((name) => name.toLowerCase());
            assert.ok(!names.includes('authorization'));
        } finally {
            h.boot.destroy?.();
        }
    });
});

describe('a failed plugin list read at launch is read again on the first link', () => {
    test('the first link reads the list again and sends one probe', async () => {
        const h = bootHarness({ listFailures: 1 });
        try {
            await h.boot.start();
            await settle();
            assert.equal(h.lists.length, 1, 'the launch read');
            assert.equal(h.boot.plugins.get().status, 'unavailable');
            assert.equal(h.probes.length, 0, 'no list, so no probe yet');

            await h.open();
            await settle();
            assert.equal(h.lists.length, 2, 'the first link reads the list again');
            assert.equal(h.boot.plugins.get().status, 'ready');
            assert.equal(h.probes.length, 1, 'and asks once if this skin may change plugins');
            assert.equal(h.boot.plugins.canManage, true);

            await settle();
            assert.equal(h.probes.length, 1, 'no second probe');
        } finally {
            h.boot.destroy?.();
        }
    });

    test('a launch read that worked is not read again on the first link', async () => {
        const h = bootHarness();
        try {
            await h.boot.start();
            await settle();
            await h.open();
            await settle();
            assert.equal(h.lists.length, 1);
            assert.equal(h.probes.length, 1);
        } finally {
            h.boot.destroy?.();
        }
    });
});
