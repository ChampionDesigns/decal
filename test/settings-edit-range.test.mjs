import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { limitsFor } from '../src/lib/machine-limits.js';
import { TEMP_UNIT_KEY } from '../src/lib/temperature.js';

const OUTSIDE = 'The machine holds a value outside the range this skin edits. The first step moves it into the range.';

function memoryBackend(seed = {}) {
    const data = new Map(Object.entries(seed));
    return {
        data,
        async get(key) { return data.get(key); },
        async set(key, value) { data.set(key, value); },
        async remove(key) { data.delete(key); },
    };
}

function harness(served, { kvSeed = {}, localSeed = {} } = {}) {
    const backends = {
        [LAYERS.local]: memoryBackend(localSeed),
        [LAYERS.session]: memoryBackend(),
        [LAYERS.kv]: memoryBackend(kvSeed),
        [LAYERS.kvNumpad]: memoryBackend(),
    };
    const storage = createStorageRouter({ backends });
    const settings = createSettingsStore({ storage, capabilities: {
        capability: () => 'present', sensorCapability: () => ({ capability: 'present' }),
    } });
    const written = [];
    const machine = {
        read: async () => ({ ...served }),
        write: async (patch) => { written.push(patch); return true; },
    };
    const model = createSettingsLeafModel({
        settings, machine, limits: limitsFor('bengle'), machineClass: null,
    });
    return { settings, model, written };
}

const rowById = (model, leaf, id) => model.allRows(leaf).find((view) => view.id === id);

describe('edit ranges stay as declared', () => {
    test('the hot water flow and heater idle ranges are unchanged', () => {
        for (const machineClass of ['bengle', 'de1', null]) {
            const limits = limitsFor(machineClass);
            assert.deepEqual({ ...limits.hotWaterFlow }, { min: 2, max: 8, step: 0.1, unit: 'mL/s' });
            assert.deepEqual({ ...limits.heaterIdleTemp }, { min: 0, max: 95, step: 1, unit: '°C' });
        }
    });
});

describe('a held value outside the edit range is flagged', () => {
    test('hot water flow at 10 mL/s is flagged with a note, and one step down clears it', async () => {
        const { model } = harness({ hotWaterFlow: 10 });
        await model.load('machine-hot-water');
        const view = rowById(model, 'machine-hot-water', 'machine-hot-water-flow');
        assert.equal(view.value, 10);
        assert.equal(view.outOfRange, true);
        assert.ok(view.notes.includes(OUTSIDE));
        assert.equal(view.hint, '2–8 mL/s');

        await model.set(view.row, view.bounds.next(view.value, -1));
        const after = rowById(model, 'machine-hot-water', 'machine-hot-water-flow');
        assert.equal(after.value, 8);
        assert.equal(after.outOfRange, false);
        assert.ok(!after.notes.includes(OUTSIDE));
    });

    test('heater idle at 98 °C is flagged with a note', async () => {
        const { model } = harness({ heaterIdleTemp: 98 });
        await model.load('machine-advanced');
        const view = rowById(model, 'machine-advanced', 'machine-advanced-heater-idle-temp');
        assert.equal(view.value, 98);
        assert.equal(view.outOfRange, true);
        assert.ok(view.notes.includes(OUTSIDE));
    });

    test('heater idle at 98 °C is flagged when the display is in °F', async () => {
        const { model, settings } = harness({ heaterIdleTemp: 98 });
        await settings.set(TEMP_UNIT_KEY, 'F');
        await model.load('machine-advanced');
        const view = rowById(model, 'machine-advanced', 'machine-advanced-heater-idle-temp');
        assert.equal(view.outOfRange, true);
    });

    test('a disabled row that holds its off value of 0 is not flagged', async () => {
        const { model } = harness({
            steamTargetTemperature: 150, steamDuration: 40, milkStopTemp: 0,
        });
        await model.load('machine-steam');
        const milk = rowById(model, 'machine-steam', 'machine-steam-milk-target');
        assert.equal(milk.inert, true);
        assert.equal(milk.outOfRange, false);
        assert.ok(!milk.notes.includes(OUTSIDE));

        const armed = harness({ steamTargetTemperature: 150, steamDuration: 0, milkStopTemp: 60 });
        await armed.model.load('machine-steam');
        const duration = rowById(armed.model, 'machine-steam', 'machine-steam-duration');
        assert.equal(duration.inert, true);
        assert.equal(duration.outOfRange, false);
    });

    test('values inside the range, at its ends, and not yet read are not flagged', async () => {
        for (const [flow, idle] of [[2, 0], [8, 95], [5.5, 90]]) {
            const { model } = harness({ hotWaterFlow: flow, heaterIdleTemp: idle });
            await model.load('machine-hot-water');
            await model.load('machine-advanced');
            const water = rowById(model, 'machine-hot-water', 'machine-hot-water-flow');
            const heater = rowById(model, 'machine-advanced', 'machine-advanced-heater-idle-temp');
            assert.equal(water.outOfRange, false, `flow ${flow}`);
            assert.equal(heater.outOfRange, false, `idle ${idle}`);
            assert.ok(!water.notes.includes(OUTSIDE));
        }
        const { model } = harness({});
        await model.load('machine-hot-water');
        assert.equal(rowById(model, 'machine-hot-water', 'machine-hot-water-flow').outOfRange, false);
    });
});
