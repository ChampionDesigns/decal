import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
    createPluginsStore,
    MANAGE,
    MANAGE_PROBE_PLUGIN_ID,
    settingFields,
} from '../src/stores/plugins-store.js';
import { reaSuccess, reaFailure } from '../src/data/rea-errors.js';

const ok = (data, status = 200) => reaSuccess({ status, data, method: 'GET', url: 'test' });
const bad = (status, problem = null) => reaFailure('http', {
    status, message: `test ${status}`, problem, method: 'POST', url: 'test',
});
const down = () => reaFailure('network', { message: 'test network', method: 'POST', url: 'test' });

const WEATHER_ID = 'weather.reaplugin';
const WEATHER = Object.freeze({
    id: WEATHER_ID,
    name: 'Weather',
    version: '1.1.0',
    autoLoad: true,
    settings: {
        Location: { type: 'string', label: 'Location', description: 'Town or suburb for the forecast.' },
        RefreshMinutes: {
            type: 'number',
            label: 'Refresh every (minutes)',
            description: 'How often the forecast is read again.',
            default: 30,
        },
        Units: { type: 'string', label: 'Units', description: 'metric or imperial.', default: 'metric' },
    },
});

const PROBE_PATH = `/plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;

function server({ probe = () => bad(404, { error: 'Plugin not found' }), write = null } = {}) {
    const calls = [];
    const settings = { [WEATHER_ID]: { Location: 'Hobart' } };
    const plugins = [{ ...WEATHER }];
    const transport = {
        calls,
        socketUrl: () => 'ws://test',
        url: (path) => `http://test${path}`,
        async request(path, { method = 'GET', body } = {}) {
            calls.push({ path, method, body });
            if (method === 'GET' && path === '/plugins') return ok(plugins.map((p) => ({ ...p })));
            if (method === 'GET' && path === `/plugins/${WEATHER_ID}/settings`) return ok({ ...settings[WEATHER_ID] });
            if (method === 'POST' && path === PROBE_PATH) return probe();
            if (write) {
                const answer = write({ path, method, body });
                if (answer) return answer;
            }
            if (method === 'POST' && path === `/plugins/${WEATHER_ID}/settings`) {
                settings[WEATHER_ID] = { ...settings[WEATHER_ID], ...body };
                return ok({ ...settings[WEATHER_ID] });
            }
            if (method === 'POST' && /^\/plugins\/[^/]+\/(enable|disable)$/.test(path)) {
                plugins[0].autoLoad = path.endsWith('/enable');
                return ok({ message: 'ok' });
            }
            return bad(503);
        },
    };
    return transport;
}

const probes = (transport) => transport.calls.filter((call) => call.path === PROBE_PATH);
const changes = (transport) => transport.calls.filter((call) => call.method !== 'GET' && call.path !== PROBE_PATH);

describe('the plugin store asks the app once if it may change plugins', () => {
    test('the probe names a plugin id that the app refuses, so no installed plugin can match it', () => {
        assert.match(MANAGE_PROBE_PLUGIN_ID, /[<>:"|?*]/);
        assert.doesNotMatch(MANAGE_PROBE_PLUGIN_ID, /[/\\]/);
        assert.equal(PROBE_PATH.split('/').length, 4);
    });

    test('before the probe answers, the store cannot manage plugins', () => {
        const store = createPluginsStore({ transport: server() });
        assert.equal(store.canManage, false);
        assert.equal(store.get().manage, MANAGE.UNKNOWN);
    });

    test('after the list loads, one probe goes out with an empty body, and a 404 allows changes', async () => {
        const transport = server();
        const store = createPluginsStore({ transport });
        await store.load();
        assert.deepEqual(probes(transport).map((call) => [call.method, call.body]), [['POST', {}]]);
        assert.deepEqual(changes(transport), []);
        assert.equal(store.canManage, true);
        assert.equal(store.get().manage, MANAGE.ALLOWED);
    });

    test('any other answer below 500 that is not 401 or 403 allows changes', async () => {
        for (const status of [200, 400, 405, 409]) {
            const store = createPluginsStore({ transport: server({ probe: () => (status === 200 ? ok({}) : bad(status)) }) });
            await store.load();
            assert.equal(store.canManage, true, `a probe answer of ${status}`);
        }
    });

    test('a 401 or a 403 keeps the store read only, with the reason', async () => {
        for (const status of [401, 403]) {
            const store = createPluginsStore({
                transport: server({ probe: () => bad(status, { error: 'Missing or malformed bearer token' }) }),
            });
            await store.load();
            assert.equal(store.canManage, false, `a probe answer of ${status}`);
            assert.equal(store.get().manage, MANAGE.REFUSED);
        }
    });

    test('a 403 for the page address is told apart from a missing authorization', async () => {
        const store = createPluginsStore({
            transport: server({ probe: () => bad(403, { error: 'Extension management is not allowed from this browser origin' }) }),
        });
        await store.load();
        assert.equal(store.canManage, false);
        assert.equal(store.get().manage, MANAGE.ORIGIN);
    });

    test('a 5xx or a network error keeps the store read only, because nothing is known', async () => {
        for (const probe of [() => bad(500), () => bad(503), down]) {
            const store = createPluginsStore({ transport: server({ probe }) });
            await store.load();
            assert.equal(store.canManage, false);
            assert.equal(store.get().manage, MANAGE.UNREACHABLE);
        }
    });

    test('a list that does not load sends no probe', async () => {
        const transport = server();
        transport.request = async (path, options = {}) => {
            transport.calls.push({ path, method: options.method ?? 'GET' });
            return bad(503);
        };
        const store = createPluginsStore({ transport });
        await store.load();
        assert.deepEqual(probes(transport), []);
        assert.equal(store.canManage, false);
    });

    test('reading the list again does not probe again, also after a failed probe', async () => {
        for (const probe of [() => bad(404), () => bad(503)]) {
            const transport = server({ probe });
            const store = createPluginsStore({ transport });
            await store.load();
            await store.refresh();
            await store.refresh();
            await store.load();
            assert.equal(probes(transport).length, 1);
        }
    });

    test('a recheck sends one more probe and follows its answer', async () => {
        let answer = () => bad(401);
        const transport = server({ probe: () => answer() });
        const store = createPluginsStore({ transport });
        await store.load();
        assert.equal(store.canManage, false);
        answer = () => bad(404);
        await Promise.all([store.recheckManage(), store.recheckManage()]);
        assert.equal(probes(transport).length, 2);
        assert.equal(store.canManage, true);
    });

    test('a recheck before the list was read loads the list, then probes once', async () => {
        const transport = server();
        const store = createPluginsStore({ transport });
        await store.recheckManage();
        assert.equal(store.get().status, 'ready');
        assert.equal(probes(transport).length, 1);
        assert.equal(store.canManage, true);
    });
});

describe('a write that the app refuses for authorization makes the store read only', () => {
    test('enable answered 401: false, the reason, and no further write', async () => {
        const transport = server({ write: ({ path }) => (path.endsWith('/enable') ? bad(401) : null) });
        const store = createPluginsStore({ transport });
        await store.load();
        assert.equal(store.canManage, true);
        assert.equal(await store.setEnabled(WEATHER_ID, true), false);
        assert.equal(store.canManage, false);
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.notEqual(store.get().writeError, null);
        assert.equal(await store.setEnabled(WEATHER_ID, false), false);
        assert.equal(changes(transport).length, 1);
    });

    test('settings answered 403: false, the reason, and staging stops', async () => {
        const transport = server({ write: ({ path }) => (path.endsWith('/settings') ? bad(403) : null) });
        const store = createPluginsStore({ transport });
        await store.load();
        assert.equal(await store.writeSettings(WEATHER_ID, { Location: 'Perth' }), false);
        assert.equal(store.canManage, false);
        assert.equal(store.get().manage, MANAGE.REFUSED);
        assert.equal(store.stageSetting(WEATHER_ID, 'Units', 'imperial'), false);
    });

    test('a write refused with 400 or 500 does not change what the store may do', async () => {
        for (const status of [400, 500]) {
            const transport = server({ write: () => bad(status) });
            const store = createPluginsStore({ transport });
            await store.load();
            assert.equal(await store.writeSettings(WEATHER_ID, { Location: 'Perth' }), false);
            assert.equal(store.canManage, true, `a write answer of ${status}`);
        }
    });

    test('a recheck that answers after a refused write does not allow changes again', async () => {
        let release = null;
        const transport = server({
            probe: () => (release ? new Promise((resolve) => { release = () => resolve(bad(404)); }) : bad(404)),
            write: ({ path }) => (path.endsWith('/settings') ? bad(401) : null),
        });
        const store = createPluginsStore({ transport });
        await store.load();
        assert.equal(store.canManage, true);
        release = () => {};
        const rechecking = store.recheckManage();
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(store.canManage, true, 'the old answer holds while the recheck waits');
        assert.equal(await store.writeSettings(WEATHER_ID, { Location: 'Perth' }), false);
        release();
        await rechecking;
        assert.equal(store.canManage, false);
        assert.equal(store.get().manage, MANAGE.REFUSED);
    });
    test('a recheck after a refused write does not wait on the probe that the refusal made stale', async () => {
        const held = [];
        let hold = false;
        const transport = server({
            probe: () => (hold ? new Promise((resolve) => { held.push(() => resolve(bad(404))); }) : bad(404)),
            write: ({ path }) => (path.endsWith('/settings') ? bad(401) : null),
        });
        const store = createPluginsStore({ transport });
        await store.load();
        hold = true;
        const first = store.recheckManage();
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(await store.writeSettings(WEATHER_ID, { Location: 'Perth' }), false);
        hold = false;
        await store.recheckManage();
        assert.equal(probes(transport).length, 3);
        assert.equal(store.canManage, true, 'the recheck after the refusal follows its own answer');
        held.forEach((release) => release());
        await first;
        assert.equal(store.canManage, true, 'the stale probe changes nothing');
        assert.equal(probes(transport).length, 3);
    });
});

describe('with changes allowed, the store sends each plugin write', () => {
    test('the enable switch posts disable, then enable, and the list is read again', async () => {
        const transport = server();
        const store = createPluginsStore({ transport });
        await store.load();
        assert.equal(await store.setEnabled(WEATHER_ID, false), true);
        assert.equal(store.plugin(WEATHER_ID).autoLoad, false);
        assert.equal(await store.setEnabled(WEATHER_ID, true), true);
        assert.equal(store.plugin(WEATHER_ID).autoLoad, true);
        assert.deepEqual(changes(transport).map((call) => call.path),
            [`/plugins/${WEATHER_ID}/disable`, `/plugins/${WEATHER_ID}/enable`]);
    });

    test('a staged setting is saved with one settings post', async () => {
        const transport = server();
        const store = createPluginsStore({ transport });
        await store.load();
        assert.equal(store.stageSetting(WEATHER_ID, 'RefreshMinutes', 15), true);
        assert.equal(await store.commitDraft(WEATHER_ID), true);
        assert.deepEqual(changes(transport).map((call) => [call.path, call.body]),
            [[`/plugins/${WEATHER_ID}/settings`, { RefreshMinutes: 15 }]]);
        assert.equal(store.settingsFor(WEATHER_ID).RefreshMinutes, 15);
        assert.equal(store.draftFor(WEATHER_ID), null);
    });

    test('no write carries an Authorization header', async () => {
        const seen = [];
        const transport = server();
        const inner = transport.request;
        transport.request = (path, options = {}) => {
            seen.push(options.headers ?? null);
            return inner(path, options);
        };
        const store = createPluginsStore({ transport });
        await store.load();
        await store.setEnabled(WEATHER_ID, false);
        await store.writeSettings(WEATHER_ID, { Location: 'Perth' });
        for (const headers of seen) {
            const names = Object.keys(headers ?? {}).map((name) => name.toLowerCase());
            assert.ok(!names.includes('authorization'));
        }
    });
});

describe('plugin setting fields carry the manifest label', () => {
    test('the weather manifest gives each field its label, help text and default', () => {
        const fields = settingFields(WEATHER, { Location: 'Hobart' });
        assert.deepEqual(fields.map((field) => [field.key, field.label, field.description, field.fallback]), [
            ['Location', 'Location', 'Town or suburb for the forecast.', undefined],
            ['RefreshMinutes', 'Refresh every (minutes)', 'How often the forecast is read again.', 30],
            ['Units', 'Units', 'metric or imperial.', 'metric'],
        ]);
        assert.equal(fields[0].value, 'Hobart');
    });

    test('a field without a label, or with an empty one, has a null label', () => {
        const fields = settingFields({ settings: { A: { type: 'string' }, B: { type: 'string', label: '  ' } } }, null);
        assert.deepEqual(fields.map((field) => field.label), [null, null]);
    });
});

describe('a setting changed while a save is on the wire is kept', () => {
    const parked = () => {
        let release = null;
        const gate = new Promise((resolve) => { release = resolve; });
        return { gate, release: () => release() };
    };

    test('a new key staged during the save stays as a draft after the save', async () => {
        const hold = parked();
        const transport = server({
            write: ({ path, method }) => (method === 'POST' && path === `/plugins/${WEATHER_ID}/settings`
                ? hold.gate.then(() => ok({ Location: 'Perth' }))
                : null),
        });
        const store = createPluginsStore({ transport });
        await store.load();
        store.stageSetting(WEATHER_ID, 'Location', 'Perth');
        const saving = store.commitDraft(WEATHER_ID);
        await new Promise((resolve) => setImmediate(resolve));
        assert.equal(store.stageSetting(WEATHER_ID, 'Units', 'imperial'), true);
        hold.release();
        assert.equal(await saving, true);
        assert.deepEqual(store.draftFor(WEATHER_ID), { Units: 'imperial' });
        assert.equal(store.get().dirty, true);
    });

    test('a key changed again during the save keeps the newer value', async () => {
        const hold = parked();
        const transport = server({
            write: ({ path, method }) => (method === 'POST' && path === `/plugins/${WEATHER_ID}/settings`
                ? hold.gate.then(() => ok({ Location: 'Perth' }))
                : null),
        });
        const store = createPluginsStore({ transport });
        await store.load();
        store.stageSetting(WEATHER_ID, 'Location', 'Perth');
        const saving = store.commitDraft(WEATHER_ID);
        await new Promise((resolve) => setImmediate(resolve));
        store.stageSetting(WEATHER_ID, 'Location', 'Darwin');
        hold.release();
        assert.equal(await saving, true);
        assert.deepEqual(store.draftFor(WEATHER_ID), { Location: 'Darwin' });
    });

    test('a key set back to the sent value during the save is not left pending', async () => {
        const hold = parked();
        const transport = server({
            write: ({ path, method }) => (method === 'POST' && path === `/plugins/${WEATHER_ID}/settings`
                ? hold.gate.then(() => ok({ Location: 'Perth' }))
                : null),
        });
        const store = createPluginsStore({ transport });
        await store.load();
        store.stageSetting(WEATHER_ID, 'Location', 'Perth');
        const saving = store.commitDraft(WEATHER_ID);
        await new Promise((resolve) => setImmediate(resolve));
        store.stageSetting(WEATHER_ID, 'Location', 'Perth');
        hold.release();
        assert.equal(await saving, true);
        assert.equal(store.draftFor(WEATHER_ID), null);
        assert.equal(store.get().dirty, false);
    });
});

describe('one plugin draft can be dropped alone', () => {
    test('discardDraft drops the named plugin draft and keeps the others', async () => {
        const store = createPluginsStore({ transport: server() });
        await store.load();
        store.stageSetting(WEATHER_ID, 'Location', 'Perth');
        store.stageSetting('other.reaplugin', 'A', 1);
        store.discardDraft(WEATHER_ID);
        assert.equal(store.draftFor(WEATHER_ID), null);
        assert.deepEqual(store.draftFor('other.reaplugin'), { A: 1 });
        assert.equal(store.get().dirty, true);
        store.discardDraft('other.reaplugin');
        assert.equal(store.get().dirty, false);
    });
});

describe('a number field carries its limits and unit', () => {
    test('min, max and unit come from the schema of a number field', () => {
        const fields = settingFields({ settings: {
            Every: { type: 'number', min: 60, max: 3600, unit: ' s ' },
            Plain: { type: 'number' },
            Text: { type: 'string', min: 1, max: 2, unit: 'x' },
            Odd: { type: 'number', min: '5', max: Number.NaN, unit: 4 },
        } }, null);
        assert.deepEqual(fields.map((field) => [field.key, field.min, field.max, field.unit]), [
            ['Every', 60, 3600, 's'],
            ['Plain', null, null, ''],
            ['Text', null, null, ''],
            ['Odd', null, null, ''],
        ]);
    });
});
