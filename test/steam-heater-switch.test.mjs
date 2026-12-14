import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel } from '../src/stores/settings-leaf-model.js';
import { SETTINGS_ROWS } from '../src/lib/settings-leaves.js';
import { limitsFor } from '../src/lib/machine-limits.js';
import { createSteamHeaterSwitch } from '../src/stores/steam-heater-switch.js';
import { COOLDOWN, createSteamCooldown } from '../src/lib/descale-steam-cooldown.js';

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

function harness({
    steam = 150, refuse = false, machineClass = 'de1', readFails = false, omitTarget = false, offDelay = null,
} = {}) {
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
    if (omitTarget) delete document_.steamTargetTemperature;
    const written = [];
    const machine = {
        read: async () => {
            if (readFails) throw new Error('read failed');
            return { ...document_ };
        },
        write: async (patch) => {
            written.push({ ...patch });
            if (offDelay && patch.steamTargetTemperature === 0) await offDelay();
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

    test('a machine read that throws is a failure, not an off heater', async () => {
        const h = harness({ readFails: true });
        assert.equal(await h.heater.turnOffIfOn(), 'failed');
        assert.deepEqual(h.written, []);
    });

    test('a machine answer with no steam target is a failure, not an off heater', async () => {
        const h = harness({ omitTarget: true });
        assert.equal(await h.heater.turnOffIfOn(), 'failed');
        assert.deepEqual(h.written, []);
    });

    test('a newer claim takes over the off heater, and the older claim cannot turn it on', async () => {
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        const h = harness({ offDelay: () => gate });
        const first = h.heater.claim();
        const second = h.heater.claim();
        const firstOff = first.turnOffIfOn();
        const secondOff = second.turnOffIfOn();
        const firstOn = firstOff.then(() => first.turnOn());
        release();
        assert.equal(await firstOff, 'off');
        assert.equal(await secondOff, 'off', 'the second claim owns the heater that the first turned off');
        await firstOn;
        assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }], 'one off write and no on write');
        assert.equal(h.document_.steamTargetTemperature, 0);
        assert.equal(await second.turnOn(), true);
        assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }, { steamTargetTemperature: 150 }]);
    });

    test('a cool-down that ends during its off write leaves the heater off for the next cool-down', async () => {
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        let slow = true;
        const h = harness({ offDelay: () => (slow ? gate : null) });
        const reading = { celsius: 45 };
        const make = () => createSteamCooldown({
            heater: h.heater,
            reading: () => reading.celsius,
            setTimer: () => null,
            clearTimer: () => {},
        });
        const first = make();
        const firstDone = first.start();
        await new Promise((resolve) => setImmediate(resolve));
        first.cancel();
        first.restore();
        slow = false;
        const second = make();
        const secondDone = second.start();
        release();
        assert.equal(await firstDone, COOLDOWN.CANCELLED);
        assert.equal(await secondDone, COOLDOWN.COOL);
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }], 'one off write, and no on write while the second runs');
        assert.equal(h.document_.steamTargetTemperature, 0, 'the heater is off at COOL');
        assert.equal(second.turnedOff, true, 'the second cool-down owns the off heater');
        second.restore();
        await new Promise((resolve) => setImmediate(resolve));
        await new Promise((resolve) => setImmediate(resolve));
        assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }, { steamTargetTemperature: 150 }]);
    });

    test('a call with no claim does not take an off heater from the claim that turned it off', async () => {
        const h = harness();
        const claim = h.heater.claim();
        assert.equal(await claim.turnOffIfOn(), 'off');
        assert.equal(await h.heater.turnOffIfOn(), 'already off');
        assert.equal(await claim.turnOn(), true);
        assert.deepEqual(h.written, [{ steamTargetTemperature: 0 }, { steamTargetTemperature: 150 }]);
    });

    test('a claim that did not turn the heater off does not turn it on', async () => {
        const h = harness({ steam: 0 });
        const claim = h.heater.claim();
        assert.equal(await claim.turnOffIfOn(), 'already off');
        assert.equal(await claim.turnOn(), true);
        assert.deepEqual(h.written, []);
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
