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
import { routeById } from '../src/data/rea-routes.js';

const BASE = 'http://machine.local:8080/api/v1';
const TEMPERATURE = sensorTarget('temperature');
const PRESSURE = sensorTarget('pressure');
const FLOW = sensorTarget('flow');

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
        now: () => clock,
    });
    return {
        machine,
        store,
        puts: () => machine.calls.filter((c) => c.method === 'PUT'),
        advance: (ms) => { clock += ms; },
        setClass: (value) => { machineClass = value; },
    };
}

const frame = (fields) => ({ ok: true, ...fields });

describe('the sensor calibration rules', () => {
    test('three targets, each reading the machine sensor and not a frame setpoint', () => {
        assert.deepEqual(SENSOR_TARGETS.map((t) => [t.id, t.kind, t.readingKey]), [
            ['temperature', 'offset', 'groupTemperature'],
            ['pressure', 'ratio', 'pressure'],
            ['flow', 'ratio', 'flow'],
        ]);
        const snapshot = frame({
            groupTemperature: 91.2, targetGroupTemperature: 94,
            pressure: 6.1, targetPressure: 10,
            flow: 2.2, targetFlow: 4,
        });
        assert.equal(readingOf(TEMPERATURE, snapshot), 91.2);
        assert.equal(readingOf(PRESSURE, snapshot), 6.1);
        assert.equal(readingOf(FLOW, snapshot), 2.2);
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
        assert.equal(correctionProblem(FLOW, { ...base, reported: 2, measured: 0 }), CORRECTION_PROBLEM.ZERO_REFERENCE);
        assert.equal(correctionProblem(FLOW, { ...base, reported: null, measured: 2 }), CORRECTION_PROBLEM.NO_CAPTURE);
        assert.equal(correctionProblem(FLOW, { ...base, reported: 2, measured: null }), CORRECTION_PROBLEM.NO_REFERENCE);
        assert.equal(correctionProblem(FLOW, { current: null, reported: 2, measured: 2 }), CORRECTION_PROBLEM.NO_CURRENT);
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
        const range = referenceRange(PRESSURE, 8);
        assert.equal(range.min, 6);
        assert.equal(range.max, 10.64);
        assert.ok(range.min / 8 >= RATIO_BAND.min && range.max / 8 <= RATIO_BAND.max);
        assert.equal(referenceRange(PRESSURE, 0), null);
        const offset = referenceRange(TEMPERATURE, 90);
        assert.ok(offset.min >= WIRE_MIN && offset.max < WIRE_MAX_EXCLUSIVE);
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
    test('load reads current and factory for each target on a DE1', async () => {
        const h = harness({ current: { flow: 1.01, pressure: 0.98, temperature: 0.5 }, factory: { flow: 1, pressure: 1, temperature: 0 } });
        await h.store.load();
        const { targets } = h.store.get();
        assert.equal(targets.pressure.load, SENSOR_LOAD.READY);
        assert.equal(targets.pressure.current, 0.98);
        assert.equal(targets.pressure.factory, 1);
        assert.equal(targets.temperature.current, 0.5);
        assert.equal(targets.flow.current, 1.01);
        assert.deepEqual(h.machine.calls.map((c) => `${c.path.split('/').pop()}:${c.source}`), [
            'temperature:current', 'temperature:factory',
            'pressure:current', 'pressure:factory',
            'flow:current', 'flow:factory',
        ]);
    });

    test('two loads asked at the same time share one set of reads', async () => {
        const h = harness({});
        const [a, b] = [h.store.load(), h.store.load()];
        assert.equal(a, b);
        await Promise.all([a, b]);
        assert.equal(h.machine.calls.length, 6);
        await h.store.load();
        assert.equal(h.machine.calls.length, 12, 'a load after the first one ends reads again');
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
        h.store.observe(frame({ flow: 2 }));
        h.store.capture('flow');
        const first = h.store.correct('flow', 2.1);
        const second = await h.store.correct('flow', 2.1);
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
            h.store.observe(frame({ flow: 2 }));
            h.store.capture('flow');
            const result = await h.store.correct('flow', 2.1);
            assert.equal(result.outcome, outcome);
            assert.equal(h.store.get().result.outcome, outcome);
            assert.equal(h.store.get().targets.flow.current, 1);
            assert.equal(h.store.get().writing, null);
            assert.equal(h.store.get().targets.flow.captured, status === 400 ? 2 : null,
                'a refused write keeps the capture, a failed one spends it');
        }
    });

    test('a write that failed after the machine took it cannot be sent a second time', async () => {
        const h = harness({ appliedThenStatus: 504 });
        await h.store.load();
        h.store.observe(frame({ flow: 2 }));
        h.store.capture('flow');
        const first = await h.store.correct('flow', 2.2);
        assert.equal(first.outcome, SENSOR_OUTCOME.FAILED);
        assert.ok(Math.abs(h.store.get().targets.flow.current - 1.1) < 1e-9, 'the page read the target again');
        assert.equal(h.store.get().targets.flow.captured, null);
        const again = await h.store.correct('flow', 2.2);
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

    test('a feed that lapses clears the live reading and the samples', () => {
        const h = harness();
        h.store.observe(frame({ pressure: 6 }));
        assert.equal(h.store.get().live.pressure, 6);
        h.store.lapse();
        assert.equal(h.store.get().live.pressure, null);
        assert.equal(h.store.capture('pressure'), null);
    });

    test('forget clears the values and the samples', async () => {
        const h = harness();
        await h.store.load();
        h.store.observe(frame({ flow: 2 }));
        h.store.forget();
        assert.equal(h.store.get().targets.flow.load, SENSOR_LOAD.NOT_LOADED);
        assert.equal(h.store.capture('flow'), null);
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
