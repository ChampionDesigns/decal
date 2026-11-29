import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    canDeleteProfile,
    favouriteMenuSlots,
    shareCodeOf,
    toggleHiddenView,
} from '../src/lib/selector-actions.js';
import { readTable } from '../scripts/build-i18n.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const catalog = JSON.parse(readFileSync(path.join(REPO, 'i18n/en.json'), 'utf8'));

describe('profile delete eligibility', () => {
    test('a user profile can be deleted', () => {
        assert.equal(canDeleteProfile({ id: 'p1', isDefault: false, visibility: 'visible' }), true);
        assert.equal(canDeleteProfile({ id: 'p2', visibility: 'hidden' }), true);
    });

    test('a bundled profile cannot be deleted', () => {
        assert.equal(canDeleteProfile({ id: 'b1', isDefault: true, visibility: 'visible' }), false);
        assert.equal(canDeleteProfile({ id: 'b2', isDefault: true, visibility: 'hidden' }), false);
    });

    test('no record means no delete', () => {
        assert.equal(canDeleteProfile(null), false);
        assert.equal(canDeleteProfile({ isDefault: false }), false);
    });
});

describe('share code value', () => {
    test('the code is trimmed', () => {
        assert.equal(shareCodeOf('  abc123 \n'), 'abc123');
        assert.equal(shareCodeOf('abc123'), 'abc123');
    });

    test('blank text gives an empty code', () => {
        assert.equal(shareCodeOf('   '), '');
        assert.equal(shareCodeOf(undefined), '');
        assert.equal(shareCodeOf(null), '');
    });
});

describe('favourite slots in a row menu', () => {
    test('a profile on no slot may take any slot', () => {
        const slots = favouriteMenuSlots({ 0: 'a', 2: 'b' }, 'c');
        assert.deepEqual(slots.map((slot) => slot.current), [false, false, false, false, false]);
        assert.deepEqual(slots.map((slot) => slot.refused), [false, false, false, false, false]);
        assert.deepEqual(slots.map((slot) => slot.holder), ['a', null, 'b', null, null]);
    });

    test('a profile on a slot marks that slot and refuses every slot', () => {
        const slots = favouriteMenuSlots({ 0: 'a', 3: 'c' }, 'c');
        assert.deepEqual(slots.map((slot) => slot.current), [false, false, false, true, false]);
        assert.deepEqual(slots.map((slot) => slot.refused), [true, true, true, true, true]);
        assert.deepEqual(slots.map((slot) => slot.number), [1, 2, 3, 4, 5]);
    });

    test('no assignments gives five empty slots', () => {
        const slots = favouriteMenuSlots(undefined, 'a');
        assert.equal(slots.length, 5);
        assert.ok(slots.every((slot) => slot.holder === null && !slot.refused));
    });
});

describe('hidden view toggle', () => {
    const listable = [{ id: 'a' }, { id: 'b' }];

    test('the hidden view starts with no selection and keeps the main one', () => {
        const next = toggleHiddenView({
            showHidden: false, selectedId: 'b', activeId: 'b', remembered: null, listable,
        });
        assert.deepEqual(next, {
            showHidden: true, selectedId: null, activeId: null,
            remembered: { selectedId: 'b', activeId: 'b' },
        });
    });

    test('the main list gets its last selection back', () => {
        const next = toggleHiddenView({
            showHidden: true, selectedId: 'h1', activeId: 'h1',
            remembered: { selectedId: 'b', activeId: 'b' }, listable,
        });
        assert.deepEqual(next, { showHidden: false, selectedId: 'b', activeId: 'b', remembered: null });
    });

    test('a selection that left the main list is not restored', () => {
        const next = toggleHiddenView({
            showHidden: true, selectedId: null, activeId: null,
            remembered: { selectedId: 'gone', activeId: 'gone' }, listable,
        });
        assert.deepEqual(next, { showHidden: false, selectedId: null, activeId: null, remembered: null });
    });
});

describe('restore button label', () => {
    test('the English catalog carries the label', () => {
        assert.equal(catalog.strings?.['Restore bundled profiles'] ?? catalog['Restore bundled profiles'],
            'Restore bundled profiles');
        assert.ok(readTable().entries.some((entry) => entry.key === 'Restore bundled profiles'));
    });
});
