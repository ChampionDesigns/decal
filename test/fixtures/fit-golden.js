import { readFileSync } from 'node:fs';

import { runShotModel } from '../../src/lib/shot-model.js';
import { createMultiStartFit } from '../../src/lib/puck-multistart.js';
import { shotPlan } from '../../src/lib/chart-shot-load.js';
import { convertedShot } from './chart-shots.js';

export const GOLDEN_URL = new URL('./fit-golden.json', import.meta.url);

const REF = JSON.parse(readFileSync(new URL('./shot-model-reference.json', import.meta.url), 'utf8'));

export const FIT_SHOT_IDS = Object.freeze([
    'd5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3',
    '5fc3f631-6b18-471b-9800-00d552dbbecb',
]);

export const REFERENCE_FIT = 'reference';

export function fitInput(name) {
    if (name === REFERENCE_FIT) {
        return {
            shot: { t: REF.shot.t, P: REF.shot.P, W: REF.shot.W, frame: REF.shot.fr },
            steps: REF.steps,
            settings: REF.settings.firstTest,
            targetWeight: REF.targetWeight,
        };
    }
    const plan = shotPlan(convertedShot(name));
    return { shot: plan.shot, steps: plan.steps, settings: plan.settings, targetWeight: plan.targetWeight };
}

export function fitNames() {
    return [...FIT_SHOT_IDS, REFERENCE_FIT];
}

export function modelCases() {
    return REF.cases.map((c) => ({ id: c.id, steps: c.steps, settings: c.set, puck: REF.puck, options: c.opt }));
}

export function modelRecord(run) {
    return { out: run.out, frames: run.frames, end: run.end, W: run.W, steps: run.steps };
}

function checkRecord(check) {
    return {
        time: check.time,
        why: check.why,
        rmsAll: check.rmsAll,
        rmsMain: check.rmsMain,
        rmsW: check.rmsW,
        W: check.W,
        run: modelRecord(check.run),
    };
}

export function fitRecord(result) {
    const fits = result.fits.map((f) => ({
        puck: f.puck,
        J: f.J,
        iterations: f.iterations,
        evals: f.evals,
        restarts: f.restarts,
        reason: f.reason,
        nearBound: f.nearBound,
        check: checkRecord(f.check),
    }));
    return {
        best: result.fits.indexOf(result.best),
        iterations: result.iterations,
        evals: result.evals,
        fits,
    };
}

export function runFit(input, chunk = Infinity) {
    const job = createMultiStartFit(input);
    let p = job.progress();
    while (!p.done) p = job.run(chunk);
    return job.result();
}

export function goldenOf() {
    const models = {};
    for (const c of modelCases()) models[c.id] = modelRecord(runShotModel(c.steps, c.settings, c.puck, c.options));
    const fits = {};
    for (const name of fitNames()) fits[name] = fitRecord(runFit(fitInput(name)));
    return { models, fits };
}

const MARK = '$exact';

export function encodeExact(value) {
    if (typeof value === 'number') {
        if (Object.is(value, -0)) return { [MARK]: '-0' };
        if (!Number.isFinite(value)) return { [MARK]: String(value) };
        return value;
    }
    if (Array.isArray(value)) return value.map(encodeExact);
    if (value && typeof value === 'object') {
        const out = {};
        for (const key of Object.keys(value)) {
            if (value[key] !== undefined) out[key] = encodeExact(value[key]);
        }
        return out;
    }
    return value;
}

export function decodeExact(value) {
    if (Array.isArray(value)) return value.map(decodeExact);
    if (value && typeof value === 'object') {
        const keys = Object.keys(value);
        if (keys.length === 1 && keys[0] === MARK) return Number(value[MARK]);
        const out = {};
        for (const key of keys) out[key] = decodeExact(value[key]);
        return out;
    }
    return value;
}

export function firstDifference(actual, expected, path = '') {
    if (typeof expected === 'number' || typeof actual === 'number') {
        return Object.is(actual, expected) ? null : `${path}: ${actual} is not ${expected}`;
    }
    if (Array.isArray(expected)) {
        if (!Array.isArray(actual)) return `${path}: not an array`;
        if (actual.length !== expected.length) return `${path}: length ${actual.length} is not ${expected.length}`;
        for (let i = 0; i < expected.length; i++) {
            const d = firstDifference(actual[i], expected[i], `${path}[${i}]`);
            if (d) return d;
        }
        return null;
    }
    if (expected && typeof expected === 'object') {
        if (!actual || typeof actual !== 'object' || Array.isArray(actual)) return `${path}: not an object`;
        const a = Object.keys(actual).filter((k) => actual[k] !== undefined).sort();
        const e = Object.keys(expected).sort();
        if (a.join() !== e.join()) return `${path}: keys ${a.join()} are not ${e.join()}`;
        for (const key of e) {
            const d = firstDifference(actual[key], expected[key], `${path}.${key}`);
            if (d) return d;
        }
        return null;
    }
    return actual === expected ? null : `${path}: ${actual} is not ${expected}`;
}

export function readGolden() {
    return decodeExact(JSON.parse(readFileSync(GOLDEN_URL, 'utf8')));
}
