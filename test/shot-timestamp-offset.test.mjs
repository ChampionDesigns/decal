process.env.TZ = 'Australia/Brisbane';

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import { shotInstantMs } from '../src/data/rea-shot-record.js';
import { shotClock } from '../src/lib/shot-summary.js';
import { toRow } from '../src/stores/shot-mirror.js';
import { orderShots, SHOT_ORDER } from '../src/stores/shots-store.js';
import { newestShotOf } from '../src/lib/editor-chart-shots.js';

const TITLE = 'Blooming';

function shot(id, timestamp, extra = {}) {
    return { id, timestamp, workflow: { profile: { title: TITLE } }, ...extra };
}

const EARLY_WITH_OFFSET = '2026-12-14T09:30:00.000+10:00';
const SAME_INSTANT_UTC = '2026-12-13T23:30:00.000Z';
const LATER_UTC = '2026-12-13T23:45:00.000Z';

describe('a shot timestamp that carries a zone offset', () => {
    test('is read as the instant it names, not as local wall time', () => {
        assert.equal(shotInstantMs(shot('a', EARLY_WITH_OFFSET)), Date.parse(SAME_INSTANT_UTC));
    });

    test('createdAt still wins over timestamp', () => {
        const record = shot('a', EARLY_WITH_OFFSET, { createdAt: LATER_UTC });
        assert.equal(shotInstantMs(record), Date.parse(LATER_UTC));
    });

    test('a record with an offset timestamp is mirrored with its instant', () => {
        const row = toRow(shot('a', EARLY_WITH_OFFSET), 0);
        assert.equal(row.ts, Date.parse(SAME_INSTANT_UTC));
    });

    test('the clock shows the local time of that instant', () => {
        const clock = shotClock(EARLY_WITH_OFFSET);
        assert.equal(clock.ok, true);
        assert.equal(clock.time, '09:30');
        assert.equal(clock.date, '14/12');
        assert.equal(clock.dateSummary, '2026/12/14');
    });

    test('the clock reads another offset as the same instant', () => {
        const clock = shotClock('2026-12-14T01:30:00.000+02:00');
        assert.equal(clock.seconds, '09:30:00');
        assert.equal(clock.date, '14/12');
    });

    test('order follows the instant where the strings sort the other way', () => {
        const offset = shot('offset', EARLY_WITH_OFFSET);
        const utc = shot('utc', LATER_UTC);
        assert.ok(EARLY_WITH_OFFSET > LATER_UTC);
        assert.deepEqual(orderShots([offset, utc], SHOT_ORDER.NEWEST_FIRST).map((s) => s.id), ['utc', 'offset']);
        assert.deepEqual(orderShots([utc, offset], SHOT_ORDER.OLDEST_FIRST).map((s) => s.id), ['offset', 'utc']);
    });

    test('the newest shot of a profile is picked by instant', () => {
        const offset = shot('offset', EARLY_WITH_OFFSET);
        const utc = shot('utc', LATER_UTC);
        assert.equal(newestShotOf([offset, utc], TITLE).id, 'utc');
        assert.equal(newestShotOf([utc, offset], TITLE).id, 'utc');
    });
});
