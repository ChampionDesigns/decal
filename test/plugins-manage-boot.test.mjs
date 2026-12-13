import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { reaBaseUrl } from '../src/data/rea-transport.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';
import { MANAGE_PROBE_PLUGIN_ID, MANAGE_TOKEN_KEY } from '../src/stores/plugins-store.js';
import { createWebStorageBackend } from '../src/lib/storage-backends.js';
import { LAYERS, STORAGE_PREFIX } from '../src/lib/storage-routes.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };
const PROBE = `/api/v1/plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;

const settle = async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function bootHarness({ listFailures = 0, extra = {} } = {}) {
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
        ...extra,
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

function pageStorage(seed) {
    const items = new Map(Object.entries(seed));
    return {
        getItem: (key) => (items.has(key) ? items.get(key) : null),
        setItem: (key, value) => { items.set(key, String(value)); },
        removeItem: (key) => { items.delete(key); },
        clear: () => { items.clear(); },
    };
}

function tokenPage() {
    const key = `${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`;
    const host = new URL(reaBaseUrl(LOCATION)).origin;
    const local = pageStorage({ [key]: JSON.stringify({ token: 'a-token', host }) });
    let changed = null;
    const h = bootHarness({
        extra: {
            backends: { [LAYERS.local]: createWebStorageBackend({ storage: local, label: 'localStorage' }) },
            onStorage: (callback) => {
                changed = callback;
                return () => { changed = null; };
            },
        },
    });
    return {
        h,
        key,
        local,
        fire(name) { if (changed) changed(name); },
        get watched() { return changed !== null; },
    };
}

describe('a token removed in another page of this skin is dropped here too', () => {
    test('the page drops the token when the other page removes it', async () => {
        const page = tokenPage();
        try {
            await page.h.boot.start();
            await settle();
            assert.equal(page.h.boot.plugins.hasToken, true, 'the saved token is read at launch');

            page.local.removeItem(page.key);
            page.fire(page.key);
            await settle();
            assert.equal(page.h.boot.plugins.hasToken, false);
        } finally {
            page.h.boot.destroy?.();
        }
    });

    test('a cleared storage drops the token, and a change to another key does not read it again', async () => {
        const page = tokenPage();
        try {
            await page.h.boot.start();
            await settle();
            page.local.removeItem(page.key);
            page.fire(`${STORAGE_PREFIX}keyboardBindings`);
            await settle();
            assert.equal(page.h.boot.plugins.hasToken, true, 'another key is not the token');

            page.fire(null);
            await settle();
            assert.equal(page.h.boot.plugins.hasToken, false, 'a clear removes every key');
        } finally {
            page.h.boot.destroy?.();
        }
    });

    test('the page stops its watch when it stops', async () => {
        const page = tokenPage();
        await page.h.boot.start();
        await settle();
        assert.equal(page.watched, true);
        page.h.boot.destroy?.();
        assert.equal(page.watched, false);
    });
});
