import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FIRMWARE_DEFAULT_BLOCK } from '../src/lib/step-shaper-defaults.js';
import { FIRMWARE_DEFAULT_SETTINGS, settingsFromStepShaper } from '../src/lib/shot-model.js';
import { STEP_SHAPER_ABSENT_VALUES, checkStepShaper } from '../src/lib/step-shaper-rules.js';

const ROW_71 = '02 08 23 2d 55 0a c8 0f b9 14 5a 19 4a 28 44 41 3a 5a 30 77 26 28 1e 00 00 00 00 00';

const MODE_CODE = Object.freeze({ both: 0, rise: 1, fall: 2 });

function blockBytes(block) {
    const bytes = new Array(28).fill(0);
    const tau = (s) => Math.round(s * 50);
    bytes[0] = block.version;
    bytes[1] = (MODE_CODE[block.flow_mode] << 6) | (MODE_CODE[block.pressure_mode] << 4) | block.pump_curve.length;
    bytes[2] = tau(block.flow_tau);
    bytes[3] = tau(block.pressure_tau);
    bytes[4] = tau(block.pressure_ramp_tau);
    block.pump_curve.forEach((pt, i) => {
        bytes[5 + i * 2] = Math.round(pt.pressure * 10);
        bytes[6 + i * 2] = Math.round(pt.flow * 10);
    });
    bytes[21] = tau(block.pressure_filter_tau);
    bytes[22] = tau(block.flow_ramp_tau);
    return bytes.map((b) => b.toString(16).padStart(2, '0')).join(' ');
}

const ZERO = Object.freeze({
    curve: null, fTau: 0, fMode: 'both', pTau: 0, pMode: 'both', pRamp: 0, fRamp: 0, pFilt: 0,
});

test('the firmware default block holds the values of the firmware build', () => {
    assert.deepEqual(FIRMWARE_DEFAULT_BLOCK, {
        version: 2,
        pump_curve: [
            { pressure: 1.0, flow: 20.0 }, { pressure: 1.5, flow: 18.5 }, { pressure: 2.0, flow: 9.0 },
            { pressure: 2.5, flow: 7.4 }, { pressure: 4.0, flow: 6.8 }, { pressure: 6.5, flow: 5.8 },
            { pressure: 9.0, flow: 4.8 }, { pressure: 11.9, flow: 3.8 },
        ],
        flow_tau: 0.7,
        flow_mode: 'both',
        pressure_tau: 0.9,
        pressure_mode: 'both',
        pressure_filter_tau: 0.8,
        pressure_ramp_tau: 1.7,
        flow_ramp_tau: 0.6,
    });
});

test('the firmware default block encodes to the 28 bytes the firmware holds', () => {
    assert.equal(blockBytes(FIRMWARE_DEFAULT_BLOCK), ROW_71);
});

test('the firmware default block and its points are frozen', () => {
    assert.ok(Object.isFrozen(FIRMWARE_DEFAULT_BLOCK));
    assert.ok(Object.isFrozen(FIRMWARE_DEFAULT_BLOCK.pump_curve));
    for (const pt of FIRMWARE_DEFAULT_BLOCK.pump_curve) assert.ok(Object.isFrozen(pt));
    assert.ok(Object.isFrozen(FIRMWARE_DEFAULT_SETTINGS));
    assert.ok(Object.isFrozen(FIRMWARE_DEFAULT_SETTINGS.curve));
    for (const pair of FIRMWARE_DEFAULT_SETTINGS.curve) assert.ok(Object.isFrozen(pair));
});

test('the rules accept the firmware default block and give it back unchanged', () => {
    const r = checkStepShaper(FIRMWARE_DEFAULT_BLOCK);
    assert.equal(r.ok, true, JSON.stringify(r.errors));
    assert.deepEqual(r.block, FIRMWARE_DEFAULT_BLOCK);
});

test('the model settings with no block are the firmware values', () => {
    assert.deepEqual({ ...FIRMWARE_DEFAULT_SETTINGS }, {
        curve: [[1, 20], [1.5, 18.5], [2, 9], [2.5, 7.4], [4, 6.8], [6.5, 5.8], [9, 4.8], [11.9, 3.8]],
        fTau: 0.7,
        fMode: 'both',
        pTau: 0.9,
        pMode: 'both',
        pRamp: 1.7,
        fRamp: 0.6,
        pFilt: 0.8,
    });
    for (const none of [undefined, null, [], 'x', 3]) {
        assert.deepEqual(settingsFromStepShaper(none), { ...FIRMWARE_DEFAULT_SETTINGS }, JSON.stringify(none));
    }
    assert.deepEqual(settingsFromStepShaper(FIRMWARE_DEFAULT_BLOCK), { ...FIRMWARE_DEFAULT_SETTINGS });
});

test('an empty block runs plain steps, not the firmware values', () => {
    assert.deepEqual(settingsFromStepShaper({}), ZERO);
    assert.deepEqual(settingsFromStepShaper({ version: 2 }), ZERO);
});

test('an absent key inside a block runs 0 s and both, never the firmware value', () => {
    const onlyCurve = settingsFromStepShaper({ version: 2, pump_curve: FIRMWARE_DEFAULT_BLOCK.pump_curve });
    assert.deepEqual(onlyCurve, { ...ZERO, curve: FIRMWARE_DEFAULT_SETTINGS.curve.map((pair) => [...pair]) });
    const onlyFlow = settingsFromStepShaper({ version: 2, flow_tau: 0.4, flow_mode: 'rise' });
    assert.deepEqual(onlyFlow, { ...ZERO, fTau: 0.4, fMode: 'rise' });
    const nulls = settingsFromStepShaper({ version: 2, pressure_tau: null, pressure_filter_tau: null, pressure_mode: null });
    assert.deepEqual(nulls, ZERO);
});

test('the rules take 0 s and both for an absent key, as the lab app does', () => {
    assert.deepEqual({ ...STEP_SHAPER_ABSENT_VALUES, pump_curve: [] }, {
        version: 2, pump_curve: [], flow_tau: 0, flow_mode: 'both', pressure_tau: 0, pressure_mode: 'both',
        pressure_filter_tau: 0, pressure_ramp_tau: 0, flow_ramp_tau: 0,
    });
    const r = checkStepShaper({ version: 2, flow_tau: 0.4 });
    assert.equal(r.ok, true);
    assert.deepEqual(r.block, { ...STEP_SHAPER_ABSENT_VALUES, pump_curve: [], flow_tau: 0.4 });
});
