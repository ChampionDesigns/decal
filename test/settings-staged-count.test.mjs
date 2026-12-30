import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { limitsFor } from '../src/lib/machine-limits.js';
import { MACHINE_FALLBACKS, MACHINE_RESTORE_DEFAULTS } from '../src/lib/settings-defaults.js';

function memoryBackend() {
    const data = new Map();
    return {
        async get(key) { return data.get(key); },
        async set(key, value) { data.set(key, value); },
        async remove(key) { data.delete(key); },
    };
}

const STEAM = Object.freeze({
    steamTargetTemperature: 150, steamFlow: 1.2, steamDuration: 40, milkStopTemp: 0,
});

async function opened(served = STEAM, leaf = 'machine-steam', unit = null, stored = {}) {
    const backends = {
        [LAYERS.local]: memoryBackend(),
        [LAYERS.session]: memoryBackend(),
        [LAYERS.kv]: memoryBackend(),
        [LAYERS.kvNumpad]: memoryBackend(),
    };
    const storage = createStorageRouter({ backends });
    const settings = createSettingsStore({ storage, capabilities: {
        capability: () => 'present', sensorCapability: () => ({ capability: 'present' }),
    } });
    if (unit) await settings.set('tempUnit', unit);
    for (const [key, value] of Object.entries(stored)) await settings.set(key, value);
    const written = [];
    const machine = {
        read: async () => ({ ...served }),
        write: async (patch) => { written.push(patch); return true; },
    };
    const model = createSettingsLeafModel({
        settings, machine, limits: limitsFor('bengle'), machineClass: null,
    });
    await model.load(leaf);
    return { model, written };
}

const rowById = (model, leaf, id) => model.allRows(leaf).find((view) => view.id === id);
const marked = (model, leaf) => model.rows(leaf).filter((view) => view.staged).map((view) => view.id);

describe('the staged marks and the Save count agree', () => {
    test('a temperature step marks the temperature row alone and counts one', async () => {
        const { model } = await opened();
        const temp = rowById(model, 'machine-steam', 'machine-steam-temp');
        await model.set(temp.row, temp.bounds.next(temp.value, 1));
        assert.equal(model.changeCount, 1);
        assert.deepEqual(marked(model, 'machine-steam'), ['machine-steam-temp']);
    });

    test('the steam switch off marks the switch row alone and counts one', async () => {
        const { model } = await opened();
        const power = rowById(model, 'machine-steam', 'machine-steam-enabled');
        await model.set(power.row, false);
        assert.equal(model.changeCount, 1);
        assert.deepEqual(marked(model, 'machine-steam'), ['machine-steam-enabled']);
    });

    test('a step up and back down to the read value stages nothing', async () => {
        const { model } = await opened();
        const temp = rowById(model, 'machine-steam', 'machine-steam-temp');
        await model.set(temp.row, temp.bounds.next(temp.value, 1));
        const up = rowById(model, 'machine-steam', 'machine-steam-temp');
        await model.set(up.row, up.bounds.next(up.value, -1));
        assert.equal(model.changeCount, 0);
        assert.equal(model.hasPendingWrites, false);
        assert.deepEqual(marked(model, 'machine-steam'), []);
    });

    test('the steam switch off and on again stages nothing', async () => {
        const { model } = await opened();
        const power = rowById(model, 'machine-steam', 'machine-steam-enabled');
        await model.set(power.row, false);
        await model.set(power.row, true);
        assert.equal(rowById(model, 'machine-steam', 'machine-steam-temp').value, 150);
        assert.equal(model.changeCount, 0);
        assert.equal(model.hasPendingWrites, false);
        assert.deepEqual(marked(model, 'machine-steam'), []);
    });

    test('a steam stop choice marks the choice row and counts one', async () => {
        const { model } = await opened();
        const stop = rowById(model, 'machine-steam', 'machine-steam-stop');
        await model.set(stop.row, 'milk-temp');
        assert.equal(model.changeCount, 1);
        assert.deepEqual(marked(model, 'machine-steam'), ['machine-steam-stop']);
    });

    test('restore defaults on a machine that holds the defaults stages nothing', async () => {
        const held = {
            steamTargetTemperature: MACHINE_FALLBACKS.steamTargetTemperature,
            steamFlow: MACHINE_FALLBACKS.steamFlow,
            steamDuration: MACHINE_FALLBACKS.steamDuration,
            milkStopTemp: MACHINE_RESTORE_DEFAULTS.milkStopTemp,
            steamPurgeMode: MACHINE_RESTORE_DEFAULTS.steamPurgeMode,
        };
        const { model, written } = await opened(held);
        await model.restoreDefaults('machine-steam');
        assert.equal(model.changeCount, 0);
        assert.deepEqual(marked(model, 'machine-steam'), []);
        await model.commit();
        assert.deepEqual(written, []);
    });

    test('restore defaults counts each changed value once and marks as many rows', async () => {
        const { model } = await opened();
        await model.restoreDefaults('machine-steam');
        const rows = marked(model, 'machine-steam');
        assert.equal(model.changeCount, rows.length);
        assert.ok(model.changeCount > 0);
    });
});

describe('restore defaults marks the row whose shown value changes', () => {
    test('steam on at 150 marks the temperature row and not the switch', async () => {
        const { model } = await opened({
            steamTargetTemperature: 150, steamFlow: 1.2, steamDuration: 40,
            milkStopTemp: 20, steamPurgeMode: 1,
        });
        await model.restoreDefaults('machine-steam');
        const rows = marked(model, 'machine-steam');
        assert.ok(rows.includes('machine-steam-temp'));
        assert.ok(!rows.includes('machine-steam-enabled'));
        assert.equal(model.changeCount, 5);
        assert.equal(rows.length, 5);
    });

    test('steam off marks the switch row and not the temperature', async () => {
        const { model } = await opened({ ...STEAM, steamTargetTemperature: 0 });
        await model.restoreDefaults('machine-steam');
        const rows = marked(model, 'machine-steam');
        assert.ok(rows.includes('machine-steam-enabled'));
        assert.ok(!rows.includes('machine-steam-temp'));
        assert.equal(model.changeCount, rows.length);
    });

    test('a preheated tank at another temperature marks the tank temperature row', async () => {
        const { model } = await opened({ tankTemp: 30 }, 'machine-water-tank');
        await model.restoreDefaults('machine-water-tank');
        const rows = marked(model, 'machine-water-tank');
        assert.ok(rows.includes('machine-water-tank-temp'));
        assert.ok(!rows.includes('machine-water-tank-preheat'));
        assert.equal(model.changeCount, rows.length);
    });

    test('a tank with preheat off marks the preheat switch', async () => {
        const { model } = await opened({ tankTemp: 0 }, 'machine-water-tank');
        await model.restoreDefaults('machine-water-tank');
        const rows = marked(model, 'machine-water-tank');
        assert.ok(rows.includes('machine-water-tank-preheat'));
        assert.ok(!rows.includes('machine-water-tank-temp'));
    });

    test('a warm cup warmer marks the switch that turns it off', async () => {
        const { model } = await opened(
            { cupWarmerTemperature: 65, cupWarmerPreheatLead: 30 }, 'accessories-cup-warmer');
        await model.restoreDefaults('accessories-cup-warmer');
        const rows = marked(model, 'accessories-cup-warmer');
        assert.ok(rows.includes('accessories-cup-warmer-enabled'));
        assert.ok(!rows.includes('accessories-cup-warmer-target'));
        assert.equal(model.changeCount, rows.length);
    });
});

describe('restore defaults counts a remembered value it forgets', () => {
    const AT_DEFAULTS = { cupWarmerTemperature: 0, cupWarmerPreheatLead: 30 };

    test('a cup warmer at its defaults with a remembered target counts one change on the switch row', async () => {
        const { model, written } = await opened(
            AT_DEFAULTS, 'accessories-cup-warmer', null, { cupWarmerTarget: 65 });
        await model.restoreDefaults('accessories-cup-warmer');
        assert.equal(model.hasPendingWrites, true);
        assert.equal(model.changeCount, 1);
        assert.deepEqual(marked(model, 'accessories-cup-warmer'), ['accessories-cup-warmer-enabled']);
        await model.commit();
        assert.deepEqual(written, []);
        assert.equal(model.changeCount, 0);
        assert.equal(model.hasPendingWrites, false);
        assert.deepEqual(marked(model, 'accessories-cup-warmer'), []);
    });

    test('a cup warmer at its defaults with no remembered target counts nothing', async () => {
        const { model } = await opened(AT_DEFAULTS, 'accessories-cup-warmer');
        await model.restoreDefaults('accessories-cup-warmer');
        assert.equal(model.hasPendingWrites, false);
        assert.equal(model.changeCount, 0);
    });

    test('a warm cup warmer with a remembered target still counts the switch row once', async () => {
        const { model } = await opened(
            { cupWarmerTemperature: 65, cupWarmerPreheatLead: 30 }, 'accessories-cup-warmer', null,
            { cupWarmerTarget: 65 });
        await model.restoreDefaults('accessories-cup-warmer');
        assert.equal(model.changeCount, 1);
        assert.deepEqual(marked(model, 'accessories-cup-warmer'), ['accessories-cup-warmer-enabled']);
    });

    test('Cancel drops the forget and the count', async () => {
        const { model } = await opened(
            AT_DEFAULTS, 'accessories-cup-warmer', null, { cupWarmerTarget: 65 });
        await model.restoreDefaults('accessories-cup-warmer');
        assert.equal(model.discard(), 1);
        assert.equal(model.changeCount, 0);
        assert.equal(model.hasPendingWrites, false);
    });
});

describe('restore defaults writes machine units whatever the display unit', () => {
    test('in Fahrenheit the steam restore writes 160 and a milk stop of 0', async () => {
        const { model, written } = await opened({
            steamTargetTemperature: 150, steamFlow: 1.2, steamDuration: 40,
            milkStopTemp: 20, steamPurgeMode: 1,
        }, 'machine-steam', 'F');
        await model.restoreDefaults('machine-steam');
        await model.commit();
        assert.equal(written.length, 1);
        assert.equal(written[0].steamTargetTemperature, 160);
        assert.equal(written[0].milkStopTemp, 0);
    });

    test('in Fahrenheit the tank restore writes 40', async () => {
        const { model, written } = await opened({ tankTemp: 30 }, 'machine-water-tank', 'F');
        await model.restoreDefaults('machine-water-tank');
        await model.commit();
        assert.equal(written.length, 1);
        assert.equal(written[0].tankTemp, 40);
    });
});
