import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { deriveFromRecord, deriveFromBuffer } from '../src/lib/shot-derivation.js';
import { createShotBuffer } from '../src/stores/shot-buffer.js';
import { readShotStateFrame, SHOT_STATE } from '../src/stores/feed-readers.js';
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
        assert.deepEqual(data[0], [...got.axis.t]);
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

/** Volume is flow over time, so it can differ by the peak flow times the time difference. */
function volumeLimit(got, clean) {
    const late = Math.max(...got.axis.t.map((t, i) => Math.abs(t - clean.axis.t[i])));
    return Math.max(...clean.series.flow.y) * late + 1e-9;
}

function assertSameReadings(got, clean, key) {
    const ys = got.series[key].y;
    const expected = clean.series[key].y;
    if (key !== 'volume') {
        assert.deepEqual(ys, expected, `${key} readings`);
        return;
    }
    const limit = volumeLimit(got, clean);
    assert.equal(ys.length, expected.length);
    ys.forEach((y, i) => assert.ok(Math.abs(y - expected[i]) <= limit,
        `volume ${i} is ${y} mL against ${expected[i]} mL`));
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
                assertSameReadings(got, clean, key);
                assert.equal(ascending(got.series[key].x), -1, `${key} goes back`);
                if (key === 'volume') assert.ok(largestJump(ys) <= largestJump(series.y) + volumeLimit(got, clean));
                else assert.equal(largestJump(ys), largestJump(series.y), key);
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

/** The record with the stamps of chosen pouring samples moved by `ms` from the one before. */
function restamped(record, moves) {
    let poured = 0;
    let previous = null;
    const measurements = record.measurements.map((row) => {
        const machine = row.machine;
        const state = machine?.state;
        const index = state && isPouring(state.state, state.substate) ? poured++ : -1;
        let ms = Date.parse(machine.timestamp);
        if (moves.has(index) && previous !== null) ms = previous + moves.get(index);
        previous = Date.parse(machine.timestamp);
        return { ...row, machine: { ...machine, timestamp: new Date(ms).toISOString() } };
    });
    return { ...record, measurements };
}

describe('stamps out of order by less than a sample do not stretch the shot', () => {
    const plain = load(SHOT_A);
    const clean = deriveFromRecord(plain);
    const gap = largestInterval(clean.axis.t);
    const moves = new Map();
    for (let i = 0; i < 20; i += 1) moves.set(20 + i * 12, -(1 + (i % 5)));
    const got = deriveFromRecord(restamped(plain, moves));

    test('twenty reversals of 1 to 5 ms keep every sample in order', () => {
        assert.equal(got.counts.inShot, clean.counts.inShot);
        assert.equal(ascending(got.axis.t), -1);
    });

    test('the shot ends where it ended, and each reading stays within one sample of its time', () => {
        assert.ok(Math.abs(got.axis.t.at(-1) - clean.axis.t.at(-1)) < 0.001,
            `ends at ${got.axis.t.at(-1)} s against ${clean.axis.t.at(-1)} s`);
        got.axis.t.forEach((t, i) => assert.ok(Math.abs(t - clean.axis.t[i]) <= gap, `sample ${i}`));
    });
});

describe('a single stamp far ahead does not stretch the shot twice', () => {
    const plain = load(SHOT_A);
    const clean = deriveFromRecord(plain);
    const gap = largestInterval(clean.axis.t);
    const got = deriveFromRecord(restamped(plain, new Map([[60, 3600 * 1000]])));

    test('every sample is placed in order after the outlier', () => {
        assert.equal(got.counts.inShot, clean.counts.inShot);
        assert.equal(ascending(got.axis.t), -1);
    });

    test('the rest of the shot follows the outlier at the shot cadence', () => {
        const span = got.axis.t.at(-1);
        assert.ok(span <= clean.axis.t.at(-1) + 3600 + gap, `span ${span} s`);
    });
});

describe('a step back right after the first sample', () => {
    const plain = load(SHOT_A);
    const clean = deriveFromRecord(plain);
    const got = deriveFromRecord(steppedBack(plain, { afterPoured: 1, backMs: 500 }));

    test('every sample is placed and the axis never goes back', () => {
        assert.equal(got.counts.inShot, clean.counts.inShot);
        assert.equal(ascending(got.axis.t), -1);
    });
});

/** The record without the samples that come before the first pouring one. */
function fromFirstPour(record) {
    const first = record.measurements.findIndex((row) => {
        const state = row.machine?.state;
        return state && isPouring(state.state, state.substate);
    });
    return { ...record, measurements: record.measurements.slice(first) };
}

describe('a step back inside the first pour interval keeps the shot time', () => {
    const cases = [
        { name: 'with the lead-in samples', record: load(SHOT_A) },
        { name: 'from the first pouring sample', record: fromFirstPour(load(SHOT_A)) },
    ];

    for (const { name, record } of cases) {
        const clean = deriveFromRecord(record);
        const gap = largestInterval(clean.axis.t);

        for (const backMs of [500, 3000]) {
            const got = deriveFromRecord(steppedBack(record, { afterPoured: 1, backMs }));
            const label = `${name}, back ${backMs} ms after 1 sample`;

            test(`${label}: every sample is placed in order`, () => {
                assert.equal(got.ok, true, got.reason);
                assert.equal(got.counts.inShot, clean.counts.inShot);
                assert.equal(got.counts.steppedBack, 1);
                assert.equal(ascending(got.axis.t), -1, `the axis goes back at ${ascending(got.axis.t)}`);
            });

            test(`${label}: each reading stays within one sample of its time`, () => {
                got.axis.t.forEach((t, i) => {
                    assert.ok(Math.abs(t - clean.axis.t[i]) <= gap,
                        `sample ${i} at ${t} s, recorded at ${clean.axis.t[i]} s`);
                });
            });

            test(`${label}: the shot ends within one sample of the clean shot`, () => {
                const end = got.axis.t.at(-1);
                const cleanEnd = clean.axis.t.at(-1);
                assert.ok(Math.abs(end - cleanEnd) <= gap, `ends at ${end} s against ${cleanEnd} s`);
            });

            test(`${label}: no trace gains a jump`, () => {
                for (const key of Object.keys(clean.series)) {
                    assertSameReadings(got, clean, key);
                    assert.equal(ascending(got.series[key].x), -1, `${key} goes back`);
                }
            });
        }
    }
});

describe('a forward jump in a short lead-in does not set the cadence', () => {
    const plain = load(SHOT_A);
    const first = plain.measurements.findIndex((row) => isPouring(row.machine.state.state, row.machine.state.substate));
    const trimmed = { ...plain, measurements: plain.measurements.slice(first - 2) };
    const moved = (row, ms) => ({
        ...row,
        machine: { ...row.machine, timestamp: new Date(Date.parse(row.machine.timestamp) + ms).toISOString() },
    });
    const record = {
        ...trimmed,
        measurements: trimmed.measurements.map((row, i) => {
            if (i === 1) return moved(row, 3000);
            return i > 2 ? moved(row, -5000) : row;
        }),
    };
    const clean = deriveFromRecord(trimmed);
    const got = deriveFromRecord(record);
    const gap = largestInterval(clean.axis.t);

    test('every sample is placed in order', () => {
        assert.equal(got.counts.inShot, clean.counts.inShot);
        assert.equal(ascending(got.axis.t), -1);
    });

    test('the shot ends within one sample of the clean shot', () => {
        const end = got.axis.t.at(-1);
        assert.ok(Math.abs(end - clean.axis.t.at(-1)) <= gap, `ends at ${end} s against ${clean.axis.t.at(-1)} s`);
    });
});

for (const { name, record } of [
    { name: 'after 28 samples', record: steppedBack(load(SHOT_A), { afterPoured: 28, backMs: 1650 }) },
    { name: 'after 1 sample', record: steppedBack(load(SHOT_A), { afterPoured: 1, backMs: 3000 }) },
    { name: 'after 1 sample with no lead-in', record: steppedBack(fromFirstPour(load(SHOT_A)), { afterPoured: 1, backMs: 3000 }) },
]) describe(`the live walk places a stepped clock as the stored record does, ${name}`, () => {
    const first = record.measurements[0].machine;
    const frame = readShotStateFrame({
        event: 'state',
        timestamp: first.timestamp,
        shotId: record.id,
        state: SHOT_STATE.PREHEATING,
        machineState: first.state.state,
        machineSubstate: first.state.substate,
        profileFrame: 0,
        scaleConnected: true,
        scaleLost: false,
    });

    test('same axis and counts on both paths', () => {
        const buffer = createShotBuffer();
        buffer.noteShotState(frame);
        for (const row of record.measurements) buffer.addSample(row);
        const live = deriveFromBuffer(buffer, { record });
        const stored = deriveFromRecord(record);
        assert.equal(live.ok, true, live.reason);
        assert.ok(stored.counts.steppedBack > 0);
        assert.deepEqual([...live.axis.t], [...stored.axis.t]);
        assert.equal(live.counts.steppedBack, stored.counts.steppedBack);
        assert.equal(live.counts.inShot, stored.counts.inShot);
    });
});
