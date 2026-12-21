import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { MACHINE_ERRORS, MACHINE_ERROR_WORDS, machineErrorFor } from '../src/data/machine-errors.js';
import { MACHINE_SUBSTATES } from '../src/data/machine-state.generated.js';
import { readTable } from '../scripts/build-i18n.js';

const POWER_CYCLE = [200, 201, 202, 208, 210, 211, 212, 213, 221, 222];

describe('the machine error table', () => {
    test('every error substate the app can send has one row', () => {
        const errors = MACHINE_SUBSTATES.filter((name) => name.startsWith('error'));
        assert.equal(errors.length, 23);
        for (const name of errors) {
            assert.equal(MACHINE_ERRORS.filter((row) => row.substate === name).length, 1, name);
        }
        assert.equal(MACHINE_ERRORS.length, errors.length);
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
        assert.equal(by(221).meaning, 'A pump board reported a fault.');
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
        ];
        for (const text of texts) assert.ok(keys.has(text.toLowerCase()), text);
    });
});
