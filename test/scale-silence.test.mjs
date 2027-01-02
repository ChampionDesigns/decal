import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readShotStateFrame } from '../src/stores/feed-readers.js';
import { initialShotScale, shotScaleAfter, shotScaleAfterFrame, showsScaleSilent } from '../src/lib/scale-silence.js';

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

test('a silent frame counts only in a shot, and only for that shot', () => {
    const silent = { stale: true };
    const idle = shotScaleAfterFrame(initialShotScale(), frame({ state: 'idle', shotId: null }), silent);
    assert.equal(idle.stale, false);
    const held = shotScaleAfterFrame(shotScaleAfter(idle, frame(), 36), frame(), silent);
    assert.equal(held.stale, true);
    assert.equal(shotScaleAfterFrame(held, frame(), { stale: false }).stale, true);
    assert.equal(shotScaleAfter(held, frame({ state: 'pouring' }), 36).stale, true);
    assert.equal(shotScaleAfter(held, frame({ state: 'finished' }), 36).stale, false);
    assert.equal(shotScaleAfter(held, frame({ shotId: 'shot-2' }), 36).stale, false);
});

test('a machine that stops at weight follows the frames of its scale, and another machine follows the app', () => {
    const shows = (machineStops, shot) => showsScaleSilent({
        silence: { silent: false }, shot: { target: 36, ...shot }, machineStops,
        machineState: 'espresso', drinkWeight: 36,
    });
    assert.equal(shows(true, { lost: true, stale: false }), false);
    assert.equal(shows(true, { lost: false, stale: true }), true);
    assert.equal(shows(false, { lost: true, stale: false }), true);
});
