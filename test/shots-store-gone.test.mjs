import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createShotsStore, SHOTS_STATUS } from '../src/stores/shots-store.js';
import { createReaTransport } from '../src/data/rea-transport.js';

const BASE = 'http://machine.local:8080/api/v1';

const row = (id, timestamp) => ({ id, timestamp, workflow: { profile: { title: id } }, annotations: {} });

function serverHolding(shots) {
    const state = { shots: shots.slice(), reads: [] };
    const answer = (status, payload) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        text: async () => JSON.stringify(payload),
    });
    const fetchImpl = async (url) => {
        const at = new URL(url);
        state.reads.push(at.pathname);
        if (at.pathname === '/api/v1/shots') {
            return answer(200, { items: state.shots, total: state.shots.length, limit: 20, offset: 0 });
        }
        const one = /^\/api\/v1\/shots\/(.+)$/.exec(at.pathname);
        if (one) {
            const found = state.shots.find((shot) => shot.id === decodeURIComponent(one[1]));
            return found ? answer(200, { ...found, measurements: [] }) : answer(404, { error: 'Shot not found' });
        }
        return answer(503, { error: 'no recording' });
    };
    const store = createShotsStore({ transport: createReaTransport({ fetch: fetchImpl, baseUrl: BASE, timeoutMs: 0 }) });
    return { store, state };
}

describe('a shot the app no longer has leaves the list', () => {
    test('a 404 on a listed shot removes its row and counts it out of the total', async () => {
        const { store, state } = serverHolding([
            row('a', '2026-09-09T08:00:00.000Z'),
            row('b', '2026-09-09T07:00:00.000Z'),
            row('c', '2026-09-09T06:00:00.000Z'),
        ]);
        await store.readPage();
        state.shots = state.shots.filter((shot) => shot.id !== 'b');

        const result = await store.loadShot('b');

        assert.equal(result.ok, false);
        assert.equal(result.gone, true, 'the read did not say the shot is gone');
        const after = store.get();
        assert.deepEqual(after.items.map((item) => item.id), ['a', 'c'], 'the deleted shot is still listed');
        assert.deepEqual(after.rows.map((item) => item.id), ['a', 'c'], 'the row model still carries it');
        assert.equal(after.total, 2);
        assert.equal(after.status, SHOTS_STATUS.READY);
        assert.equal(after.error, null, 'a shot that is gone is not a failed read');
        assert.equal(store.recordOf('b'), null);
    });

    test('any other failed read leaves the row in place and is reported', async () => {
        const { store } = serverHolding([row('a', '2026-09-09T08:00:00.000Z')]);
        await store.readPage();
        const failing = createShotsStore({
            transport: createReaTransport({
                fetch: async () => ({
                    ok: false, status: 500, headers: { get: () => null },
                    text: async () => JSON.stringify({ error: 'busy' }),
                }),
                baseUrl: BASE,
                timeoutMs: 0,
            }),
        });
        const result = await failing.loadShot('a');
        assert.equal(result.ok, false);
        assert.notEqual(result.gone, true);
        assert.equal(failing.get().error?.status, 500);
        assert.deepEqual(store.get().items.map((item) => item.id), ['a']);
    });

    test('a fresh page read drops a shot that was deleted since the last one', async () => {
        const { store, state } = serverHolding([row('a', '2026-09-09T08:00:00.000Z'), row('b', '2026-09-09T07:00:00.000Z')]);
        await store.readPage();
        state.shots = [state.shots[0]];
        await store.readPage();
        assert.deepEqual(store.get().items.map((item) => item.id), ['a']);
        assert.equal(store.get().total, 1);
    });
});
