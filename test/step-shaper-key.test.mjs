import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    STEP_SHAPER_KEY, OLD_STEP_SHAPER_KEY, STEP_SHAPER_REPORT_KEY, OLD_STEP_SHAPER_REPORT_KEY,
    sameProfileBody, stepShaperBlockOf, stepShaperReportOf, withStepShaperBlock,
} from '../src/lib/step-shaper-key.js';
import { sanitizeProfileForRea } from '../src/data/rea-profile.js';

const NEW_BLOCK = Object.freeze({ version: 2, pump_curve: [], flow_tau: 0.5 });
const OLD_BLOCK = Object.freeze({ version: 2, pump_curve: [], flow_tau: 1 });
const RETIRED = Object.freeze({ version: 1, pump_curve: [], ramp_factor: 2 });

describe('the Step Shaper keys', () => {
    test('the profile and shot keys of each app', () => {
        assert.equal(STEP_SHAPER_KEY, 'step_shaper');
        assert.equal(OLD_STEP_SHAPER_KEY, 'native_shaping');
        assert.equal(STEP_SHAPER_REPORT_KEY, 'stepShaper');
        assert.equal(OLD_STEP_SHAPER_REPORT_KEY, 'nativeShaping');
    });
});

describe('a profile block is read from the new key, else the old key', () => {
    test('the new key only', () => {
        assert.deepEqual(stepShaperBlockOf({ step_shaper: NEW_BLOCK }), NEW_BLOCK);
    });

    test('the old key only', () => {
        assert.deepEqual(stepShaperBlockOf({ native_shaping: OLD_BLOCK }), OLD_BLOCK);
    });

    test('the new key wins when both are present', () => {
        assert.deepEqual(stepShaperBlockOf({ step_shaper: NEW_BLOCK, native_shaping: OLD_BLOCK }), NEW_BLOCK);
    });

    test('a new key that holds null wins over the old key', () => {
        assert.equal(stepShaperBlockOf({ step_shaper: null, native_shaping: OLD_BLOCK }), null);
    });

    test('no key and no profile give undefined', () => {
        assert.equal(stepShaperBlockOf({ title: 'x' }), undefined);
        assert.equal(stepShaperBlockOf(null), undefined);
        assert.equal(stepShaperBlockOf([]), undefined);
    });
});

describe('a shot report is read from the new key, else the old key', () => {
    const report = Object.freeze({ settings: NEW_BLOCK, source: 'profile' });
    const old = Object.freeze({ settings: OLD_BLOCK, source: 'inactive' });

    test('the new key only', () => {
        assert.deepEqual(stepShaperReportOf({ stepShaper: report }), report);
    });

    test('the old key only', () => {
        assert.deepEqual(stepShaperReportOf({ nativeShaping: old }), old);
    });

    test('the new key wins when both are present', () => {
        assert.deepEqual(stepShaperReportOf({ stepShaper: report, nativeShaping: old }), report);
    });

    test('no report gives undefined', () => {
        assert.equal(stepShaperReportOf({ model: 'Bengle' }), undefined);
        assert.equal(stepShaperReportOf(undefined), undefined);
    });
});

describe('a block is written under both keys, so that either app reads it', () => {
    test('a profile from the new app gets both keys', () => {
        const next = withStepShaperBlock({ title: 'x', step_shaper: NEW_BLOCK }, OLD_BLOCK);
        assert.deepEqual(next, { title: 'x', step_shaper: OLD_BLOCK, native_shaping: OLD_BLOCK });
    });

    test('a profile from an older app gets both keys', () => {
        const next = withStepShaperBlock({ title: 'x', native_shaping: OLD_BLOCK }, NEW_BLOCK);
        assert.deepEqual(next, { title: 'x', step_shaper: NEW_BLOCK, native_shaping: NEW_BLOCK });
    });

    test('a profile with no block gets both keys', () => {
        const next = withStepShaperBlock({ title: 'x' }, NEW_BLOCK);
        assert.deepEqual(next, { title: 'x', step_shaper: NEW_BLOCK, native_shaping: NEW_BLOCK });
        assert.deepEqual(withStepShaperBlock(null, NEW_BLOCK), { step_shaper: NEW_BLOCK, native_shaping: NEW_BLOCK });
    });

    test('a block set to null removes every key', () => {
        const next = withStepShaperBlock({ title: 'x', step_shaper: NEW_BLOCK, native_shaping: NEW_BLOCK }, null);
        assert.deepEqual(next, { title: 'x' });
    });

    test('the profile given is not changed', () => {
        const profile = Object.freeze({ title: 'x', native_shaping: OLD_BLOCK });
        withStepShaperBlock(profile, NEW_BLOCK);
        assert.deepEqual(profile, { title: 'x', native_shaping: OLD_BLOCK });
    });
});

describe('the profile sent to the app', () => {
    test('a block under the new key is sent under both keys', () => {
        const sent = sanitizeProfileForRea({ title: 'x', steps: [], step_shaper: NEW_BLOCK });
        assert.deepEqual(sent.step_shaper, NEW_BLOCK);
        assert.deepEqual(sent.native_shaping, NEW_BLOCK);
    });

    test('a block under the old key is sent under both keys', () => {
        const sent = sanitizeProfileForRea({ title: 'x', steps: [], native_shaping: OLD_BLOCK });
        assert.deepEqual(sent.step_shaper, OLD_BLOCK);
        assert.deepEqual(sent.native_shaping, OLD_BLOCK);
    });

    test('a null block is sent as null under both keys', () => {
        for (const key of ['step_shaper', 'native_shaping']) {
            const sent = sanitizeProfileForRea({ title: 'x', steps: [], [key]: null });
            assert.equal(sent.step_shaper, null, key);
            assert.equal(sent.native_shaping, null, key);
        }
    });

    test('a profile with no block is sent with neither key', () => {
        const sent = sanitizeProfileForRea({ title: 'x', steps: [] });
        assert.equal(Object.hasOwn(sent, 'step_shaper'), false);
        assert.equal(Object.hasOwn(sent, 'native_shaping'), false);
    });

    test('when both keys differ, both carry the block of the new key', () => {
        const sent = sanitizeProfileForRea({
            title: 'x', steps: [], step_shaper: NEW_BLOCK, native_shaping: OLD_BLOCK,
        });
        assert.deepEqual(sent.step_shaper, NEW_BLOCK);
        assert.deepEqual(sent.native_shaping, NEW_BLOCK);
    });

    test('a retired block is sent under neither key', () => {
        for (const key of ['step_shaper', 'native_shaping']) {
            const sent = sanitizeProfileForRea({ title: 'x', steps: [], [key]: RETIRED });
            assert.equal(Object.hasOwn(sent, 'step_shaper'), false, key);
            assert.equal(Object.hasOwn(sent, 'native_shaping'), false, key);
        }
        const both = sanitizeProfileForRea({ title: 'x', steps: [], step_shaper: RETIRED, native_shaping: RETIRED });
        assert.equal(Object.hasOwn(both, 'step_shaper'), false);
        assert.equal(Object.hasOwn(both, 'native_shaping'), false);
    });
});

describe('two profile bodies compare the block once, by its value', () => {
    const BODY = Object.freeze({ title: 'P', steps: [{ pump: 'flow', flow: 2 }] });

    test('the block under either key or both keys is the same block', () => {
        const forms = [
            { ...BODY, step_shaper: NEW_BLOCK },
            { ...BODY, native_shaping: NEW_BLOCK },
            { ...BODY, step_shaper: NEW_BLOCK, native_shaping: NEW_BLOCK },
        ];
        for (const a of forms) for (const b of forms) assert.equal(sameProfileBody(a, b), true);
    });

    test('the new key decides when both keys are present', () => {
        assert.equal(sameProfileBody(
            { ...BODY, step_shaper: NEW_BLOCK, native_shaping: OLD_BLOCK }, { ...BODY, native_shaping: NEW_BLOCK },
        ), true);
    });

    test('another block, a missing block and a null block each differ', () => {
        const shaped = { ...BODY, step_shaper: NEW_BLOCK };
        assert.equal(sameProfileBody(shaped, { ...BODY, step_shaper: OLD_BLOCK }), false);
        assert.equal(sameProfileBody(shaped, { ...BODY }), false);
        assert.equal(sameProfileBody({ ...BODY, step_shaper: null }, { ...BODY }), false);
        assert.equal(sameProfileBody({ ...BODY, step_shaper: null }, { ...BODY, native_shaping: null }), true);
    });

    test('the rest of the body still counts', () => {
        assert.equal(sameProfileBody(
            { ...BODY, step_shaper: NEW_BLOCK }, { ...BODY, title: 'Q', step_shaper: NEW_BLOCK },
        ), false);
        assert.equal(sameProfileBody({ ...BODY, extra: 1 }, { ...BODY }), false);
        assert.equal(sameProfileBody(BODY, null), false);
        assert.equal(sameProfileBody(null, null), true);
    });
});
