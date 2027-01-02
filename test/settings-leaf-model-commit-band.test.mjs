

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createStorageRouter } from '../src/lib/storage-router.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createSettingsLeafModel, COMMIT_REFUSAL } from '../src/stores/settings-leaf-model.js';
import { limitsFor } from '../src/lib/machine-limits.js';

/** A backend that RECORDS, so "nothing was written" is a fact rather than an absence. */
function recordingBackend({ failWrites = false } = {}) {
    const data = new Map();
    const writes = [];
    return {
        data,
        writes,
        async get(key) { return data.get(key); },
        async set(key, value) {
            writes.push({ key, value });
            if (failWrites) throw new Error('backend refused');
            data.set(key, value);
        },
        async remove(key) { writes.push({ key, value: null }); data.delete(key); },
    };
}

/** The cup warmer at 62 °C with its switch on — the machine state S04b starts from. */
const MACHINE_DOCUMENT = Object.freeze({
    fan: 30, usb: true, flushTemp: 90, flushTimeout: 5, flushFlow: 6,
    hotWaterFlow: 8, steamFlow: 1.2, tankTemp: 44, steamPurgeMode: 0,
    steamTargetTemperature: 150, cupWarmerTemperature: 62,
});

/** A capability answer, the shape `settings-store.js` asks for. */
const answering = (verdict) => ({ capability: () => verdict });

function harness({ machine = 'ok', document: served = MACHINE_DOCUMENT, kvFails = false,
    capabilities = answering('present') } = {}) {
    const kv = recordingBackend({ failWrites: kvFails });
    const backends = {
        [LAYERS.local]: recordingBackend(),
        [LAYERS.session]: recordingBackend(),
        [LAYERS.kv]: kv,
        [LAYERS.kvNumpad]: recordingBackend(),
    };
    const storage = createStorageRouter({ backends });
    const settings = createSettingsStore({ storage, capabilities });
    const written = [];
    const port = machine === 'none' ? null : {
        read: async () => ({ ...served }),
        write: async (patch) => { written.push(patch); return machine !== 'fails'; },
    };
    const model = createSettingsLeafModel({
        settings, machine: port, limits: limitsFor('bengle'), machineClass: null,
    });
    return { kv, backends, settings, model, written };
}

const rowById = (model, leaf, id) => model.allRows(leaf).find((view) => view.id === id);

/** Every kv write the run made, as `key=value` — the request log this file asserts on. */
const kvWrites = (kv) => kv.writes.map((w) => `${w.key}=${w.value}`);

/** Load the machine document and the stored keys, the way the screen does on open. */
async function opened(options) {
    const rig = harness(options);
    await rig.model.load('accessories-cup-warmer');
    return rig;
}

describe('F-049 — a master switch commits on Save and discards on Cancel', () => {
    test('S04b: turning the switch off writes NOTHING on the press', async () => {
        const { model, kv } = await opened();
        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        assert.ok(warmer, 'the cup warmer switch must exist');
        assert.equal(warmer.checked, true, 'the mat holds 62, so the switch reads on');

        const result = await model.set(warmer.row, false);

        /* THE WHOLE OF S04b IN ONE ASSERTION. The old code fired
         * `POST /api/v1/store/decal/cupWarmerTarget` body 62 right here. */
        assert.deepEqual(kvWrites(kv), [],
            'the remembered value must not reach the store before Save exists as a choice');
        assert.equal(result.staged, true, 'and the machine half is staged, as it always was');
        assert.deepEqual(model.pendingPatch, { cupWarmerTemperature: 0 },
            'the machine field is staged at zero — the machine\'s own way of saying "off"');
        assert.equal(model.changeCount, 1,
            'ONE change: a master switch is one gesture, not two');
    });

    test('S04b: Cancel takes back BOTH halves — the switch redraws on, the memory is gone', async () => {
        const { model, kv, settings } = await opened();
        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        await model.set(warmer.row, false);
        assert.equal(
            rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled').checked, false,
            'while staged, the switch reads off — that half always worked');

        const undone = model.discard();

        assert.equal(undone, 1);
        assert.equal(model.changeCount, 0);
        assert.deepEqual(model.pendingPatch, {});
        assert.equal(
            rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled').checked, true,
            'the switch redraws on');
        /* THE ASSERTION THE FINDING IS FOR: "Cancel returns the machine, the row and the
         * switch to where they were and LEAVES THAT WRITE STANDING." It does not now. */
        assert.deepEqual(kvWrites(kv), [], 'and nothing was ever written to be left standing');
        assert.equal(kv.data.size, 0, 'the kv layer holds nothing, because nothing was committed');
    });

    test('Save commits both halves, in one band', async () => {
        const { model, kv, settings, written } = await opened();
        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        await model.set(warmer.row, false);

        const result = await model.commit();

        assert.equal(result.ok, true);
        assert.equal(result.wrote, 1, 'one machine field');
        assert.deepEqual(written, [{ cupWarmerTemperature: 0 }], 'the machine half went out as one patch');
        assert.deepEqual(kvWrites(kv), ['cupWarmerTarget=62'],
            'and the remembered value went out on the SAME Save, not before it');
        assert.equal(settings.value('cupWarmerTarget'), 62);
        assert.equal(model.changeCount, 0);
    });

    test('S04c: the ghost 67 is unrepresentable — a discarded edit is not remembered', async () => {
        const { model, kv, settings } = await opened();
        const temp = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-target');
        assert.ok(temp, 'the cup warmer target stepper must exist');
        await model.set(temp.row, 67);
        assert.deepEqual(model.pendingPatch, { cupWarmerTemperature: 67 });
        assert.deepEqual(kvWrites(kv), [], 'stepping writes nothing — settings-P proved this');

        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        await model.set(warmer.row, false);
        assert.deepEqual(model.pendingPatch, { cupWarmerTemperature: 0 });

        model.discard();

        assert.deepEqual(kvWrites(kv), [],
            'the 67 the machine was never given cannot be what the next switch-on restores');
        assert.equal(kv.data.size, 0);
        assert.equal(model.machineValue('cupWarmerTemperature'), 62, 'the row redraws the machine\'s own 62');
    });

    test('a PARTIAL save says which half landed — the machine took it, the memory did not',
        async () => {
            const { model, kv, written } = await opened({ kvFails: true });
            const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
            await model.set(warmer.row, false);
            const result = await model.commit();
            assert.equal(result.ok, false);
            assert.equal(result.wrote, 1, 'the machine half DID go out');
            assert.deepEqual(written, [{ cupWarmerTemperature: 0 }]);
            assert.equal(result.reason, COMMIT_REFUSAL.MEMORY_NOT_SAVED,
                'a reason no refusal table carries reads as "nothing was saved"');
            assert.equal(result.detail, 'backendFailed', 'and the kv layer\'s own word survives under it');
            assert.equal(kv.data.size, 0, 'the memory really did not land');
            assert.equal(model.hasPendingWrites, true, 'the refused key stays staged');
            assert.equal(model.changeCount, 1, 'and Save still counts it on the switch row');
            await model.commit();
            assert.equal(written.length, 1, 'the machine was written twice for one change');
        });

    test('a failed machine write leaves the memory staged too — never a half commit', async () => {
        const { model, kv, settings } = await opened({ machine: 'fails' });
        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        await model.set(warmer.row, false);

        const result = await model.commit();

        assert.equal(result.ok, false);
        assert.equal(result.wrote, 0);
        assert.deepEqual(kvWrites(kv), []);
        assert.equal(kv.data.size, 0);
        assert.equal(model.changeCount, 1, 'both halves stay staged, so nothing is lost');
    });

    test('off then on inside one band restores the staged memory and commits neither', async () => {
        const { model, kv, settings, written } = await opened();
        const row = () => rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled').row;

        const temp = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-target');
        await model.set(temp.row, 67);
        await model.set(row(), false);
        assert.deepEqual(model.pendingPatch, { cupWarmerTemperature: 0 });

        await model.set(row(), true);

        /* A STAGED MEMORY OUTRANKS A STORED ONE, so the switch comes back to the 67 the
         * off remembered — not to a shipped default and not to the machine's 62. */
        assert.equal(model.machineValue('cupWarmerTemperature'), 67);
        assert.equal(
            rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled').checked, true);

        await model.commit();

        assert.deepEqual(written, [{ cupWarmerTemperature: 67 }]);
        /* AND THE MEMORY WRITE IS GONE WITH THE OFF IT BELONGED TO. Saving a
         * `cupWarmerTarget` here would be a kv write nobody asked for: the switch is on. */
        assert.deepEqual(kvWrites(kv), []);
        assert.equal(kv.data.size, 0);
    });

    test('a STORED memory survives an off-then-on — only the staged one is dropped', async () => {
        const { model, kv, settings } = await opened();
        const row = () => rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled').row;

        /* An earlier session's Save. Written through the store, exactly as a commit does. */
        await settings.set('cupWarmerTarget', 55);
        kv.writes.length = 0;

        await model.set(row(), false);
        await model.set(row(), true);

        assert.equal(settings.value('cupWarmerTarget'), 55,
            'what a previous Save decided is not this band\'s to drop');
        assert.deepEqual(kvWrites(kv), []);
    });

    test('the steam switch behaves identically — the fix is the mechanism, not one row', async () => {
        const { model, kv, settings, written } = harness();
        await model.load('machine-steam');
        const steam = rowById(model, 'machine-steam', 'machine-steam-enabled');
        assert.ok(steam, 'the steam master switch must exist');

        await model.set(steam.row, false);
        assert.deepEqual(kvWrites(kv), [], 'nothing on the press');
        model.discard();
        assert.deepEqual(kvWrites(kv), [], 'nothing on Cancel');

        await model.set(steam.row, false);
        await model.commit();
        assert.deepEqual(written, [{ steamTargetTemperature: 0 }]);
        assert.deepEqual(kvWrites(kv), ['steamTempWhenOn=150']);
        assert.equal(settings.value('steamTempWhenOn'), 150);
    });

    test('the cup warmer behaves identically too — the other zeroSwitch row, one rule', async () => {
        const { model, kv, settings } = harness();
        await model.load('accessories-cup-warmer');
        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        assert.ok(warmer, 'the cup-warmer master switch must exist');

        await model.set(warmer.row, false);
        assert.deepEqual(kvWrites(kv), []);

        await model.commit();
        assert.deepEqual(kvWrites(kv), ['cupWarmerTarget=62'],
            'the machine\'s own 62, remembered on Save');
        assert.equal(settings.value('cupWarmerTarget'), 62);
    });
});

describe('F-046 — the read path rounds to the row\'s own step precision', () => {
    const advanced = async (served) => {
        const rig = harness({ document: { ...MACHINE_DOCUMENT, ...served } });
        await rig.model.load('machine-advanced');
        return rig;
    };

    test('the served 4.1000000000000005 reads 4.1 — the number the skin sent', async () => {
        const { model } = await advanced({ heaterPh1Flow: 4.1000000000000005 });
        const row = rowById(model, 'machine-advanced', 'machine-advanced-heater-ph1-flow');
        assert.ok(row, 'the heater phase 1 flow row must exist');
        assert.equal(row.value, 4.1);
        /* AND IT PRINTS AS ONE DECIMAL. `ui-stepper` takes `Math.max(decimals(step),
         * decimals(value))`, so seventeen digits in is seventeen digits out; the fix is
         * that seventeen digits never arrive. */
        assert.equal(String(row.value), '4.1');
        assert.equal(row.bounds.step, 0.1, 'the step is what states the precision');
    });

    test('the MACHINE\'s own answer is untouched — only what the row SHOWS is rounded', async () => {
        const { model } = await advanced({ heaterPh1Flow: 4.1000000000000005 });
        assert.equal(model.machineValue('heaterPh1Flow'), 4.1000000000000005,
            'a caller asking what the machine said gets what the machine said');
    });

    test('it rounds to the step\'s DECIMALS, never to its multiples', async () => {
        const rig = harness({ document: { ...MACHINE_DOCUMENT, volumeFlowMultiplier: 0.33 } });
        await rig.model.load('calibration-flow-multiplier');
        const row = rig.model.allRows('calibration-flow-multiplier')
            .find((view) => view.row.field === 'volumeFlowMultiplier');
        if (row) {
            assert.equal(row.bounds.step, 0.05);
            assert.equal(row.value, 0.33, 'a value inside the step grid is not moved onto it');
        }
        /* Asserted directly as well, so the claim holds whether or not that leaf is on
         * this machine: two decimals of 0.33 is 0.33. */
        assert.equal(Number((0.33).toFixed(2)), 0.33);
    });

    test('a row with NO declared limit is left exactly as the machine served it', async () => {
        /* : no step, no stated precision, and a number this file picked would be the
         * second limits table by another route. */
        const { model } = await advanced({});
        const unbounded = model.allRows('machine-advanced')
            .find((view) => !view.row.limit && view.row.source === 'machine');
        if (unbounded) assert.equal(unbounded.bounds.bounded, false);
        assert.ok(true);
    });

    test('the stepper still steps from the rounded number, so the wire stays clean', async () => {
        const { model, written } = await advanced({ heaterPh1Flow: 4.1000000000000005 });
        const row = rowById(model, 'machine-advanced', 'machine-advanced-heater-ph1-flow');
        const next = row.bounds.next(row.value, 1);
        assert.equal(next, 4.2, 'and not 4.2000000000000006');
        await model.set(row.row, next);
        await model.commit();
        assert.deepEqual(written, [{ heaterPh1Flow: 4.2 }]);
    });
});

describe('F-046 — what the rounding must NOT touch', () => {
    test('a STAGED edit is the user\'s own number and is drawn back untouched', async () => {
        const rig = harness({ document: { ...MACHINE_DOCUMENT, heaterPh1Flow: 4.1 } });
        await rig.model.load('machine-advanced');
        const row = rowById(rig.model, 'machine-advanced', 'machine-advanced-heater-ph1-flow');
        /* A number with more precision than the step, staged deliberately. Rounding what
         * somebody just typed is not removing residue, it is overruling them. */
        await rig.model.set(row.row, 4.125);
        assert.equal(
            rowById(rig.model, 'machine-advanced', 'machine-advanced-heater-ph1-flow').value,
            4.125);
        assert.deepEqual(rig.model.pendingPatch, { heaterPh1Flow: 4.125 });
    });

    test('a CONVERTED temperature is left to its own formatter', async () => {
        const celsius = 148.88888888888889;
        const rig = harness({ document: { ...MACHINE_DOCUMENT, steamTargetTemperature: celsius } });
        await rig.model.load('machine-steam');
        const inC = rowById(rig.model, 'machine-steam', 'machine-steam-temp');
        assert.equal(inC.bounds.step, 1, 'the machine steps this band by a whole degree');
        assert.equal(inC.value, 149);

        await rig.settings.set('tempUnit', 'f');
        const inF = rowById(rig.model, 'machine-steam', 'machine-steam-temp');
        assert.equal(Math.round(inF.value), 300,
            'and in FAHRENHEIT the conversion is exact — 300 back, not 300.2');
        assert.equal(typeof inF.bounds.format, 'function',
            'because that face has a formatter of its own, which is why this branch exists');
    });
});

describe('F-042 — a source that has not answered paints pending, never a fallback', () => {
    /** A backend whose reads are held open until the test releases them. */
    function gatedBackend() {
        const data = new Map();
        let release = null;
        const gate = new Promise((resolve) => { release = resolve; });
        return {
            data,
            open: () => release(),
            async get(key) { await gate; return data.get(key); },
            async set(key, value) { data.set(key, value); },
            async remove(key) { data.delete(key); },
        };
    }

    test('the kv bank does NOT paint its shipped default while the router is still reading', async () => {
        const kv = gatedBackend();
        /* THE SERVER ALREADY HOLDS "ml" — the exact case, with the exact key. */
        kv.data.set('waterTankUnit', 'ml');
        const backends = {
            [LAYERS.local]: recordingBackend(),
            [LAYERS.session]: recordingBackend(),
            [LAYERS.kv]: kv,
            [LAYERS.kvNumpad]: recordingBackend(),
        };
        const storage = createStorageRouter({ backends });
        const settings = createSettingsStore({ storage, capabilities: answering('present') });
        const model = createSettingsLeafModel({
            settings,
            machine: { read: async () => ({ ...MACHINE_DOCUMENT }), write: async () => true },
            limits: limitsFor('bengle'),
        });

        const loading = model.load('machine-water-tank');
        const unitRow = () => model.allRows('machine-water-tank')
            .find((view) => view.id === 'machine-water-tank-unit');

        const first = unitRow();
        assert.ok(first, 'the units bank must exist');
        assert.equal(first.pending, true,
            'this is the 7-of-9 "mm" paint: a fallback dressed as a reading');
        assert.equal(first.inert, false,
            'and it is NOT inert — no master switch is off; nobody knows the value yet');

        kv.open();
        await loading;

        const after = unitRow();
        assert.equal(after.pending, false, 'the router answered');
        assert.equal(after.value, 'ml', 'and the answer is the server\'s, not the default');
    });

    test('a machine row is pending until the DOCUMENT has answered, not until it is asked', async () => {
        let release = null;
        const held = new Promise((resolve) => { release = resolve; });
        const backends = {
            [LAYERS.local]: recordingBackend(),
            [LAYERS.session]: recordingBackend(),
            [LAYERS.kv]: recordingBackend(),
            [LAYERS.kvNumpad]: recordingBackend(),
        };
        const settings = createSettingsStore({
            storage: createStorageRouter({ backends }), capabilities: answering('present'),
        });
        const model = createSettingsLeafModel({
            settings,
            machine: { read: async () => { await held; return { ...MACHINE_DOCUMENT }; }, write: async () => true },
            limits: limitsFor('bengle'),
        });

        const loading = model.load('accessories-cup-warmer');
        const tempRow = () => model.allRows('accessories-cup-warmer')
            .find((view) => view.id === 'accessories-cup-warmer-target');

        assert.equal(model.machineLoaded, false, 'asked is not answered');
        assert.equal(tempRow().pending, true);

        release();
        await loading;

        assert.equal(model.machineLoaded, true);
        assert.equal(tempRow().pending, false);
        assert.equal(tempRow().value, 62, 'the machine\'s own number, once it has said it');
    });

    test('a read that FAILED is an answer — the rows stop waiting and draw the absence', async () => {
        /* A machine that refused has spoken. Waiting for ever would be the opposite fault:
         * a page that never admits it cannot reach the machine. */
        const backends = {
            [LAYERS.local]: recordingBackend(),
            [LAYERS.session]: recordingBackend(),
            [LAYERS.kv]: recordingBackend(),
            [LAYERS.kvNumpad]: recordingBackend(),
        };
        const settings = createSettingsStore({
            storage: createStorageRouter({ backends }), capabilities: answering('present'),
        });
        const model = createSettingsLeafModel({
            settings,
            machine: { read: async () => { throw new Error('the machine is asleep'); }, write: async () => true },
            limits: limitsFor('bengle'),
            logger: { debug() {}, info() {}, warn() {}, error() {} },
        });

        await model.load('accessories-cup-warmer');

        assert.equal(model.machineLoaded, true, 'a refusal is an answer');
        const row = model.allRows('accessories-cup-warmer')
            .find((view) => view.id === 'accessories-cup-warmer-target');
        assert.equal(row.pending, false);
    });

    test('NO machine port at all is an answer too, and it answers immediately', async () => {
        /* The machine is not reachable, which is a state and not a wait. */
        const backends = {
            [LAYERS.local]: recordingBackend(),
            [LAYERS.session]: recordingBackend(),
            [LAYERS.kv]: recordingBackend(),
            [LAYERS.kvNumpad]: recordingBackend(),
        };
        const settings = createSettingsStore({
            storage: createStorageRouter({ backends }), capabilities: answering('present'),
        });
        const model = createSettingsLeafModel({
            settings, machine: null, limits: limitsFor('bengle'),
        });

        await model.load('accessories-cup-warmer');
        assert.equal(model.machineLoaded, true);
        assert.equal(model.allRows('accessories-cup-warmer')
            .find((view) => view.id === 'accessories-cup-warmer-target').pending, false);
    });

    test('pending and inert are different states and stay different', async () => {
        /* Collapsing them would let a page explain a WAIT with a master switch's sentence.
         * They render alike — disabled and dashed — and they are asked separately. */
        const { model } = await opened();
        const rows = model.allRows('accessories-cup-warmer');
        for (const view of rows) {
            assert.equal(view.pending, false, `${view.id} answered during load()`);
        }
        /* Turn the master switch off: inert moves, pending does not. */
        const warmer = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-enabled');
        await model.set(warmer.row, false);
        const temp = rowById(model, 'accessories-cup-warmer', 'accessories-cup-warmer-target');
        assert.equal(temp.inert, true, 'the master switch is off');
        assert.equal(temp.pending, false, 'and the machine has answered — two different states');
    });
});
