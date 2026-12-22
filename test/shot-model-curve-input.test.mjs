import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
    FIRMWARE_DEFAULT_SETTINGS, MODEL_HZ, curveInput, makePumpCurve, runShotModel, shapedGoal,
} from '../src/lib/shot-model.js';

const REF = JSON.parse(readFileSync(new URL('./fixtures/shot-model-reference.json', import.meta.url), 'utf8'));
const DEFAULT_CURVE = FIRMWARE_DEFAULT_SETTINGS.curve;
const GAIN = -Math.expm1(-1 / (MODEL_HZ * 0.05));

function slopeAt(f, x) {
    const h = 1e-6;
    return (f(x + h) - f(x - h)) / (2 * h);
}

test('the pump curve passes each knot of an uneven curve, with the fixed point first', () => {
    const f = makePumpCurve(DEFAULT_CURVE);
    assert.equal(f(0), 20);
    assert.equal(f(-1), 20);
    for (const [p, q] of DEFAULT_CURVE) assert.ok(Math.abs(f(p) - q) < 1e-12, `${p} bar`);
});

test('the pump curve slopes at the inner knots are the weighted harmonic means of the secants', () => {
    const f = makePumpCurve(DEFAULT_CURVE);
    const xs = [0, ...DEFAULT_CURVE.map(([p]) => p)];
    const ys = [20, ...DEFAULT_CURVE.map(([, q]) => q)];
    const h = xs.slice(1).map((x, i) => x - xs[i]);
    const s = h.map((hi, i) => (ys[i + 1] - ys[i]) / hi);
    assert.ok(new Set(h.map((v) => v.toFixed(3))).size > 2, 'the knots are not evenly spaced');
    for (let k = 1; k < xs.length - 1; k++) {
        let d = 0;
        if (s[k - 1] * s[k] > 0) {
            const w1 = 2 * h[k] + h[k - 1];
            const w2 = h[k] + 2 * h[k - 1];
            d = (w1 + w2) / (w1 / s[k - 1] + w2 / s[k]);
        }
        assert.ok(Math.abs(slopeAt(f, xs[k]) - d) < 1e-4, `knot ${k} at ${xs[k]} bar: ${slopeAt(f, xs[k])} against ${d}`);
    }
    assert.equal(s[0], 0, 'the first knot has a flat secant before it, so its slope is 0');
});

test('the pump curve is flat at both ends and holds the last flow past the last point', () => {
    const f = makePumpCurve(DEFAULT_CURVE);
    assert.ok(Math.abs(slopeAt(f, 1e-5)) < 1e-3);
    const last = DEFAULT_CURVE[DEFAULT_CURVE.length - 1];
    assert.ok(Math.abs((f(last[0]) - f(last[0] - 1e-6)) / 1e-6) < 1e-3);
    for (const p of [last[0], 12, 13.5, 20]) assert.equal(f(p), last[1]);
});

test('the pump curve never rises between points that fall', () => {
    const f = makePumpCurve(DEFAULT_CURVE);
    let before = f(0);
    for (let p = 0.01; p <= 13.5; p += 0.01) {
        const q = f(p);
        assert.ok(q <= before + 1e-12, `${p.toFixed(2)} bar`);
        before = q;
    }
});

test('the pump curve gives a flow from 0 to 20 mL/s only', () => {
    const f = makePumpCurve([[1, 25], [2, -3]]);
    for (let p = 0; p <= 4; p += 0.05) {
        const q = f(p);
        assert.ok(q >= 0 && q <= 20, `${p.toFixed(2)} bar gives ${q}`);
    }
    assert.equal(f(1), 20);
    assert.equal(f(3), 0);
});

test('the curve input follows the pressure with a 50 ms filter', () => {
    const at = curveInput();
    let v = 0;
    for (let i = 0; i < 6; i++) v = at(5, 0);
    assert.ok(Math.abs(v - 5 * (1 - Math.exp(-1))) < 1e-9, `${v}`);
    for (let i = 0; i < 600; i++) v = at(5, 0);
    assert.ok(Math.abs(v - 5) < 1e-9);
});

test('the curve input is the pressure shown on the tablet at a steady flow', () => {
    const at = curveInput();
    let v = 0;
    for (let i = 0; i < 600; i++) v = at(9, 2);
    assert.ok(Math.abs(v - (9 - 0.01 * 4)) < 1e-9, `${v}`);
    const backward = curveInput();
    for (let i = 0; i < 600; i++) v = backward(9, -5);
    assert.ok(Math.abs(v - 9) < 1e-9, 'a negative flow counts as 0');
});

test('the curve input filters the pressure and the flow apart and floors the difference at 0', () => {
    const at = curveInput();
    let v = 1;
    for (let i = 0; i < 1200; i++) v = at(0.5, 10);
    assert.equal(v, 0);
    v = at(3, 0);
    const twoFilters = Math.max(0, 0.5 + (3 - 0.5) * GAIN - 0.01 * 100 * (1 - GAIN));
    assert.ok(Math.abs(v - twoFilters) < 1e-9, `${v} against ${twoFilters}`);
    assert.ok(Math.abs(v - 3 * GAIN) > 0.1, 'one filter on the floored difference gives another value');
});

test('the model limits the flow with the curve at the shown pressure, not the raw pressure', () => {
    const steps = [{ name: 'fill', pump: 'flow', v: 20, smooth: false, sec: 60, exit: null, vol: 0, wt: 0, L: 0, R: 0 }];
    const f = makePumpCurve(DEFAULT_CURVE);
    const r = runShotModel(steps, { ...FIRMWARE_DEFAULT_SETTINGS }, REF.puck, { grind: 0.5, tMax: 60 });
    const n = r.out.t.length - 1;
    const P = r.out.P[n];
    const Q = r.out.Q[n];
    assert.ok(Math.abs(Q - f(P - 0.01 * Q * Q)) < 0.01, `${Q} mL/s against ${f(P - 0.01 * Q * Q)} at the shown pressure`);
    assert.ok(Math.abs(Q - f(P)) > 0.1, `${Q} mL/s is far from ${f(P)} at the raw pressure`);
});

function ticks(goal, inputs) {
    return inputs.map((x) => goal(x));
}

test('a fast pressure frame with the default values runs the Pressure τ curve first, then the second filter', () => {
    const set = FIRMWARE_DEFAULT_SETTINGS;
    const frame = { pump: 'pressure', smooth: false, seed: 2, target: 9, tau: set.pTau, mode: set.pMode };
    const n = 3 * MODEL_HZ;
    const input = new Array(n).fill(9);
    const both = ticks(shapedGoal({ ...frame, tau2: set.pFilt }), input);
    const curveOnly = ticks(shapedGoal({ ...frame, tau2: 0 }), input);
    const s = -Math.expm1(-1 / (MODEL_HZ * set.pFilt));
    let z = frame.seed;
    const expected = curveOnly.map((y) => {
        z = z * (1 - s) + s * y;
        return z;
    });
    both.forEach((y, i) => assert.ok(Math.abs(y - expected[i]) < 1e-12, `tick ${i}`));
    let e = frame.seed;
    const filtered = input.map((x) => {
        e = e * (1 - s) + s * x;
        return e;
    });
    const reversed = ticks(shapedGoal({ ...frame, tau2: 0 }), filtered);
    assert.ok(Math.max(...both.map((y, i) => Math.abs(y - reversed[i]))) > 0.01, 'the filter first gives another target');
});

test('a smooth pressure frame with the default values runs the pressure ramp time only', () => {
    const set = FIRMWARE_DEFAULT_SETTINGS;
    const frame = { pump: 'pressure', smooth: true, seed: 2, target: 9, tau: set.pRamp, mode: set.pMode };
    const n = 6 * MODEL_HZ;
    const ramp = Array.from({ length: n }, (_, i) => 2 + 7 * Math.min(i / (4 * MODEL_HZ), 1));
    const withFilter = ticks(shapedGoal({ ...frame, tau2: set.pFilt }), ramp);
    const rampOnly = ticks(shapedGoal({ ...frame, tau2: 0 }), ramp);
    assert.deepEqual(withFilter, rampOnly);
    const plain = ticks(shapedGoal({ ...frame, tau: 0, tau2: 0 }), ramp);
    assert.ok(Math.max(...rampOnly.map((y, i) => Math.abs(y - plain[i]))) > 0.1, 'the ramp time acts');
});
