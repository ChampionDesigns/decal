import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
    createPluginsStore,
    MANAGE,
    MANAGE_PROBE_PLUGIN_ID,
    MANAGE_REASON,
    MANAGE_TOKEN_KEY,
} from '../src/stores/plugins-store.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS, STORAGE_PREFIX, STORAGE_ROUTES, settingsKeys } from '../src/lib/storage-routes.js';
import { reaSuccess, reaFailure } from '../src/data/rea-errors.js';

const TOKEN = 'rea_9f1c2d7e4b6a8c0d1e2f3a4b5c6d7e8f';
const UNSCOPED = 'rea_00aa11bb22cc33dd44ee55ff66778899';
const PLUGIN_ID = 'weather.reaplugin';
const PROBE_PATH = `/plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;
const MANAGEMENT = /^\/plugins\/[^/]+\/(enable|disable|settings)$/;

const ok = (data, status = 200) => reaSuccess({ status, data, method: 'GET', url: 'test' });
const refused = (status, error) => reaFailure('http', {
    status, message: `test ${status}`, problem: { error }, method: 'POST', url: 'test',
});

function protectedApp({ protect = true, token = TOKEN, unscoped = UNSCOPED } = {}) {
    const calls = [];
    const plugins = [{ id: PLUGIN_ID, name: 'Weather', autoLoad: true, settings: { Location: { type: 'string' } } }];
    let settings = { Location: 'Hobart' };
    const check = (headers) => {
        if (!protect) return null;
        const said = headers?.Authorization;
        const found = typeof said === 'string' ? /^Bearer\s+(\S+)$/.exec(said) : null;
        if (!found) return refused(401, 'Missing or malformed bearer token');
        if (found[1] === token) return null;
        if (found[1] === unscoped) return refused(403, 'Token is not scoped for extensions:manage');
        return refused(401, 'Invalid token');
    };
    return {
        calls,
        socketUrl: () => 'ws://test',
        url: (path) => `http://test${path}`,
        async request(path, { method = 'GET', body, headers = null } = {}) {
            calls.push({ path, method, headers: headers ? { ...headers } : null });
            if (method === 'GET' && path === '/plugins') return ok(plugins.map((p) => ({ ...p })));
            if (method === 'GET' && path === `/plugins/${PLUGIN_ID}/settings`) return ok({ ...settings });
            if (method === 'POST' && MANAGEMENT.test(path)) {
                const denial = check(headers);
                if (denial) return denial;
                if (path === PROBE_PATH) return refused(404, 'Plugin not found');
                if (path.endsWith('/settings')) {
                    settings = { ...settings, ...body };
                    return ok({ ...settings });
                }
                plugins[0].autoLoad = path.endsWith('/enable');
                return ok({ message: 'ok', id: PLUGIN_ID });
            }
            return refused(503, 'no route');
        },
    };
}

function tokenStorage(seed = null) {
    const local = createMemoryBackend();
    const storage = createStorageRouter({
        backends: { [LAYERS.local]: local, [LAYERS.session]: createMemoryBackend() },
    });
    if (seed !== null) local.set(`${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`, { token: seed, host: 'http://test' });
    return { storage, local };
}

function captureLogs() {
    const lines = [];
    const keep = (...parts) => lines.push(parts.map((part) => {
        if (part instanceof Error) return `${part.message} ${part.stack ?? ''}`;
        try { return typeof part === 'string' ? part : JSON.stringify(part); } catch { return String(part); }
    }).join(' '));
    const logger = { debug: keep, info: keep, warn: keep, error: keep };
    logger.scope = () => logger;
    return { logger, lines };
}

const probes = (transport) => transport.calls.filter((call) => call.path === PROBE_PATH);
const bearerOf = (call) => call.headers?.Authorization ?? null;

describe('the plugin management token goes only on plugin changes', () => {
    test('with a saved token, every management request after the first refusal carries it and no read does', async () => {
        const transport = protectedApp();
        const { storage } = tokenStorage(TOKEN);
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        await store.loadSettings(PLUGIN_ID);
        assert.equal(await store.setEnabled(PLUGIN_ID, false), true);
        assert.equal(await store.setEnabled(PLUGIN_ID, true), true);
        assert.equal(await store.writeSettings(PLUGIN_ID, { Location: 'Perth' }), true);

        const management = transport.calls.filter((call) => call.method === 'POST');
        const reads = transport.calls.filter((call) => call.method === 'GET');
        assert.deepEqual(management.map((call) => call.path), [
            PROBE_PATH,
            PROBE_PATH,
            `/plugins/${PLUGIN_ID}/disable`,
            `/plugins/${PLUGIN_ID}/enable`,
            `/plugins/${PLUGIN_ID}/settings`,
        ]);
        assert.equal(bearerOf(management[0]), null, 'the first probe asks without the token');
        for (const call of management.slice(1)) assert.equal(bearerOf(call), `Bearer ${TOKEN}`, call.path);
        assert.ok(reads.length >= 3);
        for (const call of reads) assert.equal(bearerOf(call), null, `${call.method} ${call.path}`);
    });

    test('without a token, no request carries an Authorization header', async () => {
        const transport = protectedApp({ protect: false });
        const { storage } = tokenStorage();
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.ALLOWED, 'an app without protection still works');
        assert.equal(await store.setEnabled(PLUGIN_ID, false), true);
        assert.equal(await store.writeSettings(PLUGIN_ID, { Location: 'Perth' }), true);
        for (const call of transport.calls) assert.equal(bearerOf(call), null, call.path);
    });

    test('a token sent to an app without protection does no harm', async () => {
        const transport = protectedApp({ protect: false });
        const { storage } = tokenStorage(TOKEN);
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        assert.equal(await store.setEnabled(PLUGIN_ID, false), true);
    });

    test('the page address of a plugin never holds the token', async () => {
        const transport = protectedApp();
        const { storage } = tokenStorage(TOKEN);
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        assert.doesNotMatch(String(store.pageUrl(PLUGIN_ID, 'ui')), new RegExp(TOKEN));
    });
});

describe('the app answer picks the note, the store keeps the reason', () => {
    test('401 without a token is the missing-token reason', async () => {
        const store = createPluginsStore({ transport: protectedApp(), tokenStore: tokenStorage().storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, MANAGE_REASON.NO_TOKEN);
    });

    test('401 with a token is the bad-token reason', async () => {
        const store = createPluginsStore({ transport: protectedApp(), tokenStore: tokenStorage('rea_revoked').storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, MANAGE_REASON.BAD_TOKEN);
    });

    test('403 for the scope is the scope reason', async () => {
        const store = createPluginsStore({ transport: protectedApp(), tokenStore: tokenStorage(UNSCOPED).storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, MANAGE_REASON.SCOPE);
    });

    test('403 for the scope with no token saved gets no token note', async () => {
        const transport = protectedApp();
        transport.request = async (path, options = {}) => {
            transport.calls.push({ path, method: options.method ?? 'GET', headers: options.headers ?? null });
            if ((options.method ?? 'GET') === 'GET') return ok([]);
            return refused(403, 'Token is not scoped for extensions:manage');
        };
        const store = createPluginsStore({ transport, tokenStore: tokenStorage(null).storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, null);
    });

    test('a refused write keeps the reason the app gave', async () => {
        const transport = protectedApp();
        const store = createPluginsStore({ transport, tokenStore: tokenStorage(TOKEN).storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        transport.request = async (path, options = {}) => {
            transport.calls.push({ path, method: options.method ?? 'GET', headers: options.headers ?? null });
            return refused(401, 'Invalid token');
        };
        assert.equal(await store.setEnabled(PLUGIN_ID, false), false);
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, MANAGE_REASON.BAD_TOKEN);
    });

    test('the origin refusal is not a token reason', async () => {
        const transport = protectedApp();
        transport.request = async (path, { method = 'GET' } = {}) => (method === 'GET'
            ? ok([])
            : refused(403, 'Extension management is not allowed from this browser origin'));
        const store = createPluginsStore({ transport, tokenStore: tokenStorage(TOKEN).storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.ORIGIN);
        assert.equal(store.get().manageReason, null);
    });
});

describe('save and remove change the token and ask the app again', () => {
    test('save stores the token under one key, shows only its end and probes again', async () => {
        const transport = protectedApp();
        const { storage, local } = tokenStorage();
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.REFUSED);
        const before = probes(transport).length;

        assert.equal(await store.saveToken(`  ${TOKEN}  `), true);

        assert.deepEqual(await local.get(`${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`), { token: TOKEN, host: 'http://test' });
        assert.deepEqual(store.get().token, { saved: true, tail: TOKEN.slice(-4) });
        assert.deepEqual(probes(transport).slice(before).map(bearerOf), [null, `Bearer ${TOKEN}`],
            'a new check asks without the token first');
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        assert.equal(store.get().manageReason, null);
    });

    test('remove deletes the key, clears the state and probes again without the token', async () => {
        const transport = protectedApp();
        const { storage, local } = tokenStorage(TOKEN);
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        const before = probes(transport).length;

        assert.equal(await store.removeToken(), true);

        assert.equal(await local.get(`${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`), undefined);
        assert.deepEqual(store.get().token, { saved: false, tail: '' });
        assert.equal(probes(transport).length, before + 1);
        assert.equal(bearerOf(probes(transport).at(-1)), null);
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, MANAGE_REASON.NO_TOKEN);
    });

    test('an empty token or one with a space is not saved', async () => {
        const transport = protectedApp();
        const { storage, local } = tokenStorage();
        const store = createPluginsStore({ transport, tokenStore: storage });
        await store.load();
        const before = probes(transport).length;
        assert.equal(await store.saveToken('   '), false);
        assert.equal(await store.saveToken('two words'), false);
        assert.equal(await local.get(`${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`), undefined);
        assert.equal(probes(transport).length, before, 'no probe for a refused token');
    });

    test('a short token is saved with no characters shown', async () => {
        const store = createPluginsStore({ transport: protectedApp({ protect: false }), tokenStore: tokenStorage().storage });
        await store.load();
        assert.equal(await store.saveToken('abcd1234'), true);
        assert.deepEqual(store.get().token, { saved: true, tail: '' });
    });

    test('storage that refuses the token leaves the store as it was', async () => {
        const transport = protectedApp();
        const tokenStore = { get: async () => null, set: async () => false, remove: async () => false };
        const store = createPluginsStore({ transport, tokenStore });
        await store.load();
        const before = probes(transport).length;
        assert.equal(await store.saveToken(TOKEN), false);
        assert.deepEqual(store.get().token, { saved: false, tail: '' });
        assert.equal(probes(transport).length, before);
    });
});

describe('the token never leaves the request header', () => {
    let saved;
    const lines = [];
    beforeEach(() => {
        saved = {};
        lines.length = 0;
        for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
            saved[name] = console[name];
            console[name] = (...parts) => { lines.push(parts.map(String).join(' ')); };
        }
    });
    afterEach(() => {
        for (const [name, fn] of Object.entries(saved)) console[name] = fn;
    });

    test('no log line, store state or request path holds the token', async () => {
        const captured = captureLogs();
        const transport = protectedApp();
        const { storage } = tokenStorage();
        const store = createPluginsStore({ transport, logger: captured.logger, tokenStore: storage });
        const states = [];
        store.subscribe((state) => states.push(JSON.stringify(state)));
        await store.load();
        await store.saveToken('rea_wrong_token_value_000');
        await store.setEnabled(PLUGIN_ID, false);
        await store.saveToken(UNSCOPED);
        await store.writeSettings(PLUGIN_ID, { Location: 'Perth' });
        await store.saveToken(TOKEN);
        await store.setEnabled(PLUGIN_ID, false);
        await store.writeSettings(PLUGIN_ID, { Location: 'Perth' });
        transport.request = async () => refused(401, 'Invalid token');
        await store.setEnabled(PLUGIN_ID, true);
        await store.removeToken();

        const secrets = [TOKEN, UNSCOPED, 'rea_wrong_token_value_000'];
        const text = [...lines, ...captured.lines, ...states, JSON.stringify(store.get())].join('\n');
        for (const secret of secrets) {
            assert.ok(!text.includes(secret), 'a token reached a log line or the store state');
        }
        assert.ok(captured.lines.length > 0, 'the refusals were logged');
        assert.ok(states.length > 0);
        const urls = transport.calls.map((call) => call.path).join('\n');
        for (const secret of secrets) assert.ok(!urls.includes(secret), 'a token reached a path');
    });
});

describe('the token key', () => {
    test('is a device key of this browser that no settings page loads', () => {
        const row = STORAGE_ROUTES[MANAGE_TOKEN_KEY];
        assert.equal(row.layer, LAYERS.local);
        assert.equal(row.leaf, undefined);
        assert.ok(!settingsKeys().includes(MANAGE_TOKEN_KEY));
    });
});
