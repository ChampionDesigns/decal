import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { createPluginsStore, MANAGE, MANAGE_PROBE_PLUGIN_ID, MANAGE_REASON } from '../src/stores/plugins-store.js';
import { createSkinsStore } from '../src/stores/skins-store.js';
import { MANAGE_TOKEN_KEY } from '../src/stores/manage-access.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS, STORAGE_PREFIX } from '../src/lib/storage-routes.js';
import { reaSuccess, reaFailure } from '../src/data/rea-errors.js';

const TOKEN = 'rea_3c5e7a9b1d3f5a7c9e1b3d5f7a9c1e3b';
const PHYSICAL = `${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`;
const PROBE = `POST /plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;

const ok = (data) => reaSuccess({ status: 200, data, method: 'GET', url: 'test' });
const refused = (status, error) => reaFailure('http', {
    status, message: `test ${status}`, problem: { error }, method: 'POST', url: 'test',
});

function app({ origin = 'http://first.test:8080', protect = true } = {}) {
    const state = { protect, held: null, hold: false };
    const calls = [];
    const transport = {
        state,
        calls,
        url: (path) => `${origin}/api/v1${path}`,
        socketUrl: () => 'ws://test',
        async request(path, { method = 'GET', headers = null } = {}) {
            const key = `${method} ${path}`;
            calls.push({ key, auth: headers?.Authorization ?? null });
            if (key === 'GET /plugins') return ok([{ id: 'w.reaplugin', settings: {} }]);
            if (key === 'GET /webui/skins') return ok([{ id: 'decal' }, { id: 'other' }]);
            if (key === 'GET /webui/skins/default') return ok({ id: 'decal' });
            const answer = () => {
                if (state.protect && headers?.Authorization !== `Bearer ${TOKEN}`) {
                    return refused(401, 'Missing or malformed bearer token');
                }
                return key === PROBE ? refused(404, 'Plugin not found') : ok({ message: 'ok' });
            };
            if (state.hold && key !== PROBE) {
                const now = answer();
                return new Promise((resolve) => { state.held = () => resolve(now); });
            }
            return answer();
        },
    };
    return transport;
}

function sharedStorage(seed = null) {
    const local = createMemoryBackend();
    if (seed !== null) local.set(PHYSICAL, { token: seed, host: 'http://first.test:8080' });
    const page = () => createStorageRouter({
        backends: { [LAYERS.local]: local, [LAYERS.session]: createMemoryBackend() },
    });
    return { local, page };
}

const changes = (transport) => transport.calls.filter((call) => call.key !== PROBE && !call.key.startsWith('GET '));
const tick = () => new Promise((resolve) => { setTimeout(resolve, 5); });

describe('the plugin management token goes only to the app it was saved for', () => {
    test('a token saved for one app address is not sent to another', async () => {
        const { local, page } = sharedStorage();
        const first = app({ origin: 'http://first.test:8080' });
        const saving = createPluginsStore({ transport: first, tokenStore: page() });
        await saving.load();
        assert.equal(await saving.saveToken(TOKEN), true);
        assert.deepEqual(await local.get(PHYSICAL), { token: TOKEN, host: 'http://first.test:8080' });

        const second = app({ origin: 'http://second.test:8080' });
        const moved = createPluginsStore({ transport: second, tokenStore: page() });
        await moved.load();
        assert.equal(moved.get().token.saved, false);
        assert.equal(moved.get().manage, MANAGE.REFUSED);
        assert.equal(moved.get().manageReason, MANAGE_REASON.NO_TOKEN);
        assert.equal(await moved.setEnabled('w.reaplugin', true), false);
        for (const call of second.calls) assert.equal(call.auth, null, call.key);
        assert.deepEqual(await local.get(PHYSICAL), { token: TOKEN, host: 'http://first.test:8080' },
            'the token stays saved for the app it belongs to');
    });

    test('a token saved before it carried an address is removed and never sent', async () => {
        const { local, page } = sharedStorage();
        local.set(PHYSICAL, TOKEN);
        const transport = app();
        const store = createPluginsStore({ transport, tokenStore: page() });
        await store.load();
        assert.equal(store.get().token.saved, false);
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.get().manageReason, MANAGE_REASON.NO_TOKEN);
        assert.equal(await store.setEnabled('w.reaplugin', true), false);
        for (const call of transport.calls) assert.equal(call.auth, null, call.key);
        assert.equal(await local.get(PHYSICAL), undefined, 'the addressless token is removed');
        assert.equal(await store.saveToken(TOKEN), true);
        assert.deepEqual(await local.get(PHYSICAL), { token: TOKEN, host: 'http://first.test:8080' });
        assert.equal(store.get().manage, MANAGE.ALLOWED);
    });
});

describe('Remove token in another page', () => {
    test('the next change from this page goes without the token, and this page shows it is gone', async () => {
        const { page } = sharedStorage(TOKEN);
        const transport = app();
        const here = createPluginsStore({ transport, tokenStore: page() });
        const there = createPluginsStore({ transport, tokenStore: page() });
        await here.load();
        await there.load();
        assert.equal(here.get().manage, MANAGE.ALLOWED);
        assert.equal(await there.removeToken(), true);

        const before = transport.calls.length;
        assert.equal(await here.setEnabled('w.reaplugin', true), false);
        const sent = transport.calls.slice(before);
        assert.ok(!sent.some((call) => call.auth !== null), 'no request carries the removed token');
        assert.ok(!sent.some((call) => call.key === 'POST /plugins/w.reaplugin/enable'),
            'the app asked for a token and none is held, so the change is not sent');
        assert.equal(here.get().token.saved, false);
        assert.equal(here.get().manage, MANAGE.REFUSED);
        assert.equal(here.get().manageReason, MANAGE_REASON.NO_TOKEN);
    });

    test('the storage event reads the token again and asks the app again', async () => {
        const { page } = sharedStorage(TOKEN);
        const transport = app();
        const here = createPluginsStore({ transport, tokenStore: page() });
        const there = createPluginsStore({ transport, tokenStore: page() });
        await here.load();
        await there.load();
        assert.equal(await there.removeToken(), true);
        assert.equal(await here.reloadToken(), true);
        assert.equal(here.get().token.saved, false);
        assert.equal(here.get().manage, MANAGE.REFUSED);
        assert.equal(await here.reloadToken(), false, 'nothing changed the second time');
    });
});

describe('an app that stops asking for the token', () => {
    test('after protection is turned off, a new check clears the need, and changes go without the token', async () => {
        const { page } = sharedStorage(TOKEN);
        const transport = app();
        const store = createPluginsStore({ transport, tokenStore: page() });
        await store.load();
        assert.equal(await store.setEnabled('w.reaplugin', true), true);
        assert.equal(changes(transport).at(-1).auth, `Bearer ${TOKEN}`);

        transport.state.protect = false;
        const before = transport.calls.length;
        await store.recheckManage();
        const probes = transport.calls.slice(before).filter((call) => call.key === PROBE);
        assert.deepEqual(probes.map((call) => call.auth), [null], 'the check asks without the token first');
        assert.equal(await store.setEnabled('w.reaplugin', false), true);
        assert.equal(changes(transport).at(-1).auth, null);
    });

    test('a refusal from a short protected time that lands after a check said allowed sends the change once more', async () => {
        const { page } = sharedStorage();
        const transport = app({ protect: false });
        const store = createPluginsStore({ transport, tokenStore: page() });
        await store.load();
        transport.state.protect = true;
        transport.state.hold = true;
        const write = store.setEnabled('w.reaplugin', true);
        await tick();
        transport.state.protect = false;
        transport.state.hold = false;
        await store.recheckManage();
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        transport.state.held();
        assert.equal(await write, true);
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        assert.equal(store.get().manageReason, null);
        assert.equal(store.get().writeError, null);
        const enables = changes(transport).map((call) => call.auth);
        assert.deepEqual(enables, [null, null]);
    });

    test('a late refusal with no token saved does not lock a store that a later check allowed', async () => {
        const { page } = sharedStorage();
        const transport = app({ protect: false });
        const store = createPluginsStore({ transport, tokenStore: page() });
        await store.load();
        await store.removeToken();
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        transport.state.protect = true;
        transport.state.hold = true;
        const write = store.writeSettings('w.reaplugin', { a: 1 });
        await tick();
        transport.state.protect = false;
        transport.state.hold = false;
        await store.recheckManage();
        transport.state.held();
        assert.equal(await write, true);
        assert.equal(store.get().manage, MANAGE.ALLOWED);
        assert.equal(store.get().writeError, null);
    });
});

describe('a skin change when the app asks for a token and none is held', () => {
    test('fails here, with the no-token reason, and sends no request', async () => {
        const { page } = sharedStorage(TOKEN);
        const transport = app();
        const here = createPluginsStore({ transport, tokenStore: page() });
        const there = createPluginsStore({ transport, tokenStore: page() });
        const skins = createSkinsStore({ transport, access: here });
        await here.load();
        await there.load();
        await skins.load();
        assert.equal(skins.canManage, true);
        assert.equal(await there.removeToken(), true);

        const before = transport.calls.length;
        assert.equal(await skins.switchTo('other'), false);
        const sent = transport.calls.slice(before);
        assert.ok(!sent.some((call) => call.key === 'PUT /webui/skins/default'), 'no PUT goes out without the token');
        assert.equal(skins.get().refusal, MANAGE_REASON.NO_TOKEN);
        assert.equal(skins.manage(), MANAGE_REASON.NO_TOKEN);
    });
});
