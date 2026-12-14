import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { closeApp, hostOffers } from '../src/lib/host-exit.js';
import { createSkinsStore, HOST_SWITCH_WAIT_MS } from '../src/stores/skins-store.js';
import { reaSuccess } from '../src/data/rea-errors.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { SETTINGS_ROWS, SOURCE } from '../src/lib/settings-leaves.js';

const ok = (data) => reaSuccess({ status: 200, data, method: 'GET', url: 'test' });

function app() {
    const calls = [];
    let chosen = 'decal';
    return {
        calls,
        writes: () => calls.filter((key) => !key.startsWith('GET ')),
        socketUrl: () => 'ws://test',
        url: (path) => `http://test${path}`,
        async request(path, { method = 'GET', body = null } = {}) {
            const key = `${method} ${path}`;
            calls.push(key);
            if (key === 'PUT /webui/skins/default') chosen = body?.skinId ?? chosen;
            if (key === 'GET /webui/skins') {
                return ok([
                    { id: 'decal', name: 'Decal', version: '0.1.0' },
                    { id: 'other', name: 'Other', version: '1.0.0' },
                ]);
            }
            if (key === 'GET /webui/skins/default') return ok({ id: chosen });
            return ok({ success: true });
        },
    };
}

function hostWindow(answer, { hosted = true } = {}) {
    const asked = [];
    const win = { asked };
    if (hosted) win.__DECENT_HOST__ = true;
    if (answer !== 'absent') {
        win.decentApp = {
            switchSkin(id) {
                asked.push(id);
                if (answer === 'throws') throw new Error('bridge gone');
                return answer;
            },
        };
    }
    return win;
}

function fakeTimers() {
    const pending = new Map();
    let next = 1;
    return {
        pending,
        setTimer: (fn, ms) => { const id = next++; pending.set(id, { fn, ms }); return id; },
        clearTimer: (id) => { pending.delete(id); },
        fire() {
            const all = [...pending.values()];
            pending.clear();
            for (const { fn } of all) fn();
        },
    };
}

async function storeWith(win, { canManage = true, timers = fakeTimers() } = {}) {
    const transport = app();
    const store = createSkinsStore({
        transport,
        canManage,
        host: () => win,
        setTimer: timers.setTimer,
        clearTimer: timers.clearTimer,
    });
    await store.load();
    transport.calls.length = 0;
    return { store, transport, timers };
}

describe('the host bridge, read from the window', () => {
    test('a hook counts only inside the app, and only as a function', () => {
        assert.equal(hostOffers({ __DECENT_HOST__: true, decentApp: { exitApp() {} } }, 'exitApp'), true);
        assert.equal(hostOffers({ decentApp: { exitApp() {} } }, 'exitApp'), false,
            'a browser tab that Decaid serves has the script but no host');
        assert.equal(hostOffers({ __DECENT_HOST__: true, decentApp: { exitApp: true } }, 'exitApp'), false);
        assert.equal(hostOffers({ __DECENT_HOST__: true }, 'exitApp'), false);
        assert.equal(hostOffers(null, 'exitApp'), false);
    });

    test('closing the app reports true only when the host says true', () => {
        const asked = [];
        const win = (answer) => ({
            __DECENT_HOST__: true,
            decentApp: { exitApp: () => { asked.push(answer); if (answer === 'throws') throw new Error('x'); return answer; } },
        });
        assert.equal(closeApp(win(true)), true);
        assert.equal(closeApp(win(false)), false);
        assert.equal(closeApp(win('yes')), false, 'only a literal true is an exit in flight');
        assert.equal(closeApp(win('throws')), false);
        assert.deepEqual(asked, [true, false, 'yes', 'throws']);
        assert.equal(closeApp({ decentApp: { exitApp: () => true } }), false, 'no host, no call');
        assert.equal(closeApp(null), false);
    });
});

describe('a skin switch asks the host first', () => {
    test('true: the host switches, and the page sends nothing and promises no restart', async () => {
        const win = hostWindow(true);
        const { store, transport } = await storeWith(win);
        assert.equal(await store.switchTo('other'), true);
        assert.deepEqual(win.asked, ['other']);
        assert.deepEqual(transport.calls, [], 'no PUT and no re-read');
        const state = store.get();
        assert.equal(state.pending, null, 'no note that the skin opens after a restart');
        assert.equal(state.switching, 'other');
        assert.equal(state.switchError, null);
    });

    test('true works without a management token', async () => {
        const win = hostWindow(true);
        const { store, transport } = await storeWith(win, { canManage: false });
        assert.equal(store.hostSwitch, true);
        assert.equal(await store.switchTo('other'), true);
        assert.deepEqual(win.asked, ['other']);
        assert.deepEqual(transport.calls, []);
    });

    for (const answer of [false, 'throws', 'absent', 'yes', undefined]) {
        test(`${String(answer)}: the saved default path runs as before`, async () => {
            const win = hostWindow(answer);
            const { store, transport } = await storeWith(win);
            assert.equal(await store.switchTo('other'), true);
            assert.deepEqual(transport.writes(), ['PUT /webui/skins/default']);
            assert.equal(store.get().pending, 'other');
            assert.equal(store.get().switching, null);
        });
    }

    test('false and no token: nothing is sent and nothing is claimed', async () => {
        const win = hostWindow(false);
        const { store, transport } = await storeWith(win, { canManage: false });
        assert.equal(await store.switchTo('other'), false);
        assert.deepEqual(win.asked, ['other']);
        assert.deepEqual(transport.calls, []);
        assert.equal(store.get().switching, null);
        assert.equal(store.hostSwitch, false, 'the page goes back to the token path and its notes');
        assert.equal(store.get().hostDeclined, true);
        await store.switchTo('other');
        assert.deepEqual(win.asked, ['other'], 'a host that refused is not asked again');
    });

    test('a throw is not a refusal: this tap uses the saved default path, and the next tap asks the app again', async () => {
        const win = hostWindow('throws');
        const { store, transport } = await storeWith(win, { canManage: false });
        assert.equal(await store.switchTo('other'), false);
        assert.deepEqual(transport.calls, []);
        assert.equal(store.get().hostDeclined, false);
        assert.equal(store.hostSwitch, true);
        await store.switchTo('other');
        assert.deepEqual(win.asked, ['other', 'other']);
    });

    test('after the app kept this page, the next tap uses the saved default when a token is held', async () => {
        const win = hostWindow(true);
        const { store, transport, timers } = await storeWith(win);
        await store.switchTo('other');
        timers.fire();
        assert.equal(store.get().hostStalled, 'other');
        assert.equal(store.hostSwitch, false, 'the page shows the saved default path before the tap');
        assert.equal(await store.switchTo('other'), true);
        assert.deepEqual(win.asked, ['other'], 'the app is not asked again');
        assert.deepEqual(transport.writes(), ['PUT /webui/skins/default']);
        assert.equal(store.get().pending, 'other');
        assert.equal(store.get().hostDeclined, true);
        await store.switchTo('decal');
        assert.deepEqual(win.asked, ['other']);
    });

    test('a page whose Connection names another app does not ask the app that shows it', async () => {
        const win = hostWindow(true);
        win.location = { hostname: '127.0.0.1' };
        const transport = app();
        transport.url = (path) => `http://other.test:8080/api/v1${path}`;
        const store = createSkinsStore({ transport, canManage: true, host: () => win });
        await store.load();
        assert.equal(store.hostSwitch, false);
        assert.equal(await store.switchTo('other'), true);
        assert.deepEqual(win.asked, []);
        assert.ok(transport.writes().includes('PUT /webui/skins/default'));
    });

    test('the same app under another loopback name is still asked', async () => {
        const win = hostWindow(true);
        win.location = { hostname: 'localhost' };
        const transport = app();
        transport.url = (path) => `http://127.0.0.1:8080/api/v1${path}`;
        const store = createSkinsStore({ transport, canManage: false, host: () => win });
        await store.load();
        assert.equal(store.hostSwitch, true);
        assert.equal(await store.switchTo('other'), true);
        assert.deepEqual(win.asked, ['other']);
    });

    test('the stalled note stays through an update of the skins', async () => {
        const win = hostWindow(true);
        const { store, timers } = await storeWith(win);
        await store.switchTo('other');
        timers.fire();
        await store.updateAll();
        assert.equal(store.get().hostStalled, 'other');
    });

    test('a hook outside the app is not offered as a switch', async () => {
        const win = hostWindow(true, { hosted: false });
        const { store } = await storeWith(win, { canManage: false });
        assert.equal(store.hostSwitch, false);
    });

    test('an empty id never reaches the host', async () => {
        const win = hostWindow(true);
        const { store, transport } = await storeWith(win);
        assert.equal(await store.switchTo(''), false);
        assert.deepEqual(win.asked, []);
        assert.deepEqual(transport.calls, []);
    });

    test('a host that said true and then kept this page frees the tiles and says so', async () => {
        const win = hostWindow(true);
        const { store, timers } = await storeWith(win);
        await store.switchTo('other');
        assert.equal(timers.pending.size, 1);
        assert.equal([...timers.pending.values()][0].ms, HOST_SWITCH_WAIT_MS);
        timers.fire();
        assert.equal(store.get().switching, null);
        assert.equal(store.get().hostStalled, 'other');
        assert.equal(store.get().pending, null);
    });

    test('without a token, a second switch asks the app again, and clears the note and the first wait', async () => {
        const win = hostWindow(true);
        const { store, timers } = await storeWith(win, { canManage: false });
        await store.switchTo('other');
        timers.fire();
        await store.switchTo('other');
        assert.equal(store.get().hostStalled, null);
        assert.equal(timers.pending.size, 1);
        store.stop();
        assert.equal(timers.pending.size, 0, 'stop drops the wait');
    });
});

describe('the close row is on screen only where the app can close', () => {
    function leafRows(win) {
        const storage = createStorageRouter({
            backends: { [LAYERS.local]: createMemoryBackend(), [LAYERS.session]: createMemoryBackend() },
        });
        const settings = createSettingsStore({ storage, capabilities: { capability: () => 'present' } });
        const model = createSettingsLeafModel({ settings, host: () => win });
        return model.rows('display-skin').map((view) => view.id);
    }

    test('the row is an action that asks the screen and stores nothing', () => {
        const row = SETTINGS_ROWS.find((entry) => entry.action === 'close-app');
        assert.ok(row);
        assert.equal(row.source, SOURCE.ACTION);
        assert.equal(row.leaf, 'display-skin');
        assert.equal(row.host, 'exitApp');
        assert.equal(row.key, undefined);
    });

    test('inside the app with the hook: shown, beside Leave', () => {
        const rows = leafRows({ __DECENT_HOST__: true, decentApp: { exitApp: () => true, exitToDashboard() {} } });
        assert.ok(rows.includes('display-skin-close-app'), rows.join());
        assert.ok(rows.includes('display-skin-leave'));
    });

    test('a browser, an app without the hook, or no window: hidden', () => {
        for (const win of [
            { decentApp: { exitApp: () => true } },
            { __DECENT_HOST__: true, decentApp: { exitToDashboard() {} } },
            null,
        ]) {
            assert.equal(leafRows(win).includes('display-skin-close-app'), false, JSON.stringify(win));
        }
    });
});
