import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { deriveFromRecord } from '../src/lib/shot-derivation.js';
import { alignChannels } from '../src/lib/chart-align.js';
import {
    FLOW_TOP_CHANNELS,
    FLOW_TEMP_CHANNELS,
    abRecords,
    comparisonKey,
} from '../src/lib/history-series.js';
import { DERIVED_CHANNELS, logRecords } from '../src/lib/history-power.js';
import { isPouring } from '../src/data/machine-state.js';

const SHOT_A = 'cd020a51-f353-4ffb-8389-72c931640181';
const SHOT_B = 'd5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3';

const load = (id) => JSON.parse(readFileSync(
    new URL(`../tools/rea-fixtures/api__v1__shots__${id}.json`, import.meta.url), 'utf8'));

/**
 * The record with the wall clock set back by `backMs` once `afterPoured` pouring samples
 * are stamped. Every later stamp is early by that much; the readings keep their order.
 */
function steppedBack(record, { afterPoured, backMs }) {
    let poured = 0;
    const measurements = record.measurements.map((row) => {
        const machine = row.machine;
        const state = machine?.state;
        const late = poured >= afterPoured;
        if (state && isPouring(state.state, state.substate)) poured += 1;
        const ms = Date.parse(machine.timestamp) - (late ? backMs : 0);
        return { ...row, machine: { ...machine, timestamp: new Date(ms).toISOString() } };
    });
    return { ...record, measurements };
}

function ascending(xs) {
    for (let i = 1; i < xs.length; i += 1) if (xs[i] < xs[i - 1]) return i;
    return -1;
}

/** Direction changes of a column, nulls skipped. A clean trace keeps its own count. */
function turns(ys) {
    let n = 0;
    let last = 0;
    let prev = null;
    for (const y of ys) {
        if (typeof y !== 'number') continue;
        if (prev !== null) {
            const d = Math.sign(y - prev);
            if (d && last && d !== last) n += 1;
            if (d) last = d;
        }
        prev = y;
    }
    return n;
}

/** The readings of every in-shot sample, in arrival order, with their elapsed seconds. */
function rawPour(record, channel) {
    const rows = record.measurements;
    const first = rows.findIndex((row) => isPouring(row.machine.state.state, row.machine.state.substate));
    const origin = Date.parse(rows[first].machine.timestamp);
    return rows
        .filter((row) => isPouring(row.machine.state.state, row.machine.state.substate))
        .map((row) => ({ t: (Date.parse(row.machine.timestamp) - origin) / 1000, y: row.machine[channel] }));
}

describe('a shot whose clock steps back draws forward only', () => {
    const plain = load(SHOT_A);
    const record = steppedBack(plain, { afterPoured: 5, backMs: 300 });

    test('the raw stamps go back to near zero after the fifth pouring sample', () => {
        const raw = rawPour(record, 'groupTemperature');
        assert.ok(raw[4].t > 0.25, `the fifth sample is at ${raw[4].t}`);
        assert.ok(raw[5].t < raw[4].t, 'the sixth is stamped before the fifth');
        for (let i = 6; i < raw.length; i += 1) {
            assert.ok(raw[i].t >= raw[i - 1].t, `the rest are in order, but not at ${i}`);
        }
    });

    test('every derived series is in time order', () => {
        const got = deriveFromRecord(record);
        assert.equal(got.ok, true, got.reason);
        assert.equal(ascending(got.axis.t), -1, 'the axis goes back');
        for (const [key, series] of Object.entries(got.series)) {
            assert.equal(ascending(series.x), -1, `${key} goes back at ${ascending(series.x)}`);
        }
    });

    test('the step back is counted once and every sample is still placed', () => {
        const got = deriveFromRecord(record);
        const clean = deriveFromRecord(plain);
        assert.equal(got.counts.steppedBack, 1);
        assert.equal(got.counts.inShot, clean.counts.inShot);
        assert.equal(clean.counts.steppedBack, 0);
    });

    test('the arrays sent to the renderer are every raw reading in arrival order', () => {
        const got = deriveFromRecord(record);
        const clean = deriveFromRecord(plain);
        const raw = rawPour(record, 'groupTemperature');
        const records = abRecords(FLOW_TEMP_CHANNELS, { a: got });
        const data = alignChannels(records, FLOW_TEMP_CHANNELS);
        assert.equal(ascending(data[0]), -1, `the plotted x goes back at ${ascending(data[0])}`);
        const column = data[1 + FLOW_TEMP_CHANNELS.indexOf('groupTemp')];
        assert.deepEqual(column, raw.map((r) => r.y));
        assert.equal(data[0].length, clean.axis.t.length);
    });
});

describe('two different shots compared, one with a clock that steps back', () => {
    const a = deriveFromRecord(steppedBack(load(SHOT_A), { afterPoured: 50, backMs: 2800 }));
    const cleanA = deriveFromRecord(load(SHOT_A));
    const b = deriveFromRecord(load(SHOT_B));

    const plots = [
        { name: 'pressure and flow', channels: FLOW_TOP_CHANNELS },
        { name: 'temperature', channels: FLOW_TEMP_CHANNELS },
    ];

    for (const { name, channels } of plots) {
        for (const offset of [0, -2, 1.5]) {
            test(`${name} at offset ${offset}: each shot keeps its own trace`, () => {
                const records = abRecords(channels, { a, b, offset });
                const keys = [...channels, ...channels.map(comparisonKey)];
                const data = alignChannels(records, keys);
                assert.equal(ascending(data[0]), -1, 'the shared x goes back');
                keys.forEach((key, i) => {
                    const source = records[key];
                    if (!source) return;
                    assert.equal(ascending(source.x), -1, `${key} is handed over out of order`);
                    assert.equal(turns(data[i + 1]), turns(source.y),
                        `${key} gains direction changes in the aligned column`);
                });
            });
        }
    }

    test('the hydraulics channels keep their traces too', () => {
        const records = logRecords(abRecords(DERIVED_CHANNELS, { a, b, offset: 0 }));
        const keys = [...DERIVED_CHANNELS, ...DERIVED_CHANNELS.map(comparisonKey)];
        const data = alignChannels(records, keys);
        assert.equal(ascending(data[0]), -1);
        keys.forEach((key, i) => {
            if (!records[key]) return;
            assert.equal(turns(data[i + 1]), turns(records[key].y), key);
        });
    });

    test('the same shot as A and as B draws two equal traces', () => {
        const records = abRecords(FLOW_TOP_CHANNELS, { a: cleanA, b: cleanA, offset: 0 });
        const keys = [...FLOW_TOP_CHANNELS, ...FLOW_TOP_CHANNELS.map(comparisonKey)];
        const data = alignChannels(records, keys);
        assert.equal(ascending(data[0]), -1);
        FLOW_TOP_CHANNELS.forEach((key, i) => {
            assert.deepEqual(data[i + 1 + FLOW_TOP_CHANNELS.length], data[i + 1], key);
            assert.equal(turns(data[i + 1]), turns(cleanA.series[key].y), key);
        });
    });

    test('a clean pair is unchanged by the rule', () => {
        const records = abRecords(FLOW_TOP_CHANNELS, { a: cleanA, b, offset: 0 });
        const keys = [...FLOW_TOP_CHANNELS, ...FLOW_TOP_CHANNELS.map(comparisonKey)];
        const data = alignChannels(records, keys);
        assert.equal(ascending(data[0]), -1);
        assert.equal(cleanA.counts.steppedBack, 0);
        assert.equal(b.counts.steppedBack, 0);
        keys.forEach((key, i) => {
            if (!records[key]) return;
            assert.equal(turns(data[i + 1]), turns(records[key].y), key);
        });
    });
});

/** The largest change between neighbouring readings of a column, nulls skipped. */
function largestJump(ys) {
    let most = 0;
    let prev = null;
    for (const y of ys) {
        if (typeof y !== 'number') continue;
        if (prev !== null) most = Math.max(most, Math.abs(y - prev));
        prev = y;
    }
    return most;
}

function largestInterval(xs) {
    let most = 0;
    for (let i = 1; i < xs.length; i += 1) most = Math.max(most, xs[i] - xs[i - 1]);
    return most;
}

describe('a clock that steps back keeps every reading on the shot time', () => {
    const plain = load(SHOT_A);
    const clean = deriveFromRecord(plain);
    const gap = largestInterval(clean.axis.t);

    for (const { afterPoured, backMs } of [
        { afterPoured: 5, backMs: 300 },
        { afterPoured: 28, backMs: 1650 },
        { afterPoured: 50, backMs: 2800 },
        { afterPoured: 99, backMs: 583 },
        { afterPoured: 40, backMs: 9000 },
    ]) {
        const got = deriveFromRecord(steppedBack(plain, { afterPoured, backMs }));

        test(`back ${backMs} ms after ${afterPoured} samples: every sample is placed in order`, () => {
            assert.equal(got.ok, true, got.reason);
            assert.equal(got.counts.inShot, clean.counts.inShot);
            assert.equal(got.counts.beforeOrigin, clean.counts.beforeOrigin);
            assert.equal(ascending(got.axis.t), -1, `the axis goes back at ${ascending(got.axis.t)}`);
        });

        test(`back ${backMs} ms after ${afterPoured} samples: each reading stays within one sample of its time`, () => {
            got.axis.t.forEach((t, i) => {
                assert.ok(Math.abs(t - clean.axis.t[i]) <= gap,
                    `sample ${i} at ${t} s, recorded at ${clean.axis.t[i]} s`);
            });
        });

        test(`back ${backMs} ms after ${afterPoured} samples: no trace gains a jump`, () => {
            for (const [key, series] of Object.entries(clean.series)) {
                const ys = got.series[key].y;
                assert.deepEqual(ys, series.y, `${key} readings`);
                assert.equal(ascending(got.series[key].x), -1, `${key} goes back`);
                assert.equal(largestJump(ys), largestJump(series.y), key);
            }
        });
    }

    test('a shot compared with itself after a step back draws two traces that agree', () => {
        const a = deriveFromRecord(steppedBack(plain, { afterPoured: 28, backMs: 1650 }));
        const records = abRecords(FLOW_TOP_CHANNELS, { a, b: clean, offset: 0 });
        const keys = [...FLOW_TOP_CHANNELS, ...FLOW_TOP_CHANNELS.map(comparisonKey)];
        const data = alignChannels(records, keys);
        assert.equal(ascending(data[0]), -1);
        FLOW_TOP_CHANNELS.forEach((key, i) => {
            if (!records[key]) return;
            assert.equal(largestJump(data[i + 1]), largestJump(clean.series[key].y), key);
            const lastA = a.series[key].x.at(-1);
            const lastB = clean.series[key].x.at(-1);
            assert.ok(Math.abs(lastA - lastB) <= gap, `${key} ends at ${lastA} s, B at ${lastB} s`);
        });
    });
});
