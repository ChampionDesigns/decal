import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    DE1_EMULATION_KEY, DE1_EMULATION_PREFIX, de1EmulationName, de1EmulationOf, shotRanAsDe1,
    withoutDe1Emulation,
} from '../src/lib/de1-emulation.js';
import { isBengleMachine } from '../src/lib/bengle-machine.js';
import { shownProfileName } from '../src/lib/profile-name.js';
import { shotName, shotOptionLabel, shotRow } from '../src/lib/shot-summary.js';
import { changeCountOf } from '../src/lib/editor-commit.js';
import { createCapabilitiesStore } from '../src/stores/capabilities-store.js';
import { SHOT_NOT_USABLE, shotFromRecord } from '../src/lib/puck-fit.js';

const step = (over = {}) => ({ name: 'Pour', pump: 'pressure', transition: 'fast', pressure: 9, ...over });

describe('the old DE1 emulation value on a profile', () => {
    test('the key is de1_emulation', () => {
        assert.equal(DE1_EMULATION_KEY, 'de1_emulation');
    });

    test('a profile without the key reads as off', () => {
        assert.equal(de1EmulationOf({ title: 'A', steps: [] }), false);
        assert.equal(de1EmulationOf(null), false);
    });

    test('only a stored true reads as on', () => {
        assert.equal(de1EmulationOf({ de1_emulation: true }), true);
        assert.equal(de1EmulationOf({ de1_emulation: 1 }), false);
        assert.equal(de1EmulationOf({ de1_emulation: 'true' }), false);
    });

    test('the key is taken off a profile, true or false, and every other key stays', () => {
        for (const value of [true, false]) {
            const profile = { title: 'A', steps: [step()], de1_emulation: value };
            const out = withoutDe1Emulation(profile);
            assert.equal(Object.hasOwn(out, 'de1_emulation'), false, String(value));
            assert.deepEqual(out, { title: 'A', steps: [step()] });
            assert.equal(profile.de1_emulation, value, 'the input is not changed');
        }
    });

    test('a profile without the key, and a value that is not a profile, come back as they are', () => {
        const plain = { title: 'A', steps: [] };
        assert.equal(withoutDe1Emulation(plain), plain);
        assert.equal(withoutDe1Emulation(null), null);
        assert.equal(withoutDe1Emulation(undefined), undefined);
    });
});

describe('whether the machine is a Bengle', () => {
    test('no answer is not a Bengle', () => {
        assert.equal(isBengleMachine(null), false);
        assert.equal(isBengleMachine({ machineLimits: () => null }), false);
    });

    test('only the bengle machine class is a Bengle', () => {
        assert.equal(isBengleMachine({ machineClass: () => 'bengle' }), true);
        assert.equal(isBengleMachine({ machineClass: () => 'de1' }), false);
        assert.equal(isBengleMachine({ machineClass: () => null }), false);
        assert.equal(isBengleMachine({ machineClass: () => true }), false);
    });

    test('the capabilities store answers from the machine class', async () => {
        const storeFor = async (capabilities) => {
            const store = createCapabilitiesStore({
                routes: { capabilities: async () => ({ ok: true, status: 200, data: { capabilities } }) },
            });
            if (capabilities !== null) await store.load();
            return store;
        };
        assert.equal(isBengleMachine(await storeFor(['cupWarmer'])), true);
        assert.equal(isBengleMachine(await storeFor([])), false);
        assert.equal(isBengleMachine(await storeFor(null)), false);
    });
});

describe('the change count does not see the old DE1 emulation value', () => {
    const baseline = { title: 'A', steps: [step()] };

    test('the key on the draft, true or false, is no change', () => {
        for (const value of [true, false]) {
            assert.equal(changeCountOf({ ...baseline, de1_emulation: value }, baseline).count, 0, String(value));
        }
    });

    test('the key gone from a draft whose baseline had it is no change', () => {
        assert.equal(changeCountOf(baseline, { ...baseline, de1_emulation: true }).count, 0);
    });
});

describe('the shown name of a profile has no DE1 prefix', () => {
    const profile = (over = {}) => ({ title: 'Blooming', steps: [step()], de1_emulation: true, ...over });

    test('a profile with the old key true shows its plain title', () => {
        assert.equal(shownProfileName(profile()), 'Blooming');
        assert.equal(shownProfileName(profile(), 'Untitled'), 'Blooming');
    });

    test('a profile without a title shows the fallback', () => {
        assert.equal(shownProfileName(profile({ title: '' }), 'Untitled'), 'Untitled');
        assert.equal(shownProfileName(null, 'Untitled'), 'Untitled');
        assert.equal(shownProfileName(null), '');
    });
});

describe('the shot prefix is B-DE1', () => {
    test('the prefix is B-DE1, a space, a middle dot and a space', () => {
        assert.equal(DE1_EMULATION_PREFIX, 'B-DE1 \u00b7 ');
    });
});

describe('the prefix is never doubled', () => {
    test('a title that already starts with the prefix is shown as it is', () => {
        assert.equal(de1EmulationName('B-DE1 \u00b7 Blooming', true), 'B-DE1 \u00b7 Blooming');
        assert.equal(de1EmulationName(de1EmulationName('Blooming', true), true), 'B-DE1 \u00b7 Blooming');
    });

    test('no title stays no title', () => {
        assert.equal(de1EmulationName(null, true), null);
        assert.equal(de1EmulationName('', true), '');
    });
});

describe('the shown name of a past shot', () => {
    const shot = (over = {}) => ({
        id: 's1', timestamp: '2026-08-13T10:15:57.783', workflow: { profile: { title: 'Blooming' } }, ...over,
    });

    test('a shot with de1Emulation true shows the prefix', () => {
        assert.equal(shotRanAsDe1(shot({ de1Emulation: true })), true);
        assert.equal(shotName(shot({ de1Emulation: true })), 'B-DE1 \u00b7 Blooming');
    });

    test('a shot without the key, or with any value but true, shows the plain title', () => {
        assert.equal(shotName(shot()), 'Blooming');
        assert.equal(shotName(shot({ de1Emulation: false })), 'Blooming');
        assert.equal(shotName(shot({ de1Emulation: 'true' })), 'Blooming');
    });

    test('the profile setting inside the shot does not make a past shot emulated', () => {
        const record = shot({ workflow: { profile: { title: 'Blooming', de1_emulation: true } } });
        assert.equal(shotName(record), 'Blooming');
    });

    test('a shot whose title already carries the prefix is not doubled', () => {
        const record = shot({ de1Emulation: true, workflow: { profile: { title: 'B-DE1 \u00b7 Blooming' } } });
        assert.equal(shotName(record), 'B-DE1 \u00b7 Blooming');
    });

    test('the history row, its label and its profile cell show the prefix; the raw title does not', () => {
        const record = shot({ de1Emulation: true });
        const row = shotRow({ summary: record });
        assert.equal(row.title, 'B-DE1 \u00b7 Blooming');
        assert.equal(row.cells.profile.text, 'B-DE1 \u00b7 Blooming');
        assert.equal(row.cells.profile.value, 'Blooming', 'the cell value stays the raw title for a sort');
        assert.match(row.label, /B-DE1 \u00b7 Blooming/);
        assert.match(shotOptionLabel(record), /B-DE1 \u00b7 Blooming/);
        assert.equal(record.workflow.profile.title, 'Blooming');
        assert.equal(shotRow({ summary: shot() }).cells.profile.text, 'Blooming');
    });
});

describe('a past shot that ran in DE1 mode keeps its label and its fit exclusion', () => {
    const machine = { de1Emulation: true };
    const served = {
        id: 's2', timestamp: '2026-08-13T10:15:57.783', de1Emulation: true,
        workflow: { profile: { title: 'Blooming', steps: [step()] }, machine },
    };

    test('a record as the app serves it, with both keys true, keeps the B-DE1 label', () => {
        assert.equal(shotRanAsDe1(served), true);
        assert.equal(shotName(served), 'B-DE1 \u00b7 Blooming');
        assert.match(shotRow({ summary: served }).title, /^B-DE1 \u00b7 Blooming$/);
    });

    test('a record with both keys true is not usable for the puck fit', () => {
        assert.deepEqual(shotFromRecord(served), { usable: false, reason: SHOT_NOT_USABLE.DE1_EMULATION });
    });

    test('a record with only the workflow machine key true is not usable for the puck fit', () => {
        const { de1Emulation: _unused, ...onlyMachine } = served;
        assert.deepEqual(shotFromRecord(onlyMachine), { usable: false, reason: SHOT_NOT_USABLE.DE1_EMULATION });
    });
});
