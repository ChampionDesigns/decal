import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createProfileEditorStore, SAVE_STATUS } from '../src/stores/profile-editor-store.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const FIXTURE = JSON.parse(readFileSync(
    path.join(REPO, 'tools/rea-fixtures/api__v1__profiles~includeHidden=true.json'), 'utf8',
));

const BUNDLED = FIXTURE.find((r) => r.isDefault === true && r.visibility === 'visible');
const UNKNOWN_TITLE = 'Unknown profile';
const TEXT_KEYS = ['title', 'notes', 'author'];

const brewKey = (profile) => JSON.stringify(Object.fromEntries(
    Object.entries(profile).filter(([key]) => !TEXT_KEYS.includes(key)).sort(([a], [b]) => a.localeCompare(b)),
));

function storedTitle(title) {
    if (title === null || title === undefined) return UNKNOWN_TITLE;
    const text = typeof title === 'string' ? title : String(title);
    return text === '' ? UNKNOWN_TITLE : text;
}

function appLike(records) {
    const calls = [];
    const byId = new Map(records.map((record) => [record.id, structuredClone(record)]));
    const ok = (data, status = 200) => ({ ok: true, status, data, notModified: false });
    let made = 0;
    return {
        calls,
        byId,
        request: async (reqPath, options = {}) => {
            const method = options.method ?? 'GET';
            const body = options.body ?? null;
            calls.push({ path: reqPath, method, body });
            if (method === 'POST' && reqPath === '/profiles') {
                const profile = { ...body.profile, title: storedTitle(body.profile.title) };
                const same = [...byId.values()].find((r) => brewKey(r.profile) === brewKey(profile));
                if (same) return ok(structuredClone(same), 201);
                made += 1;
                const record = {
                    ...structuredClone(BUNDLED),
                    id: `profile:made${made}`,
                    profile,
                    parentId: body.parentId ?? null,
                    visibility: 'visible',
                    isDefault: false,
                };
                byId.set(record.id, record);
                return ok(structuredClone(record), 201);
            }
            const one = /^\/profiles\/([^/]+)$/.exec(reqPath);
            if (method === 'PUT' && one) {
                const id = decodeURIComponent(one[1]);
                const held = byId.get(id);
                if (!held) return { ok: false, kind: 'http', status: 404, message: 'not found', problem: null };
                const profile = body.profile
                    ? { ...body.profile, title: storedTitle(body.profile.title) }
                    : held.profile;
                const record = { ...held, profile };
                byId.set(id, record);
                return ok(structuredClone(record));
            }
            return { ok: false, kind: 'http', status: 503, message: 'no recording', problem: null };
        },
    };
}

const writes = (calls) => calls.filter((call) => call.method !== 'GET');

function changedSettings(profile, title) {
    return { ...structuredClone(profile), title, tank_temperature: (profile.tank_temperature ?? 0) + 1 };
}

describe('a profile with a blank name is never sent', () => {
    test('the fixture has a visible bundled profile with a name', () => {
        assert.ok(BUNDLED, 'no visible bundled record in the fixture');
        assert.notEqual(BUNDLED.profile.title.trim(), '');
    });

    test('the fake app stores an empty name as the app does and keeps a name of spaces', () => {
        assert.equal(storedTitle(''), UNKNOWN_TITLE);
        assert.equal(storedTitle(undefined), UNKNOWN_TITLE);
        assert.equal(storedTitle('   '), '   ');
    });

    for (const [label, title] of [['an empty name', ''], ['a name of only spaces', '   ']]) {
        test(`${label} and a settings change on a bundled profile writes nothing`, async () => {
            const app = appLike([BUNDLED]);
            const store = createProfileEditorStore({ transport: app });
            store.open(structuredClone(BUNDLED));
            await store.saveAsNewVersion(changedSettings(BUNDLED.profile, title));
            const state = store.get();
            assert.deepEqual(writes(app.calls), []);
            assert.equal(app.byId.size, 1, 'the app holds no new profile');
            assert.equal(state.save, SAVE_STATUS.REFUSED);
            assert.equal(state.refusal?.kind, 'untitled');
            assert.equal(state.record.id, BUNDLED.id);
            assert.equal(state.record.profile.title, BUNDLED.profile.title);
            assert.equal(state.match, null);
        });

        test(`${label} with no settings change on a bundled profile writes nothing`, async () => {
            const app = appLike([BUNDLED]);
            const store = createProfileEditorStore({ transport: app });
            store.open(structuredClone(BUNDLED));
            await store.saveAsNewVersion({ ...structuredClone(BUNDLED.profile), title });
            assert.deepEqual(writes(app.calls), []);
            assert.equal(store.get().save, SAVE_STATUS.REFUSED);
            assert.equal(store.get().refusal?.kind, 'untitled');
        });

        test(`${label} on a stored profile of the user writes nothing`, async () => {
            const own = { ...structuredClone(BUNDLED), id: 'profile:own', isDefault: false, parentId: null };
            const app = appLike([own]);
            const store = createProfileEditorStore({ transport: app });
            store.open(structuredClone(own));
            await store.saveAsNewVersion(changedSettings(own.profile, title));
            assert.deepEqual(writes(app.calls), []);
            assert.equal(store.get().save, SAVE_STATUS.REFUSED);
            assert.equal(app.byId.get('profile:own').profile.title, BUNDLED.profile.title);
        });

        test(`${label} sent as a rename in place writes nothing`, async () => {
            const own = { ...structuredClone(BUNDLED), id: 'profile:own', isDefault: false, parentId: null };
            const app = appLike([own]);
            const store = createProfileEditorStore({ transport: app });
            store.open(structuredClone(own));
            await store.saveInPlace({ ...structuredClone(own.profile), title });
            assert.deepEqual(writes(app.calls), []);
            assert.equal(store.get().save, SAVE_STATUS.REFUSED);
            assert.equal(store.get().refusal?.kind, 'untitled');
        });
    }

    test('a missing name on a new profile writes nothing', async () => {
        const app = appLike([BUNDLED]);
        const store = createProfileEditorStore({ transport: app });
        const draft = changedSettings(BUNDLED.profile, '');
        delete draft.title;
        await store.saveAsNewVersion(draft, { parentId: null });
        assert.deepEqual(writes(app.calls), []);
        assert.equal(store.get().save, SAVE_STATUS.REFUSED);
    });

    test('a second save with a blank name is refused again, after a saving state', async () => {
        const app = appLike([BUNDLED]);
        const store = createProfileEditorStore({ transport: app });
        store.open(structuredClone(BUNDLED));
        const seen = [];
        store.subscribe((state) => seen.push(state.save));
        await store.saveAsNewVersion(changedSettings(BUNDLED.profile, ''));
        await store.saveAsNewVersion(changedSettings(BUNDLED.profile, ''));
        const refusals = seen.filter((status, i) => status === SAVE_STATUS.REFUSED && seen[i - 1] === SAVE_STATUS.SAVING);
        assert.equal(refusals.length, 2, JSON.stringify(seen));
    });

    test('a name and a settings change on a bundled profile still save a new profile', async () => {
        const app = appLike([BUNDLED]);
        const store = createProfileEditorStore({ transport: app });
        store.open(structuredClone(BUNDLED));
        await store.saveAsNewVersion(changedSettings(BUNDLED.profile, 'My copy'));
        const state = store.get();
        assert.equal(state.save, SAVE_STATUS.SAVED);
        assert.equal(state.record.profile.title, 'My copy');
        assert.equal(state.record.parentId, BUNDLED.id);
        assert.equal(writes(app.calls).filter((call) => call.method === 'POST').length, 1);
    });

    test('a name with spaces round it is sent as typed', async () => {
        const app = appLike([BUNDLED]);
        const store = createProfileEditorStore({ transport: app });
        store.open(structuredClone(BUNDLED));
        await store.saveAsNewVersion(changedSettings(BUNDLED.profile, ' My copy '));
        assert.equal(store.get().save, SAVE_STATUS.SAVED);
        assert.equal(app.calls.find((call) => call.method === 'POST').body.profile.title, ' My copy ');
    });
});
