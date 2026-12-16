/**
 * The DE1 sensor calibration rules: what the machine reads, what a write does, and what
 * may be sent. A write is a correction, not a set.
 */

export const SENSOR_KIND = Object.freeze({ RATIO: 'ratio', OFFSET: 'offset' });

export const SENSOR_TARGETS = Object.freeze([
    Object.freeze({
        id: 'temperature', kind: SENSOR_KIND.OFFSET, readingKey: 'groupTemperature',
        unit: '°C', step: 0.1, heading: 'Temperature',
        referenceBand: 5,
        stored: Object.freeze({ min: -10, max: 10 }),
    }),
    Object.freeze({
        id: 'pressure', kind: SENSOR_KIND.RATIO, readingKey: 'pressure',
        unit: 'bar', step: 0.01, heading: 'Pressure',
        stored: Object.freeze({ min: 0.2, max: 5 }),
    }),
]);

export const WIRE_MIN = -32768;
export const WIRE_MAX_EXCLUSIVE = 32768;
const WIRE_SCALE = 65536;

export const RATIO_BAND = Object.freeze({ min: 0.75, max: 1.33 });

export const SAMPLE_WINDOW_MS = 5000;

export const CORRECTION_PROBLEM = Object.freeze({
    NO_CURRENT: 'noCurrent',
    NO_CAPTURE: 'noCapture',
    NO_REFERENCE: 'noReference',
    OUT_OF_WIRE: 'outOfWire',
    NOT_RUNNING: 'notRunning',
    ZERO_REFERENCE: 'zeroReference',
    OUT_OF_BAND: 'outOfBand',
    OUT_OF_MACHINE: 'outOfMachine',
    AT_FACTORY: 'atFactory',
});

export function sensorTarget(id) {
    return SENSOR_TARGETS.find((target) => target.id === id) ?? null;
}

export const inWire = (value) => Number.isFinite(value)
    && value >= WIRE_MIN && value < WIRE_MAX_EXCLUSIVE;

const encodesZero = (value) => Math.round(value * WIRE_SCALE) === 0;

export const sameCalibration = (a, b) => Number.isFinite(a) && Number.isFinite(b)
    && Math.round(a * WIRE_SCALE) === Math.round(b * WIRE_SCALE);

export function readCalibrationValue(body, targetId) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    if (body.target !== targetId) return null;
    return inWire(body.measuredValue) ? body.measuredValue : null;
}

export function readingOf(target, snapshot) {
    if (!target || !snapshot || typeof snapshot !== 'object' || snapshot.ok !== true) return null;
    const value = snapshot[target.readingKey];
    return Number.isFinite(value) ? value : null;
}

export function averageReadings(samples, now, windowMs = SAMPLE_WINDOW_MS) {
    if (!Array.isArray(samples)) return null;
    const fresh = samples.filter((sample) => sample
        && Number.isFinite(sample.value) && Number.isFinite(sample.at)
        && sample.at <= now && now - sample.at <= windowMs);
    if (fresh.length === 0) return null;
    return fresh.reduce((sum, sample) => sum + sample.value, 0) / fresh.length;
}

export function previewCalibration(kind, current, reported, measured) {
    if (![current, reported, measured].every(Number.isFinite)) return null;
    if (kind === SENSOR_KIND.OFFSET) return current + (measured - reported);
    if (encodesZero(reported)) return null;
    return current * (measured / reported);
}

const STORED_SLACK = 1e-9;

const outsideReferenceBand = (target, reported, measured) => Number.isFinite(target?.referenceBand)
    && Math.abs(measured - reported) > target.referenceBand + STORED_SLACK;

const storedProblem = (target, value) => target?.stored
    && (value < target.stored.min - STORED_SLACK || value > target.stored.max + STORED_SLACK);

export function referenceRange(target, reported, current) {
    if (!target || !Number.isFinite(reported) || !Number.isFinite(current)) return null;
    let low = WIRE_MIN;
    let high = WIRE_MAX_EXCLUSIVE - 1 / WIRE_SCALE;
    const narrow = (a, b) => {
        low = Math.max(low, Math.min(a, b));
        high = Math.min(high, Math.max(a, b));
    };
    if (target.kind === SENSOR_KIND.RATIO) {
        if (encodesZero(reported) || encodesZero(current)) return null;
        narrow(reported * RATIO_BAND.min, reported * RATIO_BAND.max);
        narrow(reported * (target.stored.min / current), reported * (target.stored.max / current));
    } else {
        narrow(reported + (target.stored.min - current), reported + (target.stored.max - current));
    }
    if (Number.isFinite(target.referenceBand)) {
        narrow(reported - target.referenceBand, reported + target.referenceBand);
    }
    const decimals = String(target.step).split('.')[1]?.length ?? 0;
    const round = (value) => Number(value.toFixed(decimals));
    const min = round(Math.ceil(low / target.step - 1e-9) * target.step);
    const max = round(Math.floor(high / target.step + 1e-9) * target.step);
    if (min > max) return null;
    return Object.freeze({ min, max, step: target.step, unit: target.unit });
}

export function correctionProblem(target, { current, reported, measured } = {}) {
    if (!Number.isFinite(current)) return CORRECTION_PROBLEM.NO_CURRENT;
    if (!Number.isFinite(reported)) return CORRECTION_PROBLEM.NO_CAPTURE;
    if (!Number.isFinite(measured)) return CORRECTION_PROBLEM.NO_REFERENCE;
    if (!inWire(reported) || !inWire(measured)) return CORRECTION_PROBLEM.OUT_OF_WIRE;
    if (target?.kind === SENSOR_KIND.RATIO) {
        if (encodesZero(reported)) return CORRECTION_PROBLEM.NOT_RUNNING;
        if (encodesZero(measured)) return CORRECTION_PROBLEM.ZERO_REFERENCE;
        const ratio = measured / reported;
        if (ratio < RATIO_BAND.min || ratio > RATIO_BAND.max) return CORRECTION_PROBLEM.OUT_OF_BAND;
    }
    const next = previewCalibration(target?.kind, current, reported, measured);
    if (!inWire(next)) return CORRECTION_PROBLEM.OUT_OF_WIRE;
    if (outsideReferenceBand(target, reported, measured)) return CORRECTION_PROBLEM.OUT_OF_BAND;
    if (storedProblem(target, next)) return CORRECTION_PROBLEM.OUT_OF_MACHINE;
    return null;
}

export function correctionBody(target, values) {
    if (!target || correctionProblem(target, values) !== null) return null;
    return Object.freeze({ de1ReportedValue: values.reported, measuredValue: values.measured });
}

export function resetProblem(target, { current, factory } = {}) {
    if (!Number.isFinite(current)) return CORRECTION_PROBLEM.NO_CURRENT;
    if (!inWire(current) || !inWire(factory)) return CORRECTION_PROBLEM.OUT_OF_WIRE;
    if (sameCalibration(current, factory)) return CORRECTION_PROBLEM.AT_FACTORY;
    if (target?.kind === SENSOR_KIND.RATIO && encodesZero(current)) return CORRECTION_PROBLEM.NOT_RUNNING;
    return null;
}

export function resetBody(target, values) {
    if (!target || resetProblem(target, values) !== null) return null;
    return Object.freeze({ de1ReportedValue: values.current, measuredValue: values.factory });
}

export function formatCalibration(kind, value) {
    if (!Number.isFinite(value)) return '—';
    if (kind === SENSOR_KIND.OFFSET) return `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(2)}`;
    return value.toFixed(4);
}

export function formatReading(target, value) {
    if (!target || !Number.isFinite(value)) return '—';
    const decimals = String(target.step).split('.')[1]?.length ?? 0;
    return value.toFixed(decimals);
}
