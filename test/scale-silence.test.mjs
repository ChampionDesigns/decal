import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readShotStateFrame } from '../src/stores/feed-readers.js';
import { initialShotScale, shotScaleAfter } from '../src/lib/scale-silence.js';

const frame = (fields) => readShotStateFrame({
    event: 'state', shotId: 'shot-1', state: 'preheating', scaleLost: false, decision: null, ...fields,
});

test('a shot keeps the target weight that it started with', () => {
    const started = shotScaleAfter(initialShotScale(), frame(), 36);
    const lost = shotScaleAfter(started, frame({ state: 'pouring', scaleLost: true }), 0);
    assert.deepEqual([lost.target, lost.lost], [36, true]);
    assert.equal(shotScaleAfter(lost, frame({ shotId: 'shot-2' }), 0).target, 0);
});

test('a page that opens in a shot takes the target weight when the drink is known', () => {
    const early = shotScaleAfter(initialShotScale(), frame({ scaleLost: true }), null);
    assert.equal(early.target, null);
    assert.equal(shotScaleAfter(early, frame({ scaleLost: true }), 36).target, 36);
});

test('a new shot clears the reason of the last one', () => {
    const ended = shotScaleAfter(initialShotScale(), frame({
        event: 'decision', decision: { kind: 'abort', reason: 'tareUnconfirmed' },
    }), 36);
    assert.equal(ended.tareUnconfirmed, true);
    assert.equal(shotScaleAfter(ended, frame({ state: 'idle', shotId: null }), 36).tareUnconfirmed, true);
    assert.equal(shotScaleAfter(ended, frame({ shotId: 'shot-2' }), 36).tareUnconfirmed, false);
});
