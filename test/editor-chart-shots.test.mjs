import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    newestShotOf, shotDiffersFromOpen, shotMadeWith, PROFILE_SCAN_PAGE, PROFILE_SCAN_PAGES,
} from '../src/lib/editor-chart-shots.js';
import { MAX_PAGE_LIMIT } from '../src/stores/shots-store.js';

const shot = (id, title, timestamp, steps = []) => ({
    id, timestamp, workflow: { profile: { title, steps } },
});

describe('the Chart tab picks the newest shot of the open profile', () => {
    test('the newest shot with the same title wins over older ones and over other profiles', () => {
        const items = [
            shot('s-other-new', 'Other', '2026-08-13T10:00:00'),
            shot('s-mine-old', 'Mine', '2026-08-12T09:00:00'),
            shot('s-mine-new', 'Mine', '2026-08-13T08:00:00'),
            shot('s-mine-mid', 'Mine', '2026-08-12T23:00:00'),
        ];
        assert.equal(newestShotOf(items, 'Mine')?.id, 's-mine-new');
    });

    test('no shot of the open profile gives null, so the tab shows Pick a shot', () => {
        const items = [shot('a', 'Other', '2026-08-13T10:00:00'), shot('b', 'Third', '2026-08-13T11:00:00')];
        assert.equal(newestShotOf(items, 'Mine'), null);
        assert.equal(newestShotOf([], 'Mine'), null);
        assert.equal(newestShotOf(null, 'Mine'), null);
    });

    test('an empty title matches no shot, even a shot with no title', () => {
        const items = [shot('a', '', '2026-08-13T10:00:00'), { id: 'b', timestamp: '2026-08-13T10:00:00' }];
        assert.equal(newestShotOf(items, ''), null);
        assert.equal(newestShotOf(items, '   '), null);
        assert.equal(shotMadeWith(items[1], undefined), false);
    });

    test('the title match ignores outer spaces and is exact otherwise', () => {
        assert.equal(shotMadeWith(shot('a', ' Mine ', 'x'), 'Mine'), true);
        assert.equal(shotMadeWith(shot('a', 'mine', 'x'), 'Mine'), false);
        assert.equal(shotMadeWith(shot('a', 'Mine (2)', 'x'), 'Mine'), false);
    });

    test('a row with no id is never chosen', () => {
        const items = [{ ...shot('', 'Mine', '2026-08-14T00:00:00') }, shot('ok', 'Mine', '2026-08-13T00:00:00')];
        assert.equal(newestShotOf(items, 'Mine')?.id, 'ok');
    });

    test('a shot with no readable time loses to a dated shot', () => {
        const items = [shot('undated', 'Mine', 'not a time'), shot('dated', 'Mine', '2020-01-01T00:00:00')];
        assert.equal(newestShotOf(items, 'Mine')?.id, 'dated');
    });

    test('the scan reads full pages the shots route accepts', () => {
        assert.ok(PROFILE_SCAN_PAGE >= 1 && PROFILE_SCAN_PAGE <= MAX_PAGE_LIMIT);
        assert.ok(PROFILE_SCAN_PAGES >= 1);
    });
});

describe('the Use this shot\'s profile button shows only when the shot ran another recipe', () => {
    const open = { title: 'Mine', steps: [{ name: 'a', pressure: 9 }] };

    test('the same recipe hides it', () => {
        assert.equal(shotDiffersFromOpen(structuredClone(open), open), false);
    });

    test('another recipe, or the same title with other steps, shows it', () => {
        assert.equal(shotDiffersFromOpen({ title: 'Other', steps: [] }, open), true);
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps: [{ name: 'a', pressure: 6 }] }, open), true);
    });

    test('a shot with no profile hides it; no open profile shows it', () => {
        assert.equal(shotDiffersFromOpen(null, open), false);
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps: [] }, null), true);
    });
});

describe('a Step Shaper block counts once in the shot and open recipe match', () => {
    const BLOCK = { version: 2, pump_curve: [], flow_tau: 0.5 };
    const steps = [{ name: 'a', pressure: 9 }];
    const draft = (block) => ({ title: 'Mine', steps, step_shaper: block, native_shaping: block });

    test('a shot under one key and a draft under both keys with the same block hide it', () => {
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps, step_shaper: BLOCK }, draft(BLOCK)), false);
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps, native_shaping: BLOCK }, draft(BLOCK)), false);
    });

    test('a shot with another block shows it', () => {
        const other = { ...BLOCK, flow_tau: 1 };
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps, step_shaper: other }, draft(BLOCK)), true);
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps, native_shaping: other }, draft(BLOCK)), true);
        assert.equal(shotDiffersFromOpen({ title: 'Mine', steps }, draft(BLOCK)), true);
    });
});

describe('the newest shot is the newest instant', () => {
    test('createdAt decides when the zone-less timestamps disagree with it', () => {
        const before = { ...shot('before', 'P', '2026-10-04T02:30:00.000000'), createdAt: '2026-10-03T15:30:00.000Z' };
        const after = { ...shot('after', 'P', '2026-10-04T02:10:00.000000'), createdAt: '2026-10-03T16:10:00.000Z' };
        assert.equal(newestShotOf([before, after], 'P').id, 'after');
        assert.equal(newestShotOf([after, before], 'P').id, 'after');
    });
});
