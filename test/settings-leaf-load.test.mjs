import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { limitsFor } from '../src/lib/machine-limits.js';
import { TEMP_UNIT_KEY } from '../src/lib/temperature.js';

function memoryBackend(seed = {}) {
    const data = new Map(Object.entries(seed));
    return {
        async get(key) { return data.get(key); },
        async set(key, value) { data.set(key, value); },
        async remove(key) { data.delete(key); },
    };
}

function fresh(served, { kvSeed = {} } = {}) {
    const backends = {
        [LAYERS.local]: memoryBackend(),
        [LAYERS.session]: memoryBackend(),
        [LAYERS.kv]: memoryBackend(kvSeed),
        [LAYERS.kvNumpad]: memoryBackend(),
    };
    const storage = createStorageRouter({ backends });
    const settings = createSettingsStore({ storage, capabilities: { capability: () => 'present' } });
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

describe('a stored temperature unit is used on the first load', () => {
    test('a fresh model with °F stored draws the steam temperature in °F', async () => {
        const { model } = fresh({ steamTargetTemperature: 150 }, { kvSeed: { [TEMP_UNIT_KEY]: 'f' } });
        await model.load('machine-steam');
        const view = rowById(model, 'machine-steam', 'machine-steam-temp');
        assert.equal(view.bounds.unit, '°F');
        assert.equal(view.value, 302);
        assert.match(view.hint, /°F/);
    });

    test('a fresh model with nothing stored draws °C', async () => {
        const { model } = fresh({ steamTargetTemperature: 150 });
        await model.load('machine-steam');
        assert.equal(rowById(model, 'machine-steam', 'machine-steam-temp').bounds.unit, '°C');
    });
});
