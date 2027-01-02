import { MACHINE_STATE, MACHINE_SUBSTATE } from '../data/machine-state.js';

const S = MACHINE_SUBSTATE;

export const PURGE_SEQUENCE = Object.freeze([
    S.PISTON_PURGE_CHECK,
    S.PISTON_PURGE_OPEN,
    S.PISTON_PURGE_FILL,
    S.PISTON_PURGE_FAST,
    S.PISTON_PURGE_BOTTOM,
    S.PISTON_PURGE_RETRACT_M1,
    S.PISTON_PURGE_WALK_M1,
    S.PISTON_PURGE_SEAT_M1,
    S.PISTON_PURGE_RETRACT_M2,
    S.PISTON_PURGE_WALK_M2,
    S.PISTON_PURGE_SEAT_M2,
    S.PISTON_PURGE_RETRACT_M2,
    S.PISTON_PURGE_WALK_M2,
    S.PISTON_PURGE_SEAT_M2,
    S.PISTON_PURGE_RETRACT_M1,
    S.PISTON_PURGE_WALK_M1,
    S.PISTON_PURGE_SEAT_M1,
    S.PISTON_PURGE_RETRACT_SLOW,
    S.PISTON_PURGE_FLUSH,
]);

export const PURGE_STEPS = PURGE_SEQUENCE.length;

export const PURGE_PHASE = Object.freeze({
    IDLE: 'idle',
    SENDING: 'sending',
    WAITING: 'waiting',
    QUEUED: 'queued',
    RUNNING: 'running',
    FINISHING: 'finishing',
    FINISHED: 'finished',
    REFUSED: 'refused',
    FAILED: 'failed',
});

export const REFUSAL = Object.freeze({
    FRONT_SWITCH: 'frontSwitch',
    MAINTENANCE: 'maintenance',
    NEEDS_SETUP: 'needsSetup',
    NO_WATER: 'noWater',
    NOT_IDLE: 'notIdle',
    UNKNOWN: 'unknown',
});

export const OUTCOME = Object.freeze({
    SUCCESS: 'success',
    SERVICE: 'service',
    RESULT: 'result',
    UNKNOWN: 'unknown',
});

export const UNKNOWN_OUTCOME = Object.freeze({ kind: OUTCOME.UNKNOWN, result: null });
export const STOPPED_OUTCOME = Object.freeze({ kind: OUTCOME.RESULT, result: 'stopped' });

const SHORT_SUBSTATES = Object.freeze({
    [S.PURGE_CHECK]: S.PISTON_PURGE_CHECK,
    [S.PURGE_OPEN]: S.PISTON_PURGE_OPEN,
    [S.PURGE_FILL]: S.PISTON_PURGE_FILL,
    [S.PURGE_FAST]: S.PISTON_PURGE_FAST,
    [S.PURGE_BOTTOM]: S.PISTON_PURGE_BOTTOM,
    [S.PURGE_RETRACT_M1]: S.PISTON_PURGE_RETRACT_M1,
    [S.PURGE_WALK_M1]: S.PISTON_PURGE_WALK_M1,
    [S.PURGE_SEAT_M1]: S.PISTON_PURGE_SEAT_M1,
    [S.PURGE_RETRACT_M2]: S.PISTON_PURGE_RETRACT_M2,
    [S.PURGE_WALK_M2]: S.PISTON_PURGE_WALK_M2,
    [S.PURGE_SEAT_M2]: S.PISTON_PURGE_SEAT_M2,
    [S.PURGE_RETRACT_SLOW]: S.PISTON_PURGE_RETRACT_SLOW,
    [S.PURGE_FLUSH]: S.PISTON_PURGE_FLUSH,
    [S.PURGE_DONE]: S.PISTON_PURGE_DONE,
});

export function purgeSubstate(substate) {
    return typeof substate === 'string' && Object.hasOwn(SHORT_SUBSTATES, substate)
        ? SHORT_SUBSTATES[substate]
        : substate;
}

export function nextStep(previous, named) {
    const substate = purgeSubstate(named);
    if (substate === S.PISTON_PURGE_DONE) return PURGE_STEPS;
    if (typeof substate !== 'string') return previous;
    const from = Math.max(0, previous);
    for (let i = from; i < PURGE_STEPS; i += 1) {
        if (PURGE_SEQUENCE[i] === substate) return i;
    }
    return previous;
}

export function stepFraction(step) {
    if (!Number.isInteger(step) || step < 0) return 0;
    return Math.min(1, (step + 1) / PURGE_STEPS);
}

export function isPurgeNeeded(status, substate = null) {
    if (status && typeof status === 'object' && status.purgeRequired === true) return true;
    return substate === S.PUMP_PURGE_NEEDED;
}

export function isPurgeQueued(reading) {
    return Boolean(reading)
        && reading.state === MACHINE_STATE.BUSY
        && reading.substate === S.PUMP_ZEROING;
}

export function isPurgeRunning(reading) {
    return Boolean(reading) && reading.state === MACHINE_STATE.PISTON_PURGE;
}

const RESTING = new Set([MACHINE_STATE.IDLE, MACHINE_STATE.SCHED_IDLE]);

export function refusalReason(before, after = null) {
    const readings = [after, before].filter(Boolean);
    if (readings.some((r) => r.substate === S.ERROR_FRONT_SWITCH_OFF)) return REFUSAL.FRONT_SWITCH;
    if (readings.some((r) => r.substate === S.ERROR_PUMP_NEEDS_CALIBRATION)) return REFUSAL.NEEDS_SETUP;
    if (readings.some((r) => r.state === MACHINE_STATE.NEEDS_WATER)) return REFUSAL.NO_WATER;
    if (before && isPurgeQueued(before)) return REFUSAL.MAINTENANCE;
    if (before && typeof before.state === 'string' && !RESTING.has(before.state)) return REFUSAL.NOT_IDLE;
    return REFUSAL.UNKNOWN;
}

export const REFUSAL_WORDS = Object.freeze({
    [REFUSAL.FRONT_SWITCH]: 'The machine refused: the front switch is off. Turn it on, then try again.',
    [REFUSAL.MAINTENANCE]: 'The machine refused: the pump is busy with maintenance. Try again when the machine is idle.',
    [REFUSAL.NEEDS_SETUP]: 'The machine refused: the pump needs setup. Call service.',
    [REFUSAL.NO_WATER]: 'Fill the water tank first.',
    [REFUSAL.NOT_IDLE]: 'The machine refused: it must be idle to start a Piston Purge.',
    [REFUSAL.UNKNOWN]: 'The machine refused. Check that it is idle, has water and its front switch is on, then try again.',
});

const SERVICE_RESULTS = new Set(['needsSetup', 'oldFirmware']);

export function purgeOutcome(status) {
    if (!status || typeof status !== 'object') return null;
    const result = typeof status.lastResult === 'string' ? status.lastResult : null;
    if (result === null || result === 'none') return null;
    if (result === 'done' && status.purgeRequired === false) return Object.freeze({ kind: OUTCOME.SUCCESS, result });
    if (SERVICE_RESULTS.has(result)) return Object.freeze({ kind: OUTCOME.SERVICE, result });
    return Object.freeze({ kind: OUTCOME.RESULT, result });
}

export const RESULT_WORDS = Object.freeze({
    done: 'Done',
    timeLimit: 'Time limit reached',
    stopped: 'Stopped',
    interrupted: 'Interrupted',
    needsSetup: 'Needs setup',
    notReady: 'Not ready',
    oldFirmware: 'Old firmware',
    stepFailed: 'Step failed',
    overPressure: 'Over pressure',
    outletBlocked: 'Outlet blocked',
    sensorFault: 'Sensor fault',
    lowWater: 'Low water',
    pumpFault: 'Pump fault',
});

export function resultLabel(result) {
    return Object.hasOwn(RESULT_WORDS, result) ? RESULT_WORDS[result] : null;
}

export const CAUSE_WORDS = Object.freeze({
    transport: 'Cause: Transport Mode.',
    service: 'Cause: service work on the pump.',
    readError: 'Cause: the machine could not read the pump state.',
});

export function causeLabel(cause) {
    return Object.hasOwn(CAUSE_WORDS, cause) ? CAUSE_WORDS[cause] : null;
}

const CAUSE_NAMES = Object.freeze(['none', 'transport', 'reserved', 'reserved', 'service', 'readError']);

const STAGE_NAMES = Object.freeze([
    null, 'check', 'open', 'fill', 'fast', 'bottom', 'retractM1', 'walkM1', 'seatM1',
    'retractM2', 'walkM2', 'seatM2', 'retractSlow', 'flush', 'done',
]);

const RESULT_NAMES = Object.freeze([
    'none', 'done', 'timeLimit', 'stopped', 'interrupted', 'needsSetup', 'notReady', 'oldFirmware',
    'stepFailed', 'overPressure', 'outletBlocked', 'sensorFault', 'lowWater', 'pumpFault',
]);

const isByte = (value) => Number.isInteger(value) && value >= 0 && value <= 0xFF;

const nameOf = (names, code) => (code < names.length ? names[code] : `unknown (${code})`);

export function flatPurgeStatus(body) {
    if (!body || typeof body !== 'object' || typeof body.required !== 'boolean') return null;
    const { cause, stage, lastResult } = body;
    if (!isByte(cause) || !isByte(stage) || !isByte(lastResult)) return null;
    const flag = body.required ? 1 : 0;
    return {
        purgeRequired: body.required,
        cause: nameOf(CAUSE_NAMES, cause),
        causeCode: cause,
        stage: nameOf(STAGE_NAMES, stage),
        stageCode: stage,
        lastResult: nameOf(RESULT_NAMES, lastResult),
        lastResultCode: lastResult,
        raw: (flag | (cause << 8) | (stage << 16) | (lastResult << 24)) >>> 0,
    };
}
