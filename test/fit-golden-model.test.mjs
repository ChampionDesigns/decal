import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runShotModel } from '../src/lib/shot-model.js';
import {
    REFERENCE_FIT, firstDifference, fitInput, fitRecord, modelCases, modelRecord, readGolden, runFit,
} from './fixtures/fit-golden.js';

const GOLDEN = readGolden();

test('the golden file holds every model case and every fit', () => {
    assert.deepEqual(Object.keys(GOLDEN.models), modelCases().map((c) => c.id));
    assert.ok(GOLDEN.fits[REFERENCE_FIT]);
});

for (const c of modelCases()) {
    test(`model case ${c.id} gives the golden output exactly`, () => {
        const run = modelRecord(runShotModel(c.steps, c.settings, c.puck, c.options));
        assert.equal(firstDifference(run, GOLDEN.models[c.id]), null);
    });
}

test('the fit of the reference shot gives the golden result exactly', () => {
    const r = fitRecord(runFit(fitInput(REFERENCE_FIT)));
    assert.equal(firstDifference(r, GOLDEN.fits[REFERENCE_FIT]), null);
});

test('the fit of the reference shot in chunks of two gives the golden result exactly', () => {
    const r = fitRecord(runFit(fitInput(REFERENCE_FIT), 2));
    assert.equal(firstDifference(r, GOLDEN.fits[REFERENCE_FIT]), null);
});
