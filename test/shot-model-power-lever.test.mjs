import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { runShotModel, stepsFromProfile, MODEL_HZ } from '../src/lib/shot-model.js';

const REF = JSON.parse(readFileSync(new URL('./fixtures/shot-model-reference.json', import.meta.url), 'utf8'));
const SLEW_PER_RECORD = 0.3;
const RECORD_S = 0.1;

const step = (fields) => ({ name: '', smooth: false, sec: 40, exit: null, vol: 0, wt: 0, L: 0, R: 0, ...fields });
const preinfusion = step({ pump: 'flow', v: 4, sec: 8 });
const power = (fields) => step({ pump: 'power', v: 2, maxP: 9, ...fields });
const lever = (fields) => step({ pump: 'lever', v: 9, maxP: 9, kV: 0.9, Rs: 1.5, ...fields });
const run = (steps, opt = {}) => runShotModel(steps, {}, REF.puck, { grind: 1, stopW: 40, tMax: 60, ...opt });
const r3 = (v) => Math.round(v * 1000) / 1000;
const last = (list) => list[list.length - 1];

function recordsOf(r, k) {
    const at = [];
    r.out.k.forEach((kk, i) => {
        if (kk === k && r.out.tP[i] !== null) at.push(i);
    });
    return at;
}

function near(actual, expected, tol, label) {
    assert.ok(Math.abs(actual - expected) <= tol, `${label}: ${actual} against ${expected}`);
}

test('a power step from rest starts at the pressure of the machine and rises at no more than 3 bar/s', () => {
    const r = run([power({})]);
    for (let i = 1; i <= 5; i++) near(r.out.tP[i], r3(i * SLEW_PER_RECORD), 1e-9, `target at ${r.out.t[i]} s`);
    for (let i = 2; i < r.out.t.length; i++) {
        assert.ok(Math.abs(r.out.tP[i] - r.out.tP[i - 1]) <= SLEW_PER_RECORD + 0.0011, `slew at ${r.out.t[i]} s`);
    }
});

test('a power target settles on 10 W / flow, which gives the step its hydraulic power', () => {
    const r = run([preinfusion, power({ v: 2 })]);
    const i = r.out.t.length - 1;
    near(r.out.tP[i], 10 * 2 / r.out.Q[i], 0.002, 'target');
    near(0.1 * r.out.P[i] * r.out.Q[i], 2, 0.002, 'hydraulic power');
});

test('a power target never passes the pressure cap, and holds it while the law asks for more', () => {
    const r = run([power({ v: 10, maxP: 6 })]);
    const targets = r.out.tP.filter((v) => v !== null);
    assert.equal(Math.max(...targets), 6);
    assert.ok(targets.filter((v) => v === 6).length > 20);
});

test('below 0.3 mL/s the power law divides by 0.3 mL/s', () => {
    const r = run([power({ v: 0.2, maxP: 9 })], { grind: 40, stopW: 0, tMax: 40 });
    const i = r.out.t.length - 1;
    assert.ok(r.out.Q[i] < 0.3, `flow ${r.out.Q[i]}`);
    near(r.out.tP[i], 10 * 0.2 / 0.3, 0.001, 'target at the floor');
    assert.ok(Math.max(...r.out.tP) < 6.67, 'the cap of 9 bar is not reached');
});

test('a power step above 10 W runs as 10 W', () => {
    const at10 = run([preinfusion, power({ v: 10, maxP: 12 })]);
    const at14 = run([preinfusion, power({ v: 14, maxP: 12 })]);
    assert.deepEqual(at14.out, at10.out);
});

test('a smooth power step ramps the watts from the hydraulic power at the step start', () => {
    const fast = run([preinfusion, power({ v: 3 })]);
    const smooth = run([preinfusion, power({ v: 3, smooth: true, sec: 10 })], { stopW: 0, tMax: 30 });
    const early = 8 + 2;
    const at = (r) => r.out.t.findIndex((t) => t >= early - 1e-9);
    const watts = (r, i) => 0.1 * r.out.P[i] * r.out.Q[i];
    assert.ok(watts(smooth, at(smooth)) < watts(fast, at(fast)) - 0.3, 'the ramp gives less power early');
    const end = smooth.out.t.length - 1;
    near(watts(smooth, end), 3, 0.03, 'the full power after the ramp');
});

test('a lever target with no spring sits on P0 less give times flow', () => {
    const r = run([preinfusion, lever({ kV: 0, Rs: 1.5 })], { stopW: 0, tMax: 30 });
    for (const i of recordsOf(r, 1).slice(-50)) near(r.out.tP[i], 9 - 1.5 * r.out.Q[i], 0.01, `target at ${r.out.t[i]} s`);
});

test('a lever spring takes its value off P0 for each 10 mL of the step', () => {
    const r = run([preinfusion, lever({ kV: 0.9, Rs: 0 })], { stopW: 0, tMax: 30 });
    const rows = [recordsOf(r, 1)[0] - 1, ...recordsOf(r, 1)];
    let volume = 0;
    for (let j = 1; j < rows.length; j++) {
        const i = rows[j];
        volume += (r.out.Q[i] + r.out.Q[i - 1]) / 2 * RECORD_S;
        if (j > 40) near(r.out.tP[i], 9 - 0.9 * volume / 10, 0.02, `target at ${r.out.t[i]} s`);
    }
});

test('a lever target never passes P0 and never goes below 0', () => {
    for (const fields of [{}, { L: 6, R: 1 }, { kV: 3, Rs: 6 }]) {
        const r = run([preinfusion, lever(fields)], { stopW: 0, tMax: 60 });
        const targets = recordsOf(r, 1).map((i) => r.out.tP[i]);
        assert.ok(Math.max(...targets) <= 9, JSON.stringify(fields));
        assert.ok(Math.min(...targets) >= 0, JSON.stringify(fields));
    }
});

test('a smooth lever step ramps P0 from the pressure at the step start through the 2/120 filter', () => {
    const r = run([preinfusion, lever({ kV: 0, Rs: 0, smooth: true, sec: 10 })], { stopW: 0, tMax: 25 });
    const entry = 8 * MODEL_HZ / 12;
    const start = Math.max(r.out.P[entry], 0.01);
    const speed = 2 / MODEL_HZ;
    let p0 = r.out.P[entry];
    for (let m = 1; m <= 10 * MODEL_HZ; m++) {
        const ramp = start + (9 - start) * Math.min((m - 1) / MODEL_HZ / 10, 1);
        p0 = p0 * (1 - speed) + speed * ramp;
        if (m % 12 === 0) near(r.out.tP[entry + m / 12], p0, 0.002, `P0 at ${r.out.t[entry + m / 12]} s`);
    }
});

test('a power step after a pressure step starts from the pressure target', () => {
    const r = run([preinfusion, step({ pump: 'pressure', v: 6, sec: 0.5 }), power({})]);
    const boundary = 8.5 * MODEL_HZ / 12;
    assert.equal(r.out.tP[boundary], 6);
    assert.equal(r.out.tP[boundary + 1], r3(6 - SLEW_PER_RECORD));
    assert.notEqual(r.out.P[boundary], 6);
});

test('a power step after a power step keeps the state of the shaper', () => {
    const split = run([preinfusion, power({ sec: 2 }), power({ sec: 38 })]);
    const whole = run([preinfusion, power({ sec: 40 })]);
    assert.deepEqual(split.out.tP, whole.out.tP);
    assert.deepEqual(split.out.P, whole.out.P);
    assert.deepEqual(split.out.Q, whole.out.Q);
});

test('a lever step after a power step starts from the last target the machine reported', () => {
    const r = run([preinfusion, power({ sec: 2 }), lever({ kV: 0, Rs: 0, sec: 38 })]);
    const boundary = 10 * MODEL_HZ / 12;
    const rise = r.out.tP[boundary + 1] - r.out.tP[boundary];
    assert.ok(rise < SLEW_PER_RECORD - 0.001 && rise >= SLEW_PER_RECORD - 0.05 - 0.001, `rise ${rise}`);
});

test('a power exit ends the step when the hydraulic power passes the value', () => {
    const over = run([preinfusion, power({ exit: { type: 'power', cond: 'over', v: 1.5 } }), step({ pump: 'flow', v: 2 })]);
    assert.equal(over.frames[1].exit, 'exit');
    const before = over.out.t.findIndex((t) => t >= over.frames[1].t1 - RECORD_S - 1e-9) - 1;
    assert.ok(0.1 * over.out.P[before] * over.out.Q[before] <= 1.5);
    const under = run([preinfusion, power({ v: 3, exit: { type: 'power', cond: 'under', v: 1 } }), step({ pump: 'flow', v: 2 })]);
    assert.equal(under.frames[1].exit, 'exit');
    assert.ok(under.frames[1].t1 < 9, `under exits at once, at ${under.frames[1].t1} s`);
});

const PROFILE_STEPS = Object.freeze([
    { name: 'Fill', pump: 'flow', flow: 4, transition: 'fast', seconds: 8, volume: 0, weight: 0,
        exit: { type: 'pressure', condition: 'over', value: 3 }, limiter: null },
    { name: 'Hold', pump: 'pressure', pressure: 6, transition: 'fast', seconds: 3, volume: 0, weight: 0,
        exit: null, limiter: { value: 6, range: 1 } },
    { name: 'Power', pump: 'power', power: 1.2, transition: 'smooth', seconds: 6, volume: 0, weight: 0,
        exit: { type: 'power', condition: 'under', value: 0.5 }, limiter: { value: 9, range: 0 } },
    { name: 'Lever', pump: 'lever', pressure: 8, leverSpring: 0.9, leverGive: 1.5, transition: 'fast', seconds: 30,
        volume: 0, weight: 0, exit: null, limiter: { value: 5, range: 0.6 } },
]);

test('a profile with flow, pressure, power and lever steps gives a model run of every step', () => {
    const steps = stepsFromProfile({ steps: PROFILE_STEPS });
    assert.ok(steps);
    assert.deepEqual(steps.map((s) => s.pump), ['flow', 'pressure', 'power', 'lever']);
    const r = runShotModel(steps, {}, REF.puck, { grind: 1, stopW: 60, tMax: 120 });
    assert.deepEqual(r.frames.map((f) => f.k), [0, 1, 2, 3]);
    assert.equal(r.end.why, 'stop');
    for (const k of [2, 3]) {
        const targets = recordsOf(r, k).map((i) => r.out.tP[i]);
        assert.ok(Math.max(...targets) - Math.min(...targets) > 0.5, `the target of step ${k + 1} is shaped`);
    }
});

test('a power step maps its watts, its pressure cap and no flow limit', () => {
    const [, , p] = stepsFromProfile({ steps: PROFILE_STEPS });
    assert.deepEqual(p, {
        name: 'Power', pump: 'power', v: 1.2, smooth: true, sec: 6,
        exit: { type: 'power', cond: 'under', v: 0.5 }, vol: 0, wt: 0, L: 0, R: 0, maxP: 9,
    });
});

test('a lever step maps P0 as its cap, its spring, its give and its flow limit', () => {
    const [, , , l] = stepsFromProfile({ steps: PROFILE_STEPS });
    assert.deepEqual(l, {
        name: 'Lever', pump: 'lever', v: 8, smooth: false, sec: 30,
        exit: null, vol: 0, wt: 0, L: 5, R: 0.6, maxP: 8, kV: 0.9, Rs: 1.5,
    });
});

test('steps the machine runs as an open flush or a plain frame map to a pressure step', () => {
    const [, , p, l] = PROFILE_STEPS;
    const [flush] = stepsFromProfile({ steps: [{ ...p, power: 0, transition: 'fast' }] });
    assert.equal(flush.pump, 'pressure');
    assert.equal(flush.v, 0);
    const [plain] = stepsFromProfile({ steps: [{ ...l, pressure: 0 }] });
    assert.equal(plain.pump, 'pressure');
    assert.equal(plain.v, 0);
    assert.equal(plain.L, 5);
    const [ramp] = stepsFromProfile({ steps: [{ ...p, power: 0 }] });
    assert.equal(ramp.pump, 'power');
});

test('a power or lever step the app cannot send gives no steps', () => {
    const [, , p, l] = PROFILE_STEPS;
    assert.equal(stepsFromProfile({ steps: [{ ...p, limiter: null }] }), null);
    assert.equal(stepsFromProfile({ steps: [{ ...p, limiter: { value: 0, range: 0 } }] }), null);
    assert.equal(stepsFromProfile({ steps: [{ ...p, power: undefined }] }), null);
    assert.equal(stepsFromProfile({ steps: [{ ...l, leverSpring: undefined }] }), null);
    assert.equal(stepsFromProfile({ steps: [{ ...l, leverGive: null }] }), null);
    assert.equal(stepsFromProfile({ steps: [{ ...p, transition: 'hold' }] }), null);
});

test('the lever and power runs end with a finite shot', () => {
    for (const steps of [[preinfusion, power({})], [preinfusion, lever({})]]) {
        const r = run(steps);
        assert.equal(r.end.why, 'stop');
        assert.ok(Number.isFinite(last(r.out.P)));
    }
});
