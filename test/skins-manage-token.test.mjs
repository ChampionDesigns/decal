import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { createSkinsStore, SKIN_ID } from '../src/stores/skins-store.js';
import { createPluginsStore, MANAGE_PROBE_PLUGIN_ID } from '../src/stores/plugins-store.js';
import {
    MANAGE,
    MANAGE_REASON,
    MANAGE_ROUTE_IDS,
    MANAGE_TOKEN_KEY,
    createManageToken,
} from '../src/stores/manage-access.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS, STORAGE_PREFIX } from '../src/lib/storage-routes.js';
import { reaSuccess, reaFailure } from '../src/data/rea-errors.js';
import { routeById } from '../src/data/rea-routes.js';
import { readReaFile } from '../scripts/lib/rea-source.js';
import { readFileSync } from 'node:fs';

const TOKEN = 'rea_51ab7c3d9e0f2a4b6c8d0e1f3a5b7c9d';
const UNSCOPED = 'rea_8e6c4a2f0d1b3e5c7a9f1d3b5e7c9a0f';
const WRONG = 'rea_revoked_1111111111111111111111';
const ORIGIN = 'Extension management is not allowed from this browser origin';
const PROBE = `POST /plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;

const SKIN_CHANGES = [
    /^PUT \/webui\/skins\/default$/,
    /^POST \/webui\/skins\/update$/,
    /^DELETE \/webui\/skins\/[^/]+$/,
    /^POST \/webui\/server\/(start|stop)$/,
];
const PLUGIN_CHANGES = /^POST \/plugins\/[^/]+\/(enable|disable|settings)$/;

const ok = (data, status = 200) => reaSuccess({ status, data, method: 'GET', url: 'test' });
const refused = (status, error) => reaFailure('http', {
    status, message: `test ${status}`, problem: { error }, method: 'POST', url: 'test',
});

function protectedApp({ protect = true } = {}) {
    const app = {
        protect,
        token: TOKEN,
        unscoped: UNSCOPED,
        origin: false,
        skins: [
            { id: 'decal', name: 'Decal', version: '0.1.0', isBundled: false },
            { id: 'other', name: 'Other', version: '1.0.0', isBundled: false },
            { id: 'third', name: 'Third', version: '2.0.0', isBundled: false },
        ],
        chosen: 'decal',
        serving: 'decal',
    };
    const calls = [];
    const check = (headers) => {
        if (app.origin) return refused(403, ORIGIN);
        if (!app.protect) return null;
        const said = headers?.Authorization;
        const found = typeof said === 'string' ? /^Bearer\s+(\S+)$/.exec(said) : null;
        if (!found) return refused(401, 'Missing or malformed bearer token');
        if (found[1] === app.token) return null;
        if (found[1] === app.unscoped) return refused(403, 'Token is not scoped for extensions:manage');
        return refused(401, 'Invalid token');
    };
    const transport = {
        app,
        calls,
        socketUrl: () => 'ws://test',
        url: (path) => `http://test${path}`,
        async request(path, { method = 'GET', body, headers = null } = {}) {
            const key = `${method} ${path}`;
            calls.push({ key, headers: headers ? { ...headers } : null });
            if (key === 'GET /webui/skins') {
                const list = app.skins.map((skin) => ({ ...skin }));
                const hold = app.holdList?.shift();
                if (hold) await hold;
                return ok(list);
            }
            if (key === 'GET /webui/skins/default') {
                const id = app.chosen;
                const hold = app.holdDefault;
                app.holdDefault = null;
                if (hold) await hold;
                return ok({ id });
            }
            if (key === 'GET /plugins') return ok([]);
            if (PLUGIN_CHANGES.test(key) || SKIN_CHANGES.some((route) => route.test(key))) {
                const denial = check(headers);
                if (denial) return denial;
                if (key === PROBE) return refused(404, 'Plugin not found');
                if (key === 'PUT /webui/skins/default') {
                    app.chosen = body.skinId;
                    return ok({ success: true, skinId: app.chosen });
                }
                if (key === 'POST /webui/server/stop') {
                    app.serving = null;
                    app.origin = true;
                }
                if (key === 'POST /webui/server/start') app.serving = app.chosen;
                if (key === 'POST /webui/skins/update' && app.updates) {
                    app.skins = app.skins.map((skin) => ({ ...skin, version: app.updates[skin.id] ?? skin.version }));
                }
                if (key.startsWith('DELETE /webui/skins/')) {
                    const id = decodeURIComponent(path.split('/')[3]);
                    app.skins = app.skins.filter((skin) => skin.id !== id);
                }
                return ok({ message: 'ok' });
            }
            return refused(503, 'no route');
        },
    };
    return transport;
}

function tokenStorage(seed = null) {
    const local = createMemoryBackend();
    const storage = createStorageRouter({
        backends: { [LAYERS.local]: local, [LAYERS.session]: createMemoryBackend() },
    });
    if (seed !== null) local.set(`${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`, { token: seed, host: 'http://test' });
    return storage;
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

async function stores({ protect = true, seed = TOKEN, logger } = {}) {
    const transport = protectedApp({ protect });
    const plugins = createPluginsStore({ transport, logger, tokenStore: tokenStorage(seed) });
    const skins = createSkinsStore({ transport, logger, access: plugins });
    await plugins.load();
    await skins.load();
    return { transport, plugins, skins };
}

const isSkinChange = (call) => SKIN_CHANGES.some((route) => route.test(call.key));
const bearerOf = (call) => call.headers?.Authorization ?? null;

describe('the skin store sends the management token on skin changes only', () => {
    test('with a saved token, every skin change carries it and no read does', async () => {
        const { transport, skins } = await stores();
        assert.equal(skins.canManage, true);
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(await skins.updateAll(), true);
        assert.equal(await skins.switchTo('decal'), true);
        assert.equal(await skins.remove('other'), true);

        const changes = transport.calls.filter(isSkinChange);
        assert.deepEqual(changes.map((call) => call.key), [
            'PUT /webui/skins/default',
            'POST /webui/skins/update',
            'PUT /webui/skins/default',
            'DELETE /webui/skins/other',
        ]);
        for (const call of changes) assert.equal(bearerOf(call), `Bearer ${TOKEN}`, call.key);
        const reads = transport.calls.filter((call) => call.key.startsWith('GET '));
        assert.ok(reads.some((call) => call.key === 'GET /webui/skins'));
        assert.ok(reads.some((call) => call.key === 'GET /webui/skins/default'));
        for (const call of reads) assert.equal(bearerOf(call), null, call.key);
        assert.deepEqual(skins.skins().map((skin) => skin.id), ['decal', 'third']);
    });

    test('a token saved in the plugin store goes on the next skin change', async () => {
        const { transport, plugins, skins } = await stores({ seed: null });
        assert.equal(skins.canManage, false);
        assert.equal(await plugins.saveToken(TOKEN), true);
        assert.equal(skins.canManage, true);
        assert.equal(await skins.switchTo('other'), true);
        const sent = transport.calls.filter(isSkinChange);
        assert.equal(sent.length, 1);
        for (const call of sent) assert.equal(bearerOf(call), `Bearer ${TOKEN}`, call.key);
    });

    test('the token object refuses a read route and sends nothing', async () => {
        const transport = protectedApp();
        const token = createManageToken({ tokenStore: tokenStorage(TOKEN), host: 'http://test' });
        for (const id of ['getWebuiSkins', 'getWebuiSkinsDefault', 'getPlugins', 'getPluginsByIdSettings']) {
            await assert.rejects(token.call(transport, id), /carries no token/);
        }
        assert.deepEqual(transport.calls, []);
        for (const id of MANAGE_ROUTE_IDS) assert.doesNotMatch(id, /^get/, id);
    });
});

describe('an app without protected mode behaves as before', () => {
    test('with no token, the skin changes go out with no header', async () => {
        const { transport, skins } = await stores({ protect: false, seed: null });
        assert.equal(skins.canManage, true);
        assert.equal(skins.manage(), MANAGE.ALLOWED);
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(await skins.updateAll(), true);
        assert.equal(await skins.remove('third'), true);
        for (const call of transport.calls) assert.equal(bearerOf(call), null, call.key);
    });

    test('with a token, the skin changes still work', async () => {
        const { skins } = await stores({ protect: false });
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(await skins.updateAll(), true);
        assert.equal(skins.get().refusal, null);
    });

    test('a store with no app to ask keeps the flag it was given', async () => {
        const transport = protectedApp({ protect: false });
        const fixed = createSkinsStore({ transport });
        await fixed.load();
        assert.equal(fixed.canManage, false);
        assert.equal(fixed.manage(), null);
        assert.equal(await fixed.switchTo('other'), false);
        assert.ok(!transport.calls.some(isSkinChange));
    });
});

describe('a plugin list that does not load', () => {
    test('leaves the skins with the note they had before, and sends no skin change', async () => {
        const transport = protectedApp({ protect: false });
        const request = transport.request;
        transport.request = async (path, options) => (path === '/plugins'
            ? refused(500, 'Internal error') : request(path, options));
        const plugins = createPluginsStore({ transport, tokenStore: tokenStorage() });
        const skins = createSkinsStore({ transport, access: plugins });
        await plugins.load();
        await skins.load();
        assert.equal(plugins.get().manage, MANAGE.UNKNOWN);
        assert.equal(skins.manage(), null);
        assert.equal(skins.canManage, false);
        assert.equal(await skins.switchTo('other'), false);
        assert.equal(transport.calls.filter(isSkinChange).length, 0);
    });
});

describe('the guarded route list is the same in the skin, the mock and the app', () => {
    const asApp = (id) => {
        const route = routeById(id);
        return `${route.method} /api/v1${route.route}`;
    };
    const mock = new Set([...readFileSync(new URL('../tools/mock_rea.py', import.meta.url), 'utf8')
        .split('MANAGE_ROUTES = (')[1].split('\n)')[0]
        .matchAll(/\("([A-Z]+)", "([^"]+)"\)/g)].map(([, verb, path]) => `${verb} ${path}`));
    const auth = readReaFile('lib/src/services/webserver/extension_management_auth.dart').text;
    const guarded = new Set([...auth
        .split('const extensionManagementRoutes')[1].split('];')[0]
        .matchAll(/ExtensionManagementRoute\(\s*'([A-Z]+)',\s*'([^']+)',?\s*\)/g)]
        .map(([, verb, path]) => `${verb} ${path}`));

    test('each change the skin sends with the token is guarded in the mock and in the app', () => {
        assert.ok(mock.size >= MANAGE_ROUTE_IDS.length);
        assert.ok(guarded.size >= MANAGE_ROUTE_IDS.length);
        for (const id of MANAGE_ROUTE_IDS) {
            assert.ok(mock.has(asApp(id)), `${asApp(id)} is not guarded in the mock`);
            assert.ok(guarded.has(asApp(id)), `${asApp(id)} is not guarded in the app`);
        }
    });

    test('each route the mock guards is one the skin sends with the token, or a server start or stop that it never sends', () => {
        const sent = new Set(MANAGE_ROUTE_IDS.map(asApp));
        const never = new Set(['POST /api/v1/webui/server/start', 'POST /api/v1/webui/server/stop']);
        for (const route of never) {
            assert.ok(mock.has(route), `${route} is not guarded in the mock`);
            assert.ok(guarded.has(route), `${route} is not guarded in the app`);
            assert.ok(!sent.has(route), `${route} is sent with the token`);
        }
        for (const route of mock) {
            assert.ok(sent.has(route) || never.has(route), `${route} is guarded in the mock only`);
        }
    });
});

describe('a refused skin change keeps the reason the app gave', () => {
    test('no token: the probe refuses, and no skin change is sent', async () => {
        const { transport, skins } = await stores({ seed: null });
        assert.equal(skins.canManage, false);
        assert.equal(skins.manage(), MANAGE_REASON.NO_TOKEN);
        assert.equal(await skins.switchTo('other'), false);
        assert.equal(await skins.updateAll(), false);
        assert.equal(await skins.remove('other'), false);
        assert.ok(!transport.calls.some(isSkinChange));
    });

    const cases = [
        ['a revoked token', (app) => { app.token = 'rea_new_token_after_revoke_000000'; }, MANAGE_REASON.BAD_TOKEN, 401],
        ['a token without the scope', (app) => { app.unscoped = TOKEN; app.token = 'rea_other'; }, MANAGE_REASON.SCOPE, 403],
        ['a page address the app refuses', (app) => { app.origin = true; }, MANAGE.ORIGIN, 403],
    ];
    for (const [name, bend, reason, status] of cases) {
        for (const [action, run, field] of [
            ['switch', (skins) => skins.switchTo('other'), 'switchError'],
            ['update', (skins) => skins.updateAll(), 'updateError'],
            ['remove', (skins) => skins.remove('other'), 'removeError'],
        ]) {
            test(`${name}: a refused ${action} keeps the reason and locks both stores`, async () => {
                const { transport, plugins, skins } = await stores();
                assert.equal(skins.canManage, true);
                bend(transport.app);
                assert.equal(await run(skins), false);
                assert.equal(skins.get().refusal, reason);
                assert.equal(skins.get()[field].status, status);
                assert.equal(skins.manage(), reason);
                assert.equal(skins.canManage, false);
                assert.equal(plugins.canManage, false);
                assert.equal(await skins.switchTo('other'), false, 'a locked store sends no change');
            });
        }
    }

    test('a store with no app to ask takes the reason from the answer', async () => {
        const transport = protectedApp();
        const skins = createSkinsStore({ transport, canManage: true });
        await skins.load();
        assert.equal(await skins.switchTo('other'), false);
        assert.equal(skins.get().refusal, MANAGE_REASON.NO_TOKEN);
        assert.equal(skins.manage(), MANAGE_REASON.NO_TOKEN);
    });

    test('a failure that is not a refusal keeps no reason', async () => {
        const { transport, skins } = await stores({ protect: false });
        transport.request = async () => refused(500, 'Internal error');
        assert.equal(await skins.updateAll(), false);
        assert.equal(skins.get().refusal, null);
        assert.equal(skins.get().updateError.status, 500);
        assert.equal(skins.canManage, true);
    });

    test('a new skin change clears the notes of the last one', async () => {
        const { transport, skins } = await stores({ protect: false });
        const request = transport.request;
        transport.request = async (path, options) => (options?.method === 'PUT'
            ? refused(500, 'Internal error') : request(path, options));
        assert.equal(await skins.switchTo('other'), false);
        assert.equal(skins.get().switchError.status, 500);
        transport.app.protect = true;
        transport.app.token = 'rea_rotated_token_00000000000000';
        transport.request = request;
        assert.equal(await skins.remove('other'), false);
        assert.equal(skins.get().switchError, null);
        assert.equal(skins.get().updateError, null);
        assert.notEqual(skins.get().removeError, null);
    });

    test('a refused remove is kept apart from a refused switch', async () => {
        const { transport, skins } = await stores();
        transport.app.token = 'rea_rotated_token_00000000000000';
        assert.equal(await skins.remove('other'), false);
        assert.equal(skins.get().switchError, null);
        assert.notEqual(skins.get().removeError, null);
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

    test('no log line, store state, error or request path holds the token', async () => {
        const captured = captureLogs();
        const { transport, plugins, skins } = await stores({ seed: null, logger: captured.logger });
        const states = [];
        skins.subscribe((state) => states.push(JSON.stringify(state)));
        plugins.subscribe((state) => states.push(JSON.stringify(state)));

        await plugins.saveToken(WRONG);
        transport.app.token = WRONG;
        await skins.switchTo('other');
        transport.app.token = TOKEN;
        await skins.updateAll();
        await plugins.saveToken(UNSCOPED);
        transport.app.token = UNSCOPED;
        await skins.remove('other');
        transport.app.token = TOKEN;
        await plugins.saveToken(TOKEN);
        await skins.switchTo('other');
        transport.app.token = 'rea_rotated';
        await skins.updateAll();

        const secrets = [TOKEN, UNSCOPED, WRONG];
        const errors = ['switchError', 'updateError', 'removeError']
            .map((field) => skins.get()[field])
            .filter(Boolean);
        assert.ok(errors.length > 0, 'a refusal was kept');
        const text = [
            ...lines, ...captured.lines, ...states,
            JSON.stringify(skins.get()), JSON.stringify(plugins.get()),
            ...errors.map((error) => `${error.message} ${JSON.stringify(error.problem)}`),
        ].join('\n');
        for (const secret of secrets) {
            assert.ok(!text.includes(secret), 'a token reached a log line, an error or the store state');
        }
        assert.ok(captured.lines.some((line) => /skin change refused/.test(line)), 'the refusals were logged');
        const paths = transport.calls.map((call) => call.key).join('\n');
        for (const secret of secrets) assert.ok(!paths.includes(secret), 'a token reached a path');
    });
});

describe('a skin switch leaves the skin server running', () => {
    test('the switch sends only the new default, and the app still serves and trusts this page', async () => {
        const { transport, plugins, skins } = await stores();
        assert.equal(await skins.switchTo('other'), true);
        assert.deepEqual(transport.calls.filter(isSkinChange).map((call) => call.key), ['PUT /webui/skins/default']);
        assert.equal(transport.app.chosen, 'other');
        assert.equal(transport.app.serving, 'decal');
        assert.equal(transport.app.origin, false);
        assert.equal(skins.get().pending, 'other');
        assert.equal(skins.get().switchError, null);
        assert.equal(skins.get().refusal, null);
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        assert.equal(await skins.updateAll(), true, 'a later change is still accepted');
        assert.equal(await plugins.setEnabled('w.reaplugin', true), true);
    });

    test('no server stop or start goes out, in open or protected mode', async () => {
        for (const protect of [false, true]) {
            const { transport, skins } = await stores({ protect });
            assert.equal(await skins.switchTo('other'), true);
            assert.equal(await skins.switchTo('decal'), true);
            assert.ok(!transport.calls.some((call) => call.key.startsWith('POST /webui/server/')), String(protect));
        }
    });

    test('the token refuses a server stop or start and sends nothing', async () => {
        const transport = protectedApp();
        const token = createManageToken({ tokenStore: tokenStorage(TOKEN), host: 'http://test' });
        for (const id of ['postWebuiServerStop', 'postWebuiServerStart']) {
            await assert.rejects(token.call(transport, id), /carries no token/);
        }
        assert.deepEqual(transport.calls, []);
    });

    test('a refused switch keeps the old default and says nothing is pending', async () => {
        const { transport, plugins, skins } = await stores();
        transport.app.token = 'rea_rotated_token_00000000000000';
        assert.equal(await skins.switchTo('other'), false);
        assert.equal(skins.get().pending, null);
        assert.equal(transport.app.chosen, 'decal');
        assert.equal(plugins.get().manage, MANAGE.REFUSED);
        assert.equal(plugins.get().manageReason, MANAGE_REASON.BAD_TOKEN);
    });
});

describe('the token goes out only after the app asks for one', () => {
    const PROBES = (transport) => transport.calls.filter((call) => call.key === PROBE);

    test('an open app never receives the token: not on the launch or reconnect probe, nor on a change', async () => {
        const { transport, plugins, skins } = await stores({ protect: false });
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        assert.equal(plugins.get().token.saved, true);
        await plugins.recheckManage();
        assert.equal(await plugins.setEnabled('w.reaplugin', false), true);
        assert.equal(await plugins.writeSettings('w.reaplugin', { a: 1 }), true);
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(await skins.updateAll(), true);
        assert.equal(await skins.remove('third'), true);
        assert.equal(PROBES(transport).length, 2);
        for (const call of transport.calls) assert.equal(bearerOf(call), null, call.key);
    });

    test('a protected app gets a probe without the token first, then the probe and the changes with it', async () => {
        const { transport, plugins, skins } = await stores();
        const probes = PROBES(transport);
        assert.deepEqual(probes.map(bearerOf), [null, `Bearer ${TOKEN}`]);
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(await plugins.setEnabled('w.reaplugin', true), true);
        const changes = transport.calls.filter((call) => call.key !== PROBE && !call.key.startsWith('GET '));
        assert.ok(changes.length >= 2);
        for (const call of changes) assert.equal(bearerOf(call), `Bearer ${TOKEN}`, call.key);
    });

    test('a protected app with no token saved gets one probe and no change', async () => {
        const { transport, plugins } = await stores({ seed: null });
        assert.deepEqual(PROBES(transport).map(bearerOf), [null]);
        assert.equal(plugins.get().manageReason, MANAGE_REASON.NO_TOKEN);
    });

    test('an app that turns protection on later: the refused change asks again, then goes once more with the token', async () => {
        const { transport, plugins } = await stores({ protect: false });
        transport.app.protect = true;
        assert.equal(await plugins.setEnabled('w.reaplugin', true), true);
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        assert.equal(plugins.get().writeError, null);
        const enables = transport.calls.filter((call) => call.key === 'POST /plugins/w.reaplugin/enable');
        assert.deepEqual(enables.map(bearerOf), [null, `Bearer ${TOKEN}`]);
        assert.deepEqual(PROBES(transport).map(bearerOf), [null, null, `Bearer ${TOKEN}`]);
    });

    for (const [name, act, route] of [
        ['switch', (skins) => skins.switchTo('other'), /^PUT \/webui\/skins\/default$/],
        ['update', (skins) => skins.updateAll(), /^POST \/webui\/skins\/update$/],
        ['remove', (skins) => skins.remove('third'), /^DELETE \/webui\/skins\/third$/],
    ]) {
        test(`an app that turns protection on later: a skin ${name} goes once more with the token and ends with no refusal`, async () => {
            const { transport, plugins, skins } = await stores({ protect: false });
            transport.app.protect = true;
            assert.equal(await act(skins), true);
            assert.equal(skins.get().refusal, null);
            assert.equal(plugins.get().manage, MANAGE.ALLOWED);
            const sent = transport.calls.filter((call) => route.test(call.key));
            assert.deepEqual(sent.map(bearerOf), [null, `Bearer ${TOKEN}`]);
        });
    }
});

describe('a late refusal for a token that is no longer current', () => {
    const NEW = 'rea_new_aaaaaaaaaaaaaaaaaaaaaaaa';
    const OLD = 'rea_old_bbbbbbbbbbbbbbbbbbbbbbbb';

    function heldApp() {
        const app = { valid: OLD, held: [] };
        const transport = {
            app,
            url: (path) => `http://test${path}`,
            socketUrl: () => 'ws://test',
            async request(path, { method = 'GET', headers = null } = {}) {
                if (method === 'GET' && path === '/plugins') {
                    return ok([{ id: 'w.reaplugin', settings: { a: { type: 'string' } } }]);
                }
                const bearer = headers?.Authorization?.split(' ')[1] ?? null;
                const answer = bearer === null
                    ? refused(401, 'Missing or malformed bearer token')
                    : bearer === app.valid
                        ? (path.includes('probe') ? refused(404, 'Plugin not found') : ok({ a: 'x' }))
                        : refused(401, 'Invalid token');
                if (path.endsWith('/settings')) return new Promise((resolve) => app.held.push(() => resolve(answer)));
                return answer;
            },
        };
        return transport;
    }

    test('a 401 for the old token that lands after a new token was saved leaves the store allowed', async () => {
        const transport = heldApp();
        const plugins = createPluginsStore({ transport, tokenStore: tokenStorage(OLD) });
        await plugins.load();
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        transport.app.valid = NEW;
        const write = plugins.writeSettings('w.reaplugin', { a: 'y' });
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(transport.app.held.length, 1);
        assert.equal(await plugins.saveToken(NEW), true);
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        transport.app.held[0]();
        await new Promise((resolve) => setTimeout(resolve, 10));
        assert.equal(transport.app.held.length, 2, 'the change goes once more, with the new token');
        transport.app.held[1]();
        assert.equal(await write, true);
        assert.equal(plugins.get().manage, MANAGE.ALLOWED);
        assert.equal(plugins.get().manageReason, null);
        assert.equal(plugins.get().writeError, null);
        assert.equal(plugins.canManage, true);
    });

    test('a 401 for the token that is still current locks the store', async () => {
        const transport = heldApp();
        const plugins = createPluginsStore({ transport, tokenStore: tokenStorage(OLD) });
        await plugins.load();
        transport.app.valid = NEW;
        const write = plugins.writeSettings('w.reaplugin', { a: 'y' });
        await new Promise((resolve) => setTimeout(resolve, 10));
        transport.app.held[0]();
        assert.equal(await write, false);
        assert.equal(plugins.get().manage, MANAGE.REFUSED);
        assert.equal(plugins.get().manageReason, MANAGE_REASON.BAD_TOKEN);
    });
});

describe('the skin that this page is cannot be removed', () => {
    test('the store knows this skin by the id in skin-manifest.json', () => {
        const manifest = JSON.parse(readFileSync(new URL('../skin-manifest.json', import.meta.url), 'utf8'));
        assert.equal(SKIN_ID, manifest.id);
        assert.equal(createSkinsStore({ transport: protectedApp() }).selfId, manifest.id);
    });

    test('after a switch, the served skin is not the default, and the store still refuses to remove it', async () => {
        const { transport, skins } = await stores({ protect: false, seed: null });
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(skins.get().defaultId, 'other');
        assert.equal(skins.get().skins.find((skin) => skin.id === 'decal').bundled, false);
        const before = transport.calls.length;
        assert.equal(await skins.remove('decal'), false);
        assert.ok(!transport.calls.slice(before).some((call) => call.key.startsWith('DELETE ')));
        assert.ok(transport.app.skins.some((skin) => skin.id === 'decal'));
        assert.equal(await skins.remove('third'), true);
    });
});

describe('the pending note follows the default that the app reports', () => {
    test('a read that finds another default, saved by another client, clears the pending skin', async () => {
        const { transport, skins } = await stores();
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(skins.get().pending, 'other');
        transport.app.chosen = 'third';
        await skins.refresh();
        assert.equal(skins.get().defaultId, 'third');
        assert.equal(skins.get().pending, null);
    });

    test('a read that finds the same default keeps the pending skin', async () => {
        const { skins } = await stores();
        assert.equal(await skins.switchTo('other'), true);
        await skins.refresh();
        assert.equal(skins.get().pending, 'other');
    });

    test('a read that started before the switch and ends after it changes nothing', async () => {
        const { transport, skins } = await stores();
        let release;
        transport.app.holdDefault = new Promise((resolve) => { release = resolve; });
        const early = skins.refresh();
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(skins.get().defaultId, 'other');
        assert.equal(skins.get().pending, 'other');
        release();
        await early;
        assert.equal(skins.get().defaultId, 'other');
        assert.equal(skins.get().pending, 'other');
    });

    test('an update that a newer read overtakes reports the versions of the newest read', async () => {
        const { transport, skins } = await stores();
        const reads = () => transport.calls.filter((call) => call.key === 'GET /webui/skins').length;
        const settle = () => new Promise((resolve) => { setImmediate(resolve); });
        const held = [];
        const hold = () => new Promise((resolve) => { held.push(resolve); });
        transport.app.updates = { other: '2.0.0' };
        transport.app.holdList = [hold(), hold()];
        const before = reads();
        const updating = skins.updateAll();
        while (reads() < before + 1) await settle();
        const removing = skins.remove('third');
        while (reads() < before + 2) await settle();
        held[0]();
        await settle();
        await settle();
        assert.equal(skins.get().updateRan, false, 'the update waits for the newest read');
        held[1]();
        assert.equal(await updating, true);
        assert.equal(await removing, true);
        assert.deepEqual(skins.get().updated, [{ id: 'other', from: '1.0.0', to: '2.0.0' }]);
        assert.equal(skins.get().updateRan, true);
        assert.deepEqual(skins.skins().map((skin) => [skin.id, skin.version]), [['decal', '0.1.0'], ['other', '2.0.0']]);
    });

    test('a switch back to the skin that this page is leaves nothing pending', async () => {
        const { skins } = await stores();
        assert.equal(await skins.switchTo('other'), true);
        assert.equal(await skins.switchTo(SKIN_ID), true);
        assert.equal(skins.get().defaultId, SKIN_ID);
        assert.equal(skins.get().pending, null);
    });
});
