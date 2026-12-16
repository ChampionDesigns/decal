import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { DESCALE_STEAM_MAX_C, steamCoolEnoughToDescale } from '../src/lib/descale-gate.js';
import { NO_READING } from '../src/data/reading.js';

describe('descaling waits for the steam heater to cool', () => {
    test('the limit is 60 °C', () => {
        assert.equal(DESCALE_STEAM_MAX_C, 60);
    });

    test('a steam heater above the limit blocks the start', () => {
        assert.equal(steamCoolEnoughToDescale(60.1), false);
        assert.equal(steamCoolEnoughToDescale(140), false);
    });

    test('a steam heater at or below the limit lets the start go on', () => {
        assert.equal(steamCoolEnoughToDescale(60), true);
        assert.equal(steamCoolEnoughToDescale(59.9), true);
        assert.equal(steamCoolEnoughToDescale(20), true);
    });

    test('no reading blocks the start', () => {
        for (const value of [null, undefined, NaN, Infinity, '45', NO_READING]) {
            assert.equal(steamCoolEnoughToDescale(value), false, `${String(value)} is not a reading`);
        }
    });
});
