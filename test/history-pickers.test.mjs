import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    HISTORY_PAGES, HistoryViewer, SHOT_UNCHOSEN, shotPicker,
} from '../src/lib/history-viewer.js';
import { createShotsStore } from '../src/stores/shots-store.js';
import { ALIGNMENT_SLOT } from '../src/lib/alignment-offset.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const fixture = (name) => JSON.parse(readFileSync(path.join(REPO, 'tools/rea-fixtures', name), 'utf8'));
const PAGE = fixture('api__v1__shots~limit=20~offset=0~order=desc.json');

const t = (key) => key;
const OPTIONS = Object.freeze([
    Object.freeze({ value: 'one', label: 'Shot one' }),
    Object.freeze({ value: 'two', label: 'Shot two' }),
]);

describe('the Shot A picker', () => {
    test('with a shot chosen it lists the shots and names that shot', () => {
        const picker = shotPicker({ slot: ALIGNMENT_SLOT.REFERENCE, value: 'two', options: OPTIONS, t });
        assert.equal(picker.value, 'two');
        assert.deepEqual(picker.options.map((o) => o.value), ['one', 'two']);
    });

    test('after a clear it shows an explicit empty choice and selects it', () => {
        const picker = shotPicker({ slot: ALIGNMENT_SLOT.REFERENCE, value: '', options: OPTIONS, t });
        assert.equal(picker.options[0].label, 'No shot selected');
        assert.equal(picker.value, picker.options[0].value);
        assert.ok(picker.value, 'a non-empty value keeps the select controlled');
        assert.ok(!OPTIONS.some((o) => o.value === picker.value));
    });
});

test('with no shots at all the Shot A picker lists nothing', () => {
    const picker = shotPicker({ slot: ALIGNMENT_SLOT.REFERENCE, value: '', options: [], t });
    assert.deepEqual(picker, { value: '', options: [] });
});

describe('the Shot B picker', () => {
    test('before a choice it asks for one and offers no comparison', () => {
        const picker = shotPicker({ slot: ALIGNMENT_SLOT.MOVING, value: '', options: OPTIONS, t });
        assert.equal(picker.value, SHOT_UNCHOSEN);
        assert.deepEqual(picker.options.slice(0, 2).map((o) => o.label),
            ['Choose a shot', 'No comparison']);
    });

    test('with a shot chosen it drops the prompt', () => {
        const picker = shotPicker({ slot: ALIGNMENT_SLOT.MOVING, value: 'one', options: OPTIONS, t });
        assert.equal(picker.value, 'one');
        assert.deepEqual(picker.options.map((o) => o.value), ['', 'one', 'two']);
    });
});

describe('ending a comparison', () => {
    function viewer() {
        const records = new Map();
        const transport = {
            async request(route) {
                if (route === '/shots') return { ok: true, status: 200, data: PAGE, notModified: false };
                const id = route.slice('/shots/'.length);
                if (!records.has(id)) {
                    try {
                        records.set(id, fixture(`api__v1__shots__${id}.json`));
                    } catch {
                        return { ok: false, status: 404, data: null };
                    }
                }
                return { ok: true, status: 200, data: records.get(id), notModified: false };
            },
        };
        const store = createShotsStore({ transport });
        const made = new HistoryViewer({ store });
        made.start();
        return made;
    }

    test('it clears Shot B and keeps Shot A', async () => {
        const v = viewer();
        await v.select(ALIGNMENT_SLOT.REFERENCE, '5fc3f631-6b18-471b-9800-00d552dbbecb');
        await v.select(ALIGNMENT_SLOT.MOVING, 'd5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3');
        assert.equal(v.hasComparison, true);
        await v.endComparison();
        assert.equal(v.shotB, null);
        assert.equal(v.derivationB, null);
        assert.equal(v.hasComparison, false);
        assert.equal(v.shotA, '5fc3f631-6b18-471b-9800-00d552dbbecb');
        assert.ok(v.derivationA);
        v.stop();
    });
});

describe('the History tabs', () => {
    test('the tab with resistance, impedance and the trajectory is named Hydraulics', () => {
        const tab = HISTORY_PAGES.find((page) => page.value === 'power');
        assert.equal(tab.label, 'Hydraulics');
        assert.deepEqual(HISTORY_PAGES.map((page) => page.label), ['Flow', 'Hydraulics', 'Data']);
    });
});
