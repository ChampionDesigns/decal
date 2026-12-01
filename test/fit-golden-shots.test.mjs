import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FIT_SHOT_IDS, firstDifference, fitInput, fitRecord, readGolden, runFit } from './fixtures/fit-golden.js';

const GOLDEN = readGolden();

for (const id of FIT_SHOT_IDS) {
    test(`the fit of recorded shot ${id} gives the golden result exactly`, () => {
        const r = fitRecord(runFit(fitInput(id)));
        assert.equal(firstDifference(r, GOLDEN.fits[id]), null);
    });
}
