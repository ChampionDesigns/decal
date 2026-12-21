import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    SENSOR_TARGETS, RATIO_BAND, WIRE_MIN, WIRE_MAX_EXCLUSIVE, CORRECTION_PROBLEM,
    sensorTarget, readCalibrationValue, readingOf, averageReadings, previewCalibration,
    referenceRange, correctionProblem, correctionBody, resetProblem, resetBody,
    formatCalibration, sameCalibration,
} from '../src/lib/sensor-calibration.js';
import {
    createSensorCalibrationStore, SENSOR_LOAD, SENSOR_OUTCOME,
} from '../src/stores/sensor-calibration-store.js';
import { createReaTransport } from '../src/data/rea-transport.js';
import { steppedClocks } from './harness/stepped-clocks.js';
import { routeById } from '../src/data/rea-routes.js';

const BASE = 'http://machine.local:8080/api/v1';
const TEMPERATURE = sensorTarget('temperature');
const PRESSURE = sensorTarget('pressure');

const reply = (payload, status) => ({
    status,
    ok: status < 400,
    headers: { get: () => null },
    text: async () => (payload === null ? '' : JSON.stringify(payload)),
});

function fakeMachine({
    current = { flow: 1, pressure: 1, temperature: 0 },
    factory = { flow: 1, pressure: 1, temperature: 0 },
    failReads = false,
    putStatus = null,
    appliedThenStatus = null,
} = {}) {
    const machine = {
        current: { ...current }, factory: { ...factory }, calls: [], failReads, putStatus, appliedThenStatus,
    };
    machine.fetch = async (url, init = {}) => {
        const method = init.method ?? 'GET';
        const parsed = new URL(url);
        const target = parsed.pathname.split('/').pop();
        const sent = init.body ? JSON.parse(init.body) : null;
        machine.calls.push({ method, path: parsed.pathname, source: parsed.searchParams.get('source'), sent });
        if (!['flow', 'pressure', 'temperature'].includes(target)) return reply({ error: 'Unknown calibration target' }, 400);
        if (method === 'GET') {
            if (machine.failReads) return reply({ error: 'timeout' }, 504);
            const source = parsed.searchParams.get('source') ?? 'current';
            const store = source === 'factory' ? machine.factory : machine.current;
            return reply({
                target,
                source,
                de1ReportedValue: target === 'temperature' ? 0 : 1,
                measuredValue: store[target],
            }, 200);
        }
        if (machine.putStatus) return reply({ error: 'refused' }, machine.putStatus);
        const { de1ReportedValue: rep, measuredValue: meas } = sent ?? {};
        const finite = Number.isFinite(rep) && Number.isFinite(meas);
        const inRange = (v) => v >= -32768 && v < 32768;
        if (!finite || !inRange(rep) || !inRange(meas)) return reply({ error: 'bad values' }, 400);
        if (target !== 'temperature' && Math.round(rep * 65536) === 0) return reply({ error: 'zero' }, 400);
        if (target === 'temperature') machine.current[target] += meas - rep;
        else machine.current[target] *= meas / rep;
        if (machine.appliedThenStatus) return reply({ error: 'timeout' }, machine.appliedThenStatus);
        return reply(null, 202);
    };
    return machine;
}

function harness(options = {}) {
    const machine = fakeMachine(options);
    const transport = createReaTransport({ fetch: machine.fetch, baseUrl: BASE, timeoutMs: 0 });
    let clock = 100000;
    let machineClass = options.machineClass === undefined ? 'de1' : options.machineClass;
    const store = createSensorCalibrationStore({
        transport,
        machineClass: () => machineClass,
        ...(options.clocks ? null : { now: () => clock }),
    });
    return {
        machine,
        store,
        puts: () => machine.calls.filter((c) => c.method === 'PUT'),
        advance: (ms) => { clock += ms; options.clocks?.advance(ms); },
        setClass: (value) => { machineClass = value; },
    };
}

const frame = (fields) => ({ ok: true, ...fields });

describe('the sensor calibration rules', () => {
    test('two targets, each reading the machine sensor and not a frame setpoint', () => {
        assert.deepEqual(SENSOR_TARGETS.map((t) => [t.id, t.kind, t.readingKey]), [
            ['temperature', 'offset', 'groupTemperature'],
            ['pressure', 'ratio', 'pressure'],
        ]);
        const snapshot = frame({
            groupTemperature: 91.2, targetGroupTemperature: 94,
            pressure: 6.1, targetPressure: 10,
        });
        assert.equal(readingOf(TEMPERATURE, snapshot), 91.2);
        assert.equal(readingOf(PRESSURE, snapshot), 6.1);
    });

    test('the flow factor is not a target, because the machine stores it and does not apply it', () => {
        assert.equal(sensorTarget('flow'), null);
        assert.equal(correctionBody(sensorTarget('flow'), { current: 1, reported: 2, measured: 2.1 }), null);
    });

    test('each target carries the range that the machine stores', () => {
        assert.deepEqual({ ...TEMPERATURE.stored }, { min: -10, max: 10 });
        assert.deepEqual({ ...PRESSURE.stored }, { min: 0.2, max: 5 });
    });

    test('a frame with no reading, or no frame, gives no reading', () => {
        assert.equal(readingOf(PRESSURE, null), null);
        assert.equal(readingOf(PRESSURE, { ok: false, pressure: 6 }), null);
        assert.equal(readingOf(PRESSURE, frame({ pressure: { absent: 'noSource' } })), null);
    });

    test('the stored value is measuredValue of the matching target, in the wire range', () => {
        assert.equal(readCalibrationValue({ target: 'pressure', source: 'current', de1ReportedValue: 1, measuredValue: 0.97 }, 'pressure'), 0.97);
        assert.equal(readCalibrationValue({ target: 'temperature', de1ReportedValue: 0, measuredValue: -1.5 }, 'temperature'), -1.5);
        assert.equal(readCalibrationValue({ target: 'flow', measuredValue: 1 }, 'pressure'), null);
        assert.equal(readCalibrationValue({ target: 'flow', measuredValue: 40000 }, 'flow'), null);
        assert.equal(readCalibrationValue(null, 'flow'), null);
    });

    test('a capture averages the frames of the last five seconds and nothing older', () => {
        const samples = [
            { at: 0, value: 100 },
            { at: 6000, value: 6 },
            { at: 9000, value: 6.2 },
            { at: 11000, value: 6.4 },
        ];
        assert.equal(averageReadings(samples, 11000), 6.2);
        assert.equal(averageReadings(samples, 30000), null);
        assert.equal(averageReadings([], 0), null);
    });

    test('the preview is the firmware arithmetic: a ratio multiplies, an offset adds', () => {
        assert.ok(Math.abs(previewCalibration('ratio', 1.0, 6.1, 6.0) - 6.0 / 6.1) < 1e-12);
        assert.equal(previewCalibration('offset', 0.5, 92, 93.5), 2);
        assert.equal(previewCalibration('ratio', 1, 0, 6), null);
    });

    test('a ratio correction outside the band, a zero or an idle capture cannot be sent', () => {
        const base = { current: 1 };
        assert.equal(correctionProblem(PRESSURE, { ...base, reported: 6.1, measured: 6.0 }), null);
        assert.equal(correctionProblem(PRESSURE, { ...base, reported: 10, measured: 6.1 }), CORRECTION_PROBLEM.OUT_OF_BAND);
        assert.equal(correctionProblem(PRESSURE, { ...base, reported: 0, measured: 6 }), CORRECTION_PROBLEM.NOT_RUNNING);
        assert.equal(correctionProblem(PRESSURE, { ...base, reported: 2, measured: 0 }), CORRECTION_PROBLEM.ZERO_REFERENCE);
        assert.equal(correctionProblem(PRESSURE, { ...base, reported: null, measured: 2 }), CORRECTION_PROBLEM.NO_CAPTURE);
        assert.equal(correctionProblem(PRESSURE, { ...base, reported: 2, measured: null }), CORRECTION_PROBLEM.NO_REFERENCE);
        assert.equal(correctionProblem(PRESSURE, { current: null, reported: 2, measured: 2 }), CORRECTION_PROBLEM.NO_CURRENT);
    });

    test('a result outside the range that the machine stores cannot be sent', () => {
        const high = { current: 8, reported: 92.5, measured: 94.6 };
        assert.equal(correctionProblem(TEMPERATURE, high), CORRECTION_PROBLEM.OUT_OF_MACHINE);
        assert.equal(correctionBody(TEMPERATURE, high), null);
        assert.equal(correctionProblem(TEMPERATURE, { current: 8, reported: 92.5, measured: 94.5 }), null);
        assert.equal(correctionProblem(TEMPERATURE, { current: -8, reported: 92.5, measured: 90.5 }), null);
        assert.equal(correctionProblem(TEMPERATURE, { current: -8, reported: 92.5, measured: 90.4 }), CORRECTION_PROBLEM.OUT_OF_MACHINE);
        assert.equal(correctionProblem(PRESSURE, { current: 4.9, reported: 6, measured: 6.6 }), CORRECTION_PROBLEM.OUT_OF_MACHINE);
        assert.equal(correctionProblem(PRESSURE, { current: 0.25, reported: 6, measured: 4.6 }), CORRECTION_PROBLEM.OUT_OF_MACHINE);
        assert.equal(correctionProblem(PRESSURE, { current: 4.5, reported: 6, measured: 6.6 }), null);
    });

    test('a temperature reference must be within five degrees of the captured reading', () => {
        for (const current of [0, 1.1, -3.7]) {
            for (const reported of [92.5, 92.3, 88.7, 20.3]) {
                const at = (delta) => Number((reported + delta).toFixed(1));
                for (const delta of [-5, 5, -4.9, 4.9, 0]) {
                    const values = { current, reported, measured: at(delta) };
                    assert.equal(correctionProblem(TEMPERATURE, values), null, `${current} ${reported} ${delta}`);
                    assert.ok(correctionBody(TEMPERATURE, values), `${current} ${reported} ${delta}`);
                }
                for (const delta of [-5.1, 5.1, -20, 20]) {
                    const values = { current, reported, measured: at(delta) };
                    assert.equal(correctionProblem(TEMPERATURE, values), CORRECTION_PROBLEM.OUT_OF_BAND, `${current} ${reported} ${delta}`);
                    assert.equal(correctionBody(TEMPERATURE, values), null, `${current} ${reported} ${delta}`);
                }
            }
        }
        const typo = { current: 0, reported: 92.5, measured: 9.25 };
        assert.equal(correctionProblem(TEMPERATURE, typo), CORRECTION_PROBLEM.OUT_OF_BAND);
        assert.equal(correctionBody(TEMPERATURE, typo), null);
    });

    test('the five degree limit applies to temperature only', () => {
        assert.equal(correctionProblem(PRESSURE, { current: 1, reported: 8, measured: 10.6 }), null);
        assert.equal(correctionProblem(PRESSURE, { current: 1, reported: 8, measured: 6 }), null);
        assert.equal(PRESSURE.referenceBand, undefined);
        assert.equal(TEMPERATURE.referenceBand, 5);
    });

    test('a value outside the signed fixed-point range the app accepts cannot be sent', () => {
        assert.equal(correctionProblem(TEMPERATURE, { current: 0, reported: 90, measured: WIRE_MAX_EXCLUSIVE }), CORRECTION_PROBLEM.OUT_OF_WIRE);
        assert.equal(correctionProblem(TEMPERATURE, { current: 0, reported: WIRE_MIN - 1, measured: 90 }), CORRECTION_PROBLEM.OUT_OF_WIRE);
        assert.equal(correctionProblem(TEMPERATURE, { current: 32000, reported: 0.5, measured: 1000 }), CORRECTION_PROBLEM.OUT_OF_WIRE);
        assert.equal(correctionBody(TEMPERATURE, { current: 0, reported: 90, measured: 40000 }), null);
    });

    test('the write body is the captured reading and the reference, nothing else', () => {
        assert.deepEqual(
            { ...correctionBody(PRESSURE, { current: 1, reported: 6.1, measured: 6.0 }) },
            { de1ReportedValue: 6.1, measuredValue: 6.0 },
        );
        assert.deepEqual(
            { ...correctionBody(TEMPERATURE, { current: 0.5, reported: 92, measured: 93.5 }) },
            { de1ReportedValue: 92, measuredValue: 93.5 },
        );
    });

    test('the reference range is the ratio band around the capture, inside the wire range', () => {
        const range = referenceRange(PRESSURE, 8, 1);
        assert.equal(range.min, 6);
        assert.equal(range.max, 10.64);
        assert.ok(range.min / 8 >= RATIO_BAND.min && range.max / 8 <= RATIO_BAND.max);
        assert.equal(referenceRange(PRESSURE, 0, 1), null);
        const offset = referenceRange(TEMPERATURE, 90, 0);
        assert.ok(offset.min >= WIRE_MIN && offset.max < WIRE_MAX_EXCLUSIVE);
    });

    test('the reference range keeps the result inside the range that the machine stores', () => {
        const temperature = referenceRange(TEMPERATURE, 92.5, 0);
        assert.equal(temperature.min, 87.5);
        assert.equal(temperature.max, 97.5);
        const shifted = referenceRange(TEMPERATURE, 92.5, 8);
        assert.equal(shifted.min, 87.5);
        assert.equal(shifted.max, 94.5);
        const low = referenceRange(TEMPERATURE, 92.5, -8);
        assert.equal(low.min, 90.5);
        assert.equal(low.max, 97.5);
        const between = referenceRange(TEMPERATURE, 92.34, 0);
        assert.equal(between.min, 87.4);
        assert.equal(between.max, 97.3);
        const pressure = referenceRange(PRESSURE, 8, 4.5);
        assert.equal(pressure.min, 6);
        assert.equal(pressure.max, 8.88);
        assert.equal(referenceRange(TEMPERATURE, 92.5, null), null, 'no stored value, no range');
        for (const current of [1.1, 0.3, 0.1, 5.4, -9.9, -3.7, 9.9]) {
            for (const reported of [20.3, 92.3, 92.5, 88.7]) {
                const r = referenceRange(TEMPERATURE, reported, current);
                for (const measured of [r.min, r.max]) {
                    assert.equal(correctionProblem(TEMPERATURE, { current, reported, measured }), null,
                        `temperature ${current} ${reported} ${measured}`);
                }
            }
        }
        for (const current of [0.21, 0.97, 1.07, 3.3, 4.99]) {
            for (const reported of [0.5, 2.3, 6.1, 9.4]) {
                const r = referenceRange(PRESSURE, reported, current);
                for (const measured of [r.min, r.max]) {
                    assert.equal(correctionProblem(PRESSURE, { current, reported, measured }), null,
                        `pressure ${current} ${reported} ${measured}`);
                }
            }
        }
        for (const [target, reported, current] of [[TEMPERATURE, 92.5, 0], [TEMPERATURE, 92.5, 8], [PRESSURE, 8, 4.5], [PRESSURE, 6.1, 1]]) {
            const r = referenceRange(target, reported, current);
            for (const measured of [r.min, r.max]) {
                assert.equal(correctionProblem(target, { current, reported, measured }), null, `${target.id} ${measured}`);
            }
        }
    });

    test('a reset to factory writes the current value and the factory value, and is refused at factory', () => {
        assert.deepEqual({ ...resetBody(PRESSURE, { current: 0.9, factory: 1.02 }) },
            { de1ReportedValue: 0.9, measuredValue: 1.02 });
        assert.equal(resetProblem(PRESSURE, { current: 1.02, factory: 1.02 + 1e-7 }), CORRECTION_PROBLEM.AT_FACTORY);
        assert.equal(resetProblem(PRESSURE, { current: 0, factory: 1 }), CORRECTION_PROBLEM.NOT_RUNNING);
        assert.deepEqual({ ...resetBody(TEMPERATURE, { current: 0, factory: -1.5 }) },
            { de1ReportedValue: 0, measuredValue: -1.5 });
        assert.ok(sameCalibration(1, 1 + 1e-7));
    });

    test('the display form', () => {
        assert.equal(formatCalibration('ratio', 0.98361), '0.9836');
        assert.equal(formatCalibration('offset', 1.5), '+1.50');
        assert.equal(formatCalibration('offset', -0.25), '−0.25');
        assert.equal(formatCalibration('ratio', null), '—');
    });

    test('both routes are in the route table with their path, verb and body keys', () => {
        const get = routeById('getMachineCalibrationByTarget');
        const put = routeById('putMachineCalibrationByTarget');
        assert.equal(get.route, '/machine/calibration/<target>');
        assert.deepEqual(put.body.schema.requiredKeys, ['de1ReportedValue', 'measuredValue']);
        assert.equal(put.successStatus, '202');
    });
});

describe('the sensor calibration store', () => {
    test('load reads current and factory for temperature and pressure on a DE1, and never flow', async () => {
        const h = harness({ current: { flow: 1.01, pressure: 0.98, temperature: 0.5 }, factory: { flow: 1, pressure: 1, temperature: 0 } });
        await h.store.load();
        const { targets } = h.store.get();
        assert.equal(targets.pressure.load, SENSOR_LOAD.READY);
        assert.equal(targets.pressure.current, 0.98);
        assert.equal(targets.pressure.factory, 1);
        assert.equal(targets.temperature.current, 0.5);
        assert.equal(targets.flow, undefined);
        assert.deepEqual(h.machine.calls.map((c) => `${c.path.split('/').pop()}:${c.source}`), [
            'temperature:current', 'temperature:factory',
            'pressure:current', 'pressure:factory',
        ]);
    });

    test('a flow write is refused by the store and sends nothing', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ flow: 2 }));
        assert.equal(h.store.capture('flow'), null);
        assert.equal((await h.store.correct('flow', 2.1)).outcome, SENSOR_OUTCOME.INVALID);
        assert.equal((await h.store.resetToFactory('flow')).outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.machine.calls.filter((c) => c.path.endsWith('/flow')).length, 0);
    });

    test('a reference typed in error that the machine would clamp is not sent', async () => {
        const h = harness({ current: { flow: 1, pressure: 1, temperature: 0 } });
        await h.store.load();
        h.store.observe(frame({ groupTemperature: 92.5 }));
        h.store.capture('temperature');
        const result = await h.store.correct('temperature', 9.25);
        assert.equal(result.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 0);
        assert.equal(h.store.get().targets.temperature.current, 0);
    });

    test('a temperature reference more than five degrees from the capture is not sent', async () => {
        for (const refused of [97.6, 87.4]) {
            const h = harness();
            await h.store.load();
            h.store.observe(frame({ groupTemperature: 92.5 }));
            h.store.capture('temperature');
            const result = await h.store.correct('temperature', refused);
            assert.equal(result.outcome, SENSOR_OUTCOME.INVALID, String(refused));
            assert.equal(h.puts().length, 0, String(refused));
            assert.equal(h.store.get().targets.temperature.current, 0, String(refused));
        }
        for (const [accepted, offset] of [[97.5, 5], [87.5, -5]]) {
            const h = harness();
            await h.store.load();
            h.store.observe(frame({ groupTemperature: 92.5 }));
            h.store.capture('temperature');
            const result = await h.store.correct('temperature', accepted);
            assert.equal(result.outcome, SENSOR_OUTCOME.WRITTEN, String(accepted));
            assert.deepEqual(h.puts().map((c) => c.sent), [{ de1ReportedValue: 92.5, measuredValue: accepted }]);
            assert.equal(h.store.get().targets.temperature.current, offset);
        }
    });

    test('a capture after a write uses only the frames that came after the write', async () => {
        const h = harness();
        await h.store.load();
        for (let i = 0; i < 5; i += 1) {
            h.store.observe(frame({ pressure: 6.1 }));
            h.advance(200);
        }
        h.store.capture('pressure');
        assert.equal(h.store.get().live.pressure, 6.1);
        const pending = h.store.correct('pressure', 6.0);
        assert.equal(h.puts().length, 1, 'the write is out');
        assert.equal(h.store.get().live.pressure ?? null, null, 'the live reading of the old factor is cleared when the write is sent');
        const during = frame({ pressure: 6.1 });
        h.store.observe(during);
        assert.equal((await pending).outcome, SENSOR_OUTCOME.WRITTEN);
        h.store.observe(during);
        assert.equal(h.store.get().live.pressure ?? null, null);
        assert.equal(h.store.capture('pressure'), null, 'no frame after the write yet');
        h.advance(100);
        h.store.observe(frame({ pressure: 6.0 }));
        h.advance(500);
        assert.equal(h.store.capture('pressure'), 6.0);
        const second = await h.store.correct('pressure', 6.0);
        assert.equal(second.outcome, SENSOR_OUTCOME.WRITTEN);
        assert.ok(Math.abs(h.store.get().targets.pressure.current - 6.0 / 6.1) < 1e-9,
            'a gauge that agrees after the first write leaves the factor where it is');
    });

    test('a reset clears the frames of the old value too', async () => {
        const h = harness({ current: { flow: 1, pressure: 0.9, temperature: 0 }, factory: { flow: 1, pressure: 1, temperature: 0 } });
        await h.store.load();
        h.store.observe(frame({ pressure: 6.1 }));
        assert.equal((await h.store.resetToFactory('pressure')).outcome, SENSOR_OUTCOME.WRITTEN);
        assert.equal(h.store.capture('pressure'), null);
    });

    test('one frame seen twice is one sample', async () => {
        const h = harness();
        const one = frame({ pressure: 6 });
        h.store.observe(one);
        h.store.observe(one);
        h.store.observe(one);
        h.store.observe(frame({ pressure: 9 }));
        h.store.observe(one);
        assert.equal(h.store.capture('pressure'), 7.5);
    });

    test('a frame from before a write that the feed hands over again is not a sample', async () => {
        const h = harness();
        await h.store.load();
        const old = frame({ pressure: 6.1 });
        h.store.observe(old);
        h.store.capture('pressure');
        assert.equal((await h.store.correct('pressure', 6.0)).outcome, SENSOR_OUTCOME.WRITTEN);
        h.store.observe(old);
        assert.equal(h.store.capture('pressure'), null);
    });

    test('two loads asked at the same time share one set of reads', async () => {
        const h = harness({});
        const [a, b] = [h.store.load(), h.store.load()];
        assert.equal(a, b);
        await Promise.all([a, b]);
        assert.equal(h.machine.calls.length, 4);
        await h.store.load();
        assert.equal(h.machine.calls.length, 8, 'a load after the first one ends reads again');
    });

    test('a read that fails marks the target unavailable', async () => {
        const h = harness({ failReads: true });
        await h.store.load();
        assert.equal(h.store.get().targets.pressure.load, SENSOR_LOAD.UNAVAILABLE);
    });

    test('on a Bengle or an unknown machine nothing is read and nothing is written', async () => {
        for (const machineClass of ['bengle', null]) {
            const h = harness({ machineClass });
            await h.store.load();
            h.store.observe(frame({ pressure: 6.1 }));
            h.store.capture('pressure');
            const corrected = await h.store.correct('pressure', 6.0);
            const reset = await h.store.resetToFactory('pressure');
            assert.equal(corrected.outcome, SENSOR_OUTCOME.UNSUPPORTED);
            assert.equal(reset.outcome, SENSOR_OUTCOME.UNSUPPORTED);
            assert.equal(h.machine.calls.length, 0, `${machineClass}: no request at all`);
        }
    });

    test('a capture takes the machine reading, not the setpoint, and one confirm is one write', async () => {
        const h = harness();
        await h.store.load();
        for (let i = 0; i < 5; i += 1) {
            h.store.observe(frame({ pressure: 6.0 + i * 0.05, targetPressure: 10, flow: 2, groupTemperature: 92 }));
            h.advance(1000);
        }
        const captured = h.store.capture('pressure');
        assert.ok(Math.abs(captured - 6.1) < 1e-9, 'the mean of the five frames, not the 10 bar limiter');
        const result = await h.store.correct('pressure', 6.0);
        assert.equal(result.outcome, SENSOR_OUTCOME.WRITTEN);
        assert.equal(h.puts().length, 1);
        assert.ok(h.puts()[0].path.endsWith('/machine/calibration/pressure'));
        assert.equal(h.puts()[0].sent.de1ReportedValue, captured);
        assert.equal(h.puts()[0].sent.measuredValue, 6.0);
        const after = h.store.get().targets.pressure;
        assert.ok(Math.abs(after.current - 6.0 / 6.1) < 1e-9, 'the store reads the new value back');
        assert.equal(after.captured, null, 'the capture is spent, so a second confirm cannot repeat it');
        const again = await h.store.correct('pressure', 6.0);
        assert.equal(again.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 1);
    });

    test('a second write while one runs is refused', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ pressure: 2 }));
        h.store.capture('pressure');
        const first = h.store.correct('pressure', 2.1);
        const second = await h.store.correct('pressure', 2.1);
        assert.equal(second.outcome, SENSOR_OUTCOME.BUSY);
        assert.equal((await first).outcome, SENSOR_OUTCOME.WRITTEN);
        assert.equal(h.puts().length, 1);
    });

    test('a correction out of the band is not sent', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ pressure: 10 }));
        h.store.capture('pressure');
        const result = await h.store.correct('pressure', 6.1);
        assert.equal(result.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 0);
    });

    test('an idle capture is not sent', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ pressure: 0 }));
        h.store.capture('pressure');
        assert.equal((await h.store.correct('pressure', 6)).outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 0);
    });

    test('a temperature correction adds the difference', async () => {
        const h = harness({ current: { flow: 1, pressure: 1, temperature: 0.5 } });
        await h.store.load();
        h.store.observe(frame({ groupTemperature: 92 }));
        h.store.capture('temperature');
        await h.store.correct('temperature', 93.5);
        assert.equal(h.store.get().targets.temperature.current, 2);
    });

    test('frames older than five seconds are not captured', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ pressure: 9 }));
        h.advance(6000);
        assert.equal(h.store.capture('pressure'), null);
    });

    test('reset to factory reads again, then writes once and lands on the factory value', async () => {
        const h = harness({ current: { flow: 1, pressure: 0.9, temperature: 0 }, factory: { flow: 1, pressure: 1.02, temperature: 0 } });
        await h.store.load();
        h.machine.current.pressure = 0.95;
        const result = await h.store.resetToFactory('pressure');
        assert.equal(result.outcome, SENSOR_OUTCOME.WRITTEN);
        assert.equal(h.puts().length, 1);
        assert.deepEqual(h.puts()[0].sent, { de1ReportedValue: 0.95, measuredValue: 1.02 },
            'the write is made against the value read just before it');
        assert.ok(Math.abs(h.store.get().targets.pressure.current - 1.02) < 1e-9);
        const twice = await h.store.resetToFactory('pressure');
        assert.equal(twice.outcome, SENSOR_OUTCOME.INVALID, 'at factory there is nothing to write');
        assert.equal(h.puts().length, 1);
    });

    test('a refused or failed write is reported and the value is not changed', async () => {
        for (const [status, outcome] of [[400, SENSOR_OUTCOME.REFUSED], [504, SENSOR_OUTCOME.FAILED]]) {
            const h = harness({ putStatus: status });
            await h.store.load();
            h.store.observe(frame({ pressure: 2 }));
            h.store.capture('pressure');
            const result = await h.store.correct('pressure', 2.1);
            assert.equal(result.outcome, outcome);
            assert.equal(h.store.get().result.outcome, outcome);
            assert.equal(h.store.get().targets.pressure.current, 1);
            assert.equal(h.store.get().writing, null);
            assert.equal(h.store.get().targets.pressure.captured, status === 400 ? 2 : null,
                'a refused write keeps the capture, a failed one spends it');
        }
    });

    test('a write that failed after the machine took it cannot be sent a second time', async () => {
        const h = harness({ appliedThenStatus: 504 });
        await h.store.load();
        h.store.observe(frame({ pressure: 2 }));
        h.store.capture('pressure');
        const first = await h.store.correct('pressure', 2.2);
        assert.equal(first.outcome, SENSOR_OUTCOME.FAILED);
        assert.ok(Math.abs(h.store.get().targets.pressure.current - 1.1) < 1e-9, 'the page read the target again');
        assert.equal(h.store.get().targets.pressure.captured, null);
        const again = await h.store.correct('pressure', 2.2);
        assert.equal(again.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 1);
    });

    test('a confirm whose values changed before the write sends nothing', async () => {
        const h = harness({ current: { flow: 1, pressure: 1.05, temperature: 0 } });
        await h.store.load();
        h.machine.current.pressure = 1.1;
        const reset = await h.store.resetToFactory('pressure', { current: 1.05, factory: 1 });
        assert.equal(reset.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 0);

        h.store.observe(frame({ pressure: 6 }));
        h.store.capture('pressure');
        const correct = await h.store.correct('pressure', 6.3, { current: 1.05, captured: 6 });
        assert.equal(correct.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 0);
        const shown = { current: 1.1, captured: 6 };
        const sent = await h.store.correct('pressure', 6.3, shown);
        assert.equal(sent.outcome, SENSOR_OUTCOME.WRITTEN);
        assert.equal(h.puts().length, 1);
    });

    test('a confirm shown before a machine forget sends nothing after it', async () => {
        const h = harness({ current: { flow: 1, pressure: 1.05, temperature: 0 } });
        await h.store.load();
        const shown = { generation: h.store.get().generation, current: 1.05, factory: 1 };
        h.store.forget();
        await h.store.load();
        const reset = await h.store.resetToFactory('pressure', shown);
        assert.equal(reset.outcome, SENSOR_OUTCOME.INVALID);
        assert.equal(h.puts().length, 0);
    });

    test('a wall clock that steps back does not drop the samples or freeze the live reading', async () => {
        const clocks = steppedClocks();
        try {
            const h = harness({ clocks });
            await h.store.load();
            h.store.observe(frame({ pressure: 6 }));
            assert.equal(h.store.get().live.pressure, 6);
            h.advance(1000);
            clocks.stepWall(-3000);
            h.store.observe(frame({ pressure: 7 }));
            assert.equal(h.store.get().live.pressure, 7);
            assert.equal(h.store.reading('pressure'), 6.5);
        } finally {
            clocks.restore();
        }
    });

    test('a feed that lapses clears the live reading and the samples', () => {
        const h = harness();
        h.store.observe(frame({ pressure: 6 }));
        assert.equal(h.store.get().live.pressure, 6);
        h.store.lapse();
        assert.equal(h.store.get().live.pressure, null);
        assert.equal(h.store.capture('pressure'), null);
    });

    for (const [how, cut] of [
        ['a link loss', (h) => h.store.lapse()],
        ['a machine change', (h) => h.store.forget()],
    ]) {
        test(`a capture taken before ${how} is not used after it`, async () => {
            const h = harness();
            await h.store.load();
            for (let i = 0; i < 5; i += 1) {
                h.store.observe(frame({ pressure: 6.1, temperature: 92 }));
                h.advance(1000);
            }
            h.store.capture('pressure');
            h.store.capture('temperature');
            const entry = h.store.get().targets.pressure;
            const shown = {
                generation: h.store.get().generation, current: entry.current, captured: entry.captured,
            };
            cut(h);
            await h.store.load();
            h.store.observe(frame({ pressure: 6.1, temperature: 92 }));
            assert.equal(h.store.get().targets.pressure.captured, null);
            assert.equal(h.store.get().targets.temperature.captured, null);
            assert.equal((await h.store.correct('pressure', 6.0, shown)).outcome, SENSOR_OUTCOME.INVALID);
            assert.equal((await h.store.correct('pressure', 6.0)).outcome, SENSOR_OUTCOME.INVALID);
            assert.equal(h.puts().length, 0);

            h.store.capture('pressure');
            assert.equal((await h.store.correct('pressure', 6.0)).outcome, SENSOR_OUTCOME.WRITTEN);
            assert.equal(h.puts().length, 1);
        });
    }

    test('a watched machine feed that goes stale or closes clears every capture', () => {
        const listeners = new Set();
        const feed = {
            subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
            send(state) { for (const listener of listeners) listener(state); },
        };
        const h = harness();
        const unwatch = h.store.watch(feed);
        for (const state of [
            { status: 'stale', receivedAt: 1, staleLatched: true, sourceOpen: false },
            { status: 'stale', receivedAt: 1 },
            { status: 'unavailable', receivedAt: 1 },
            { status: 'never', receivedAt: null },
        ]) {
            h.store.observe(frame({ pressure: 6.1 }));
            h.store.capture('pressure');
            feed.send({ status: 'live', receivedAt: 1, value: frame({ pressure: 6.1 }) });
            assert.ok(Number.isFinite(h.store.get().targets.pressure.captured), 'a live frame keeps the capture');
            feed.send(state);
            assert.equal(h.store.get().targets.pressure.captured, null, state.status);
        }
        unwatch();
        assert.equal(listeners.size, 0);
        h.store.watch(feed);
        h.store.stop();
        assert.equal(listeners.size, 0);
    });

    test('a lapse with no capture publishes nothing new', () => {
        const h = harness();
        h.store.lapse();
        const version = h.store.get().version;
        h.store.lapse();
        assert.equal(h.store.get().version, version);
    });

    test('forget clears the values and the samples', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ pressure: 2 }));
        h.store.forget();
        assert.equal(h.store.get().targets.pressure.load, SENSOR_LOAD.NOT_LOADED);
        assert.equal(h.store.capture('pressure'), null);
    });

    test('the live reading repaints at most once a second', () => {
        const h = harness();
        let paints = 0;
        h.store.subscribe(() => { paints += 1; });
        const start = paints;
        for (let i = 0; i < 10; i += 1) {
            h.store.observe(frame({ pressure: 6 }));
            h.advance(100);
        }
        assert.equal(paints - start, 1);
        assert.equal(h.store.get().live.pressure, 6);
    });
});
