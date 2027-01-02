import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { MACHINE_ERRORS, MACHINE_ERROR_WORDS, machineErrorFor } from '../src/data/machine-errors.js';
import { MACHINE_SUBSTATES } from '../src/data/machine-state.generated.js';
import { readTable } from '../scripts/build-i18n.js';

const TOO_HOT = 'errorTooHotForDescale';
const POWER_CYCLE = [200, 201, 202, 208, 210, 211, 212, 213, 221, 222];

describe('the machine error table', () => {
    test('every error substate the app can send has one row', () => {
        const errors = MACHINE_SUBSTATES.filter((name) => name.startsWith('error') && name !== TOO_HOT);
        assert.equal(errors.length, 23);
        for (const name of errors) {
            assert.equal(MACHINE_ERRORS.filter((row) => row.substate === name).length, 1, name);
        }
        assert.equal(MACHINE_ERRORS.length, errors.length);
    });

    test('a refused descale start is not a machine error', () => {
        assert.ok(MACHINE_SUBSTATES.includes(TOO_HOT));
        assert.equal(machineErrorFor(TOO_HOT), null);
    });

    test('the codes run from 200 to 222 in order, one row for each', () => {
        assert.deepEqual(MACHINE_ERRORS.map((row) => row.code),
            Array.from({ length: 23 }, (_, i) => 200 + i));
    });

    test('the power cycle line is for exactly the codes that a restart can clear', () => {
        assert.deepEqual(MACHINE_ERRORS.filter((row) => row.powerCycle).map((row) => row.code), POWER_CYCLE);
        for (const row of MACHINE_ERRORS) assert.equal(typeof row.powerCycle, 'boolean', row.name);
    });

    test('each row has the firmware name, a one sentence meaning, and an action or none', () => {
        for (const row of MACHINE_ERRORS) {
            assert.match(row.name, /^Error_[A-Za-z]+$/, row.substate);
            assert.match(row.meaning, /^[A-Z].*\.$/, row.name);
            assert.ok(row.action === null || /^[A-Z].*\.$/.test(row.action), row.name);
        }
    });

    test('the rows carry the agreed words', () => {
        const by = (code) => MACHINE_ERRORS.find((row) => row.code === code);
        assert.equal(by(221).name, 'Error_PumpFault');
        assert.equal(by(221).meaning, 'The pumps do not work. No drink can start.');
        assert.equal(by(221).action, null);
        assert.equal(by(216).name, 'Error_BootFill');
        assert.equal(by(216).meaning, 'The start-up water test found no pressure. There may be no water, or a leak.');
        assert.equal(by(216).action, 'Check that the water tank is full, and look for leaks.');
        assert.equal(by(207).action, 'Update the firmware, or ask Decent support to change the switch setting.');
        assert.equal(by(217).meaning,
            'The heater has no power. The mains power is off or the power board does not answer.');
        assert.equal(by(217).action, 'Check the mains power. The error clears by itself when the power is back.');
        assert.equal(by(219).action, 'This needs a service set-up.');
        assert.equal(by(200).meaning, by(201).meaning);
        assert.equal(by(208).meaning, by(210).meaning);
    });

    test('no heat on a Bengle says what to do, and a DE1 keeps its own words', () => {
        const bengle = machineErrorFor('errorLoCurrent', 'bengle');
        assert.equal(bengle.meaning, 'The machine does not heat up.');
        assert.equal(bengle.action, 'Start a drink or wake the machine to try again.');
        assert.equal(bengle.powerCycle, false);
        assert.equal(bengle.report, true);
        const de1 = machineErrorFor('errorLoCurrent', 'de1');
        assert.equal(de1.meaning, 'There is no current when a load is on.');
        assert.equal(de1.action, null);
        assert.equal(de1.powerCycle, false);
        assert.equal(de1.report, true);
    });

    test('a DE1 row differs from the Bengle row only for codes 207, 215 and 217', () => {
        for (const row of MACHINE_ERRORS) {
            const de1 = machineErrorFor(row.substate, 'de1');
            if ([207, 215, 217].includes(row.code)) continue;
            assert.deepEqual(de1, row, row.name);
            assert.equal(row.report, row.code !== 218, row.name);
        }
        const noAc = machineErrorFor('errorNoAC', 'de1');
        assert.equal(noAc.code, 217);
        assert.equal(noAc.name, 'Error_NoAC');
        assert.equal(noAc.meaning, 'The front button is off.');
        assert.equal(noAc.action, 'Turn the front button on.');
        assert.equal(noAc.powerCycle, false);
        assert.equal(noAc.report, false);
        const dip = machineErrorFor('errorDip', 'de1');
        assert.equal(dip.code, 207);
        assert.equal(dip.meaning, 'A switch setting inside the machine holds it in the error state.');
        assert.equal(dip.action, machineErrorFor('errorDip').action);
        assert.equal(dip.powerCycle, false);
        assert.equal(dip.report, true);
    });

    test('a Bengle, and a machine not known yet, get the Bengle row', () => {
        for (const row of MACHINE_ERRORS) {
            for (const machineClass of ['bengle', null, undefined, 'somethingNew']) {
                assert.equal(machineErrorFor(row.substate, machineClass), row, `${row.name} ${machineClass}`);
            }
        }
    });

    test('a lookup finds a row by the app substate name, and nothing else', () => {
        assert.equal(machineErrorFor('errorPumpSilent').code, 222);
        for (const other of ['idle', 'pouring', '', null, undefined, 222, 'Error_PumpSilent', 'errorUnknown']) {
            assert.equal(machineErrorFor(other), null, String(other));
        }
    });

    test('every text the banner can show is a key in the string table', () => {
        const keys = new Set(readTable().entries.map((entry) => entry.key.toLowerCase()));
        const texts = [
            ...Object.values(MACHINE_ERROR_WORDS),
            ...MACHINE_ERRORS.flatMap((row) => [row.meaning, row.action]).filter(Boolean),
            ...MACHINE_ERRORS.flatMap((row) => {
                const de1 = machineErrorFor(row.substate, 'de1');
                return [de1.meaning, de1.action];
            }).filter(Boolean),
        ];
        for (const text of texts) assert.ok(keys.has(text.toLowerCase()), text);
    });
});
