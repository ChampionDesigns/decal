import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { clampShotIndex, followShotIndex, shotBandReach } from '../src/lib/shot-band-nav.js';

describe('the Live band arrows', () => {
    test('both arrows are locked while the machine runs, wherever the band is', () => {
        for (const index of [0, 1, 4]) {
            for (const pending of [false, true]) {
                assert.deepEqual(
                    { ...shotBandReach({ index, rows: 5, pending, running: true }) },
                    { older: false, newer: false },
                    `index ${index}, pending ${pending}`,
                );
            }
        }
    });

    test('at rest the arrows reach as far as the list goes', () => {
        assert.deepEqual({ ...shotBandReach({ index: 0, rows: 3 }) }, { older: true, newer: false });
        assert.deepEqual({ ...shotBandReach({ index: 1, rows: 3 }) }, { older: true, newer: true });
        assert.deepEqual({ ...shotBandReach({ index: 2, rows: 3 }) }, { older: false, newer: true });
        assert.deepEqual({ ...shotBandReach({ index: 0, rows: 0 }) }, { older: false, newer: false });
    });

    test('a shot that is not in the list yet can only be stepped off, toward the older ones', () => {
        assert.deepEqual({ ...shotBandReach({ index: 0, rows: 1, pending: true }) },
            { older: true, newer: false });
    });

    test('an index past the list is read as its last row', () => {
        assert.equal(clampShotIndex(9, 3), 2);
        assert.equal(clampShotIndex(-1, 3), 0);
        assert.equal(clampShotIndex(2, 0), 0);
    });
});

describe('which row the band stays on when the list changes', () => {
    test('the newest position stays the newest when a new shot lands', () => {
        assert.equal(followShotIndex({ index: 0, shownId: 'a', ids: ['new', 'a', 'b'] }), 0);
    });

    test('a past shot the user chose stays chosen when a new shot lands above it', () => {
        assert.equal(followShotIndex({ index: 1, shownId: 'b', ids: ['new', 'a', 'b', 'c'] }), 2);
    });

    test('a past shot that moved up because a newer one left keeps its place on the shot', () => {
        assert.equal(followShotIndex({ index: 2, shownId: 'b', ids: ['a', 'b', 'c'] }), 1);
    });

    test('a past shot that left the list keeps the position, and the band shows its neighbour', () => {
        assert.equal(followShotIndex({ index: 2, shownId: 'gone', ids: ['a', 'b', 'c'] }), 2);
    });

    test('with nothing recorded about the row, the position is kept', () => {
        assert.equal(followShotIndex({ index: 1, shownId: null, ids: ['a', 'b'] }), 1);
    });
});
