/**
 * The app answers every store route 503 until its plugin storage owners are known. A read
 * that fails in that window is not an empty store, and nothing written after it may replace
 * what the store holds.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createReaKvBackend } from '../src/data/rea-kv-backend.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS, KV_NAMESPACES } from '../src/lib/storage-routes.js';
import { FAVOURITES_KEY, FAVOURITES_SEEDED_KEY, loadFavouriteAssignments } from '../src/lib/profile-rules.js';
import { createSettingsStore, VALUE_SOURCE } from '../src/stores/settings-store.js';
import {
    createProfileLibraryStore, ASSIGN_RESULT, FOLLOW_RESULT,
} from '../src/stores/profile-library-store.js';
import { createProfileArmStore } from '../src/stores/profile-arm-store.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const FIXTURE = JSON.parse(readFileSync(
    path.join(REPO, 'tools/rea-fixtures/api__v1__profiles~includeHidden=true.json'), 'utf8',
));
const WORKFLOW = JSON.parse(readFileSync(
    path.join(REPO, 'tools/rea-fixtures/api__v1__workflow.json'), 'utf8',
));
const LISTABLE = FIXTURE.filter((r) => r.visibility !== 'hidden' && r.visibility !== 'deleted');

const UNAVAILABLE = Object.freeze({ error: 'plugin_storage_ownership_unavailable' });

const answer = (status, value) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => 'application/json' },
    json: async () => value,
    text: async () => JSON.stringify(value),
});

/** The store routes as the app serves them, with the start-up window switched by hand. */
function kvServer() {
    const namespaces = new Map();
    const requests = [];
    let unavailable = false;
    let comesBackAfter = null;
    const space = (ns) => {
        if (!namespaces.has(ns)) namespaces.set(ns, new Map());
        return namespaces.get(ns);
    };
    const fetch = async (url, options = {}) => {
        const method = options.method ?? 'GET';
        const parts = String(url).split('/store/')[1].split('/').map(decodeURIComponent);
        requests.push({ method, parts });
        if (unavailable) {
            if (method === 'GET' && comesBackAfter !== null && parts[1] === comesBackAfter) unavailable = false;
            return answer(503, UNAVAILABLE);
        }
        const [ns, key] = parts;
        const held = space(ns);
        if (key === undefined) return answer(200, [...held.keys()]);
        if (method === 'GET') return answer(200, held.has(key) ? held.get(key) : null);
        if (method === 'POST') { held.set(key, JSON.parse(options.body)); return answer(200, {}); }
        if (method === 'DELETE') { held.delete(key); return answer(200, {}); }
        return answer(405, { error: 'method' });
    };
    return {
        fetch,
        requests,
        space,
        writes: () => requests.filter((r) => r.method !== 'GET'),
        down({ after = null } = {}) { unavailable = true; comesBackAfter = after; },
        up() { unavailable = false; comesBackAfter = null; },
    };
}

function router(server) {
    return createStorageRouter({
        backends: {
            [LAYERS.kv]: createReaKvBackend({ namespace: KV_NAMESPACES[LAYERS.kv], fetch: server.fetch }),
            [LAYERS.kvNumpad]: createReaKvBackend({
                namespace: KV_NAMESPACES[LAYERS.kvNumpad], fetch: server.fetch,
            }),
            [LAYERS.local]: createMemoryBackend(),
            [LAYERS.session]: createMemoryBackend(),
        },
    });
}

const ok = (data) => ({ ok: true, status: 200, data, notModified: false });

function library(server) {
    const transport = {
        request: async (route, options = {}) => {
            const method = options.method ?? 'GET';
            if (route === '/profiles') return ok(FIXTURE);
            if (route === '/workflow') return ok(WORKFLOW);
            if (method === 'POST' && route === '/machine/profile') return ok(null);
            return { ok: false, kind: 'http', status: 503, message: 'no recording', problem: null };
        },
    };
    const storage = router(server);
    const arm = createProfileArmStore({ transport });
    return { storage, store: createProfileLibraryStore({ transport, storage, arm }) };
}

const RAIL = Object.freeze({ 0: LISTABLE[0].id, 1: LISTABLE[1].id, 2: null, 3: null, 4: null });

function heldRail(server) {
    const held = server.space(KV_NAMESPACES[LAYERS.kv]);
    held.set(FAVOURITES_KEY, { ...RAIL });
    held.set(FAVOURITES_SEEDED_KEY, true);
    return held;
}

describe('settings read while the store answers 503', () => {
    test('every settings key loads as failed, nothing throws and nothing is written', async () => {
        const server = kvServer();
        server.space(KV_NAMESPACES[LAYERS.kv]).set('waterTankUnit', 'mL');
        const settings = createSettingsStore({ storage: router(server) });

        server.down();
        const results = await settings.loadAll();
        const tank = results.find((r) => r.key === 'waterTankUnit');
        assert.equal(tank.source, VALUE_SOURCE.FAILED, 'a refused read is a failure, not an absent value');
        assert.equal(settings.storedValue('waterTankUnit'), undefined);
        assert.equal(settings.isLoaded('waterTankUnit'), false);
        assert.deepEqual(server.writes(), [], 'a failed read writes nothing back');

        server.up();
        const again = await settings.load('waterTankUnit');
        assert.equal(again.source, VALUE_SOURCE.STORED);
        assert.equal(settings.value('waterTankUnit'), 'mL', 'the next read shows the stored value');
    });
});

describe('the favourite rail read while the store answers 503', () => {
    test('the rail read says that it failed', async () => {
        const server = kvServer();
        heldRail(server);
        const storage = router(server);
        server.down();
        const held = await loadFavouriteAssignments(storage);
        assert.equal(held.failed, true);
        server.up();
        const again = await loadFavouriteAssignments(storage);
        assert.equal(again.failed, false);
        assert.deepEqual(again.stored, { ...RAIL });
    });

    test('the first load does not seed over the stored rail', async () => {
        const server = kvServer();
        const held = heldRail(server);
        const { store } = library(server);

        server.down();
        await store.load();
        server.up();
        assert.deepEqual(server.writes(), [], 'no rail is written from a read that failed');
        assert.deepEqual(held.get(FAVOURITES_KEY), { ...RAIL });

        await store.load();
        assert.deepEqual({ ...store.get().favourites.assignments }, { ...RAIL },
            'the next load shows the stored rail');
        assert.equal(store.get().favourites.seeded, true);
    });

    test('a load that fails while the store comes back still writes nothing', async () => {
        const server = kvServer();
        const held = heldRail(server);
        const { store } = library(server);

        server.down({ after: FAVOURITES_SEEDED_KEY });
        await store.load();
        assert.deepEqual(server.writes(), [], 'the store is back, but the rail was not read');
        assert.deepEqual(held.get(FAVOURITES_KEY), { ...RAIL });
    });

    test('a favourite set after a failed load keeps the other stored slots', async () => {
        const server = kvServer();
        const held = heldRail(server);
        const { store } = library(server);

        server.down();
        await store.load();
        server.up();

        const outcome = await store.setFavourite(3, LISTABLE[2].id);
        assert.equal(outcome.result, ASSIGN_RESULT.ASSIGNED);
        assert.deepEqual(held.get(FAVOURITES_KEY), { ...RAIL, 3: LISTABLE[2].id },
            'the rail is read again before the write, so slots 0 and 1 stay');
    });

    test('a favourite set while the rail still cannot be read is refused', async () => {
        const server = kvServer();
        const held = heldRail(server);
        const { store } = library(server);

        server.down();
        await store.load();
        const outcome = await store.setFavourite(3, LISTABLE[2].id);
        assert.equal(outcome.result, ASSIGN_RESULT.FAILED);
        assert.deepEqual(server.writes(), []);
        server.up();
        assert.deepEqual(held.get(FAVOURITES_KEY), { ...RAIL });
    });

    test('a favourite follow while the rail cannot be read writes nothing', async () => {
        const server = kvServer();
        const held = heldRail(server);
        const { store } = library(server);

        server.down();
        const outcome = await store.followFavourite(LISTABLE[3].id, [LISTABLE[0].id]);
        assert.equal(outcome.result, FOLLOW_RESULT.FAILED);
        assert.deepEqual(server.writes(), []);
        server.up();
        assert.deepEqual(held.get(FAVOURITES_KEY), { ...RAIL });
    });

    test('a heal after a failed load writes nothing', async () => {
        const server = kvServer();
        const held = heldRail(server);
        const { store } = library(server);

        server.down();
        await store.load();
        server.up();
        await store.healFavourites();
        assert.deepEqual(server.writes(), []);
        assert.deepEqual(held.get(FAVOURITES_KEY), { ...RAIL });
    });
});
