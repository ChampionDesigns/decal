import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { SETTINGS_ROWS } from '../src/lib/settings-leaves.js';
import { limitsFor } from '../src/lib/machine-limits.js';
import { createSteamHeaterSwitch } from '../src/stores/steam-heater-switch.js';

function recordingBackend() {
    const data = new Map();
    const writes = [];
    return {
        data,
        writes,
        async get(key) { return data.get(key); },
        async set(key, value) { writes.push({ key, value }); data.set(key, value); },
        async remove(key) { writes.push({ key, value: null }); data.delete(key); },
    };
}

function harness({ steam = 150, refuse = false, machineClass = 'de1' } = {}) {
    const kv = recordingBackend();
    const storage = createStorageRouter({
        backends: {
            [LAYERS.local]: recordingBackend(),
            [LAYERS.session]: recordingBackend(),
            [LAYERS.kv]: kv,
            [LAYERS.kvNumpad]: recordingBackend(),
        },
    });
    const settings = createSettingsStore({ storage, capabilities: { capability: () => 'present' } });
    const document_ = { steamTargetTemperature: steam, steamFlow: 1.2, steamDuration: 45 };
    const written = [];
    const machine = {
        read: async () => ({ ...document_ }),
        write: async (patch) => {
            written.push({ ...patch });
            if (refuse) return false;
            Object.assign(document_, patch);
            return true;
        },
    };
    const limits = limitsFor(machineClass);
    const heater = createSteamHeaterSwitch({ settings, machine, limits, machineClass });
    return { kv, settings, machine, limits, heater, written, document_ };
}

describe('the descale page turns the steam heater off and on through the steam switch', () => {
    for (const machineClass of ['de1', 'bengle']) {
        describe(`on a ${machineClass}`, () => {
            test('off writes a zero target and keeps the temperature to come back to', async () => {
                const h = harness({ machineClass });
                assert.equal(await h.heater.turnOffIfOn(), 'off');
                assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }]);
                assert.deepEqual(h.kv.writes.filter((w) => w.key === 'steamTempWhenOn'),
                    [{ key: 'steamTempWhenOn', value: 150 }]);
            });

            test('on writes the kept temperature back', async () => {
                const h = harness({ steam: 135, machineClass });
                await h.heater.turnOffIfOn();
                assert.equal(await h.heater.turnOn(), true);
                assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }, { steamTargetTemperature: 135 }]);
                assert.equal(h.document_.steamTargetTemperature, 135);
            });

            test('a heater that is off is not written', async () => {
                const h = harness({ steam: 0, machineClass });
                assert.equal(await h.heater.turnOffIfOn(), 'already off');
                assert.deepEqual(h.written, []);
                assert.deepEqual(h.kv.writes, []);
            });
        });
    }

    test('a refused off write says so', async () => {
        const h = harness({ refuse: true });
        assert.equal(await h.heater.turnOffIfOn(), 'failed');
    });

    test('the same steam switch row as the Steam page, with the same remembered key', () => {
        const row = SETTINGS_ROWS.find((r) => r.id === 'machine-steam-enabled');
        assert.equal(row.zeroSwitch, 'steamTempWhenOn');
        assert.equal(row.field, 'steamTargetTemperature');
    });

    test('an unsaved edit on the Settings screen is not saved with it', async () => {
        const h = harness();
        const shared = createSettingsLeafModel({
            settings: h.settings, machine: h.machine, limits: h.limits, machineClass: 'de1',
        });
        await shared.load('machine-steam');
        const flow = SETTINGS_ROWS.find((r) => r.id === 'machine-steam-flow');
        const staged = await shared.set(flow, 2.5);
        assert.equal(staged.ok, true);
        await h.heater.turnOffIfOn();
        await h.heater.turnOn();
        assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }, { steamTargetTemperature: 150 }],
            'only the steam target is written');
        assert.equal(shared.hasPendingWrites, true, 'the edit is still waiting for Save');
    });

    test('no machine port gives no switch', () => {
        const h = harness();
        assert.equal(createSteamHeaterSwitch({ settings: h.settings, machine: null }), null);
    });
});
