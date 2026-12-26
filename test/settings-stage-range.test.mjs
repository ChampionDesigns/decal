import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { limitsFor } from '../src/lib/machine-limits.js';
import { MACHINE_FALLBACKS } from '../src/lib/settings-defaults.js';
import { TEMP_UNIT_KEY } from '../src/lib/temperature.js';

function memoryBackend() {
    const data = new Map();
    return {
        data,
        async get(key) { return data.get(key); },
        async set(key, value) { data.set(key, value); return true; },
        async remove(key) { data.delete(key); return true; },
    };
}

const STEAM_OFF = Object.freeze({
    steamTargetTemperature: 0, steamFlow: 1.2, hotWaterFlow: 6, tankTemp: 0,
    cupWarmerTemperature: 0, steamPurgeMode: 0,
});

async function opened({ machineClass = 'de1', leaf = 'machine-steam', served = STEAM_OFF,
    remembered = {}, unit = null } = {}) {
    const backends = {
        [LAYERS.local]: memoryBackend(),
        [LAYERS.session]: memoryBackend(),
        [LAYERS.kv]: memoryBackend(),
        [LAYERS.kvNumpad]: memoryBackend(),
    };
    const storage = createStorageRouter({ backends });
    for (const [key, value] of Object.entries(remembered)) await storage.set(key, value);
    const settings = createSettingsStore({ storage, capabilities: { capability: () => 'present' } });
    const written = [];
    const model = createSettingsLeafModel({
        settings,
        machine: {
            read: async () => ({ ...served }),
            write: async (patch) => { written.push(patch); return true; },
        },
        limits: limitsFor(machineClass),
        machineClass,
    });
    if (unit) {
        await settings.load(TEMP_UNIT_KEY);
        await settings.set(TEMP_UNIT_KEY, unit);
    }
    await model.load(leaf);
    return { model, written, leaf, settings };
}

const rowOf = (rig, id) => rig.model.allRows(rig.leaf).find((view) => view.id === id).row;

async function turnSteamOn(rig) {
    return rig.model.set(rowOf(rig, 'machine-steam-enabled'), true);
}

describe('the Steam switch stages only a temperature inside the machine range', () => {
    test('a remembered 175 on a DE1 is not used; the machine default 160 is staged', async () => {
        const rig = await opened({ remembered: { steamTempWhenOn: 175 } });
        assert.equal(limitsFor('de1').steamTemp.max, 160);
        const result = await turnSteamOn(rig);
        assert.equal(result.ok, true);
        assert.equal(rig.model.pendingPatch.steamTargetTemperature, MACHINE_FALLBACKS.steamTargetTemperature);
        await rig.model.commit();
        assert.deepEqual(rig.written, [{ steamTargetTemperature: 160 }]);
    });

    test('the same holds with Fahrenheit shown: the check is in machine units', async () => {
        const rig = await opened({ remembered: { steamTempWhenOn: 175 }, unit: 'F' });
        await turnSteamOn(rig);
        assert.equal(rig.model.pendingPatch.steamTargetTemperature, 160);
    });

    test('a remembered value inside the range is used as it is, also with Fahrenheit shown', async () => {
        for (const unit of [null, 'F']) {
            const rig = await opened({ remembered: { steamTempWhenOn: 150 }, unit });
            await turnSteamOn(rig);
            assert.equal(rig.model.pendingPatch.steamTargetTemperature, 150);
        }
    });

    test('the range is the range of the current machine', async () => {
        const bengle = await opened({ machineClass: 'bengle', remembered: { steamTempWhenOn: 165 } });
        await turnSteamOn(bengle);
        assert.equal(bengle.model.pendingPatch.steamTargetTemperature, 165);

        const de1 = await opened({ machineClass: 'de1', remembered: { steamTempWhenOn: 165 } });
        await turnSteamOn(de1);
        assert.equal(de1.model.pendingPatch.steamTargetTemperature, 160);
    });

    test('a remembered value below the steam floor is not used', async () => {
        const rig = await opened({ remembered: { steamTempWhenOn: 100 } });
        await turnSteamOn(rig);
        assert.equal(rig.model.pendingPatch.steamTargetTemperature, 160);
    });

    test('a zero or negative remembered value is never an on target', async () => {
        for (const remembered of [0, -5]) {
            const rig = await opened({ remembered: { steamTempWhenOn: remembered } });
            await turnSteamOn(rig);
            assert.equal(rig.model.pendingPatch.steamTargetTemperature, 160);
        }
    });

    test('turning the switch off still stages zero, also where zero is below the range', async () => {
        const steam = await opened({ served: { ...STEAM_OFF, steamTargetTemperature: 150 } });
        await steam.model.set(rowOf(steam, 'machine-steam-enabled'), false);
        assert.equal(steam.model.pendingPatch.steamTargetTemperature, 0);

        const warmer = await opened({
            leaf: 'accessories-cup-warmer',
            served: { ...STEAM_OFF, cupWarmerTemperature: 60 },
        });
        assert.equal(limitsFor('de1').cupWarmerTarget.min, 40);
        await warmer.model.set(rowOf(warmer, 'accessories-cup-warmer-enabled'), false);
        assert.equal(warmer.model.pendingPatch.cupWarmerTemperature, 0);
    });

    test('the tank preheat switch skips a remembered value above its range', async () => {
        const rig = await opened({ leaf: 'machine-water-tank', remembered: { tankTempWhenOn: 75 } });
        assert.equal(limitsFor('de1').tankTemp.max, 60);
        await rig.model.set(rowOf(rig, 'machine-water-tank-preheat'), true);
        assert.equal(rig.model.pendingPatch.tankTemp, MACHINE_FALLBACKS.tankTemp);
    });
});

describe('a value outside the row range is refused, not clamped', () => {
    test('the steam temperature row refuses 165 on a DE1 and stages nothing', async () => {
        const rig = await opened({ served: { ...STEAM_OFF, steamTargetTemperature: 150 } });
        const result = await rig.model.set(rowOf(rig, 'machine-steam-temp'), 165);
        assert.equal(result.ok, false);
        assert.equal(result.staged, false);
        assert.equal(result.reason, 'out of range');
        assert.equal(rig.model.changeCount, 0);
        assert.deepEqual(rig.model.pendingPatch, {});
    });

    test('the steam temperature row refuses a value in the hole below the floor', async () => {
        const rig = await opened({ served: { ...STEAM_OFF, steamTargetTemperature: 150 } });
        const result = await rig.model.set(rowOf(rig, 'machine-steam-temp'), 100);
        assert.equal(result.reason, 'out of range');
        assert.deepEqual(rig.model.pendingPatch, {});
    });

    test('with Fahrenheit shown, the check uses the converted value', async () => {
        const rig = await opened({ served: { ...STEAM_OFF, steamTargetTemperature: 150 }, unit: 'F' });
        const over = await rig.model.set(rowOf(rig, 'machine-steam-temp'), 330);
        assert.equal(over.reason, 'out of range');
        assert.deepEqual(rig.model.pendingPatch, {});
        const top = await rig.model.set(rowOf(rig, 'machine-steam-temp'), 320);
        assert.equal(top.ok, true);
        assert.ok(Math.abs(rig.model.pendingPatch.steamTargetTemperature - 160) < 1e-6);
    });

    test('hot water flow refuses 9 and 1.9 mL/s, and stages 8', async () => {
        const rig = await opened({ leaf: 'machine-hot-water' });
        const row = rowOf(rig, 'machine-hot-water-flow');
        for (const value of [9, 1.9]) {
            const result = await rig.model.set(row, value);
            assert.equal(result.ok, false);
            assert.equal(result.reason, 'out of range');
        }
        assert.deepEqual(rig.model.pendingPatch, {});
        const result = await rig.model.set(row, 8);
        assert.equal(result.ok, true);
        assert.equal(rig.model.pendingPatch.hotWaterFlow, 8);
    });

    test('a refused value is not written by Save', async () => {
        const rig = await opened({ leaf: 'machine-hot-water' });
        await rig.model.set(rowOf(rig, 'machine-hot-water-flow'), 12);
        await rig.model.commit();
        assert.deepEqual(rig.written, []);
    });
});

describe('the edges of a range and the other paths that stage a number', () => {
    test('the steam temperature row still accepts 0 as off and the floor 135', async () => {
        const rig = await opened({ served: { ...STEAM_OFF, steamTargetTemperature: 150 } });
        const row = rowOf(rig, 'machine-steam-temp');
        assert.equal((await rig.model.set(row, 135)).ok, true);
        assert.equal(rig.model.pendingPatch.steamTargetTemperature, 135);
        assert.equal((await rig.model.set(row, 0)).ok, true);
        assert.equal(rig.model.pendingPatch.steamTargetTemperature, 0);
    });

    test('the cup warmer switch skips a held target above its range', async () => {
        const rig = await opened({
            leaf: 'accessories-cup-warmer',
            served: { ...STEAM_OFF, cupWarmerTemperature: 0, cupWarmerHeldTarget: 75 },
        });
        assert.equal(limitsFor('de1').cupWarmerTarget.max, 70);
        await rig.model.set(rowOf(rig, 'accessories-cup-warmer-enabled'), true);
        assert.equal(rig.model.pendingPatch.cupWarmerTemperature, 60);
    });

    test('with no machine class, no steam temperature is staged, because no steam range is known', async () => {
        assert.equal(Object.hasOwn(limitsFor(null), 'steamTemp'), false);
        const rig = await opened({ machineClass: null, remembered: { steamTempWhenOn: 175 } });
        const on = await turnSteamOn(rig);
        assert.equal(on.ok, false);
        assert.deepEqual(rig.model.pendingPatch, {});
        const typed = await rig.model.set(rowOf(rig, 'machine-steam-temp'), 175);
        assert.equal(typed.ok, false);
        assert.equal(typed.reason, 'no range');
        assert.deepEqual(rig.model.pendingPatch, {});
    });

    test('the steam stop Time option does not restore a held duration above its range', async () => {
        const rig = await opened({
            served: { ...STEAM_OFF, steamTargetTemperature: 150, steamDuration: 200, milkStopTemp: 0 },
        });
        assert.equal(limitsFor('de1').steamDuration.max, 120);
        await rig.model.set(rowOf(rig, 'machine-steam-stop'), 'time');
        assert.equal(rig.model.pendingPatch.steamDuration, MACHINE_FALLBACKS.steamDuration);
    });
});

describe('with Fahrenheit shown, one press moves one whole degree Celsius', () => {
    const pressed = async ({ leaf, id, field, from, direction }) => {
        const rig = await opened({ leaf, served: { ...STEAM_OFF, [field]: from }, unit: 'F' });
        const view = rig.model.allRows(leaf).find((candidate) => candidate.id === id);
        const result = await rig.model.set(view.row, view.bounds.next(view.value, direction));
        assert.equal(result.ok, true);
        return rig.model.pendingPatch[field];
    };
    const FAN = { leaf: 'calibration-hardware', id: 'calibration-fan-threshold', field: 'fan' };
    const TANK = { leaf: 'machine-water-tank', id: 'machine-water-tank-temp', field: 'tankTemp' };

    test('one + press on the fan threshold stages the next degree from every value', async () => {
        for (let from = 0; from <= 49; from += 1) {
            assert.equal(await pressed({ ...FAN, from, direction: 1 }), from + 1, `from ${from}`);
        }
    });

    test('one - press on the fan threshold stages the degree before from every value', async () => {
        for (let from = 1; from <= 50; from += 1) {
            assert.equal(await pressed({ ...FAN, from, direction: -1 }), from - 1, `from ${from}`);
        }
    });

    test('the tank temperature moves by one degree in the same way', async () => {
        assert.equal(await pressed({ ...TANK, from: 21, direction: 1 }), 22);
        assert.equal(await pressed({ ...TANK, from: 21, direction: -1 }), 20);
    });

    test('a second press starts from the degree that the first press staged', async () => {
        const rig = await opened({ leaf: FAN.leaf, served: { ...STEAM_OFF, fan: 0 }, unit: 'F' });
        const press = async (direction) => {
            const view = rig.model.allRows(FAN.leaf).find((candidate) => candidate.id === FAN.id);
            await rig.model.set(view.row, view.bounds.next(view.value, direction));
            return rig.model.pendingPatch.fan;
        };
        for (let to = 1; to <= 50; to += 1) assert.equal(await press(1), to);
        for (let to = 49; to >= 1; to -= 1) assert.equal(await press(-1), to);
        assert.equal(await press(-1), undefined);
        assert.deepEqual(rig.model.pendingPatch, {});
    });
});
