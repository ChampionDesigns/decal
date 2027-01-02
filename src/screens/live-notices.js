import { MACHINE_STATE, MACHINE_SUBSTATE } from '../data/machine-state.js';
import { MACHINE_ERROR_WORDS, machineErrorFor } from '../data/machine-errors.js';
import { isCleaningOn } from '../lib/group-cleaning.js';
import { isRunning } from '../lib/live-targets.js';
import { TARE_STATUS } from '../stores/scale-tare-store.js';

export const NOTICE = Object.freeze({
    CONNECTION: 'connection',
    MACHINE_ERROR: 'machineError',
    FRONT_SWITCH: 'frontSwitch',
    OUT_OF_WATER: 'outOfWater',
    DESCALE_PENDING: 'descalePending',
    DESCALE_RUNNING: 'descaleRunning',
    PURGE_NEEDED: 'purgeNeeded',
    CLEANING_RUNNING: 'cleaningRunning',
    RINSE_NEEDED: 'rinseNeeded',
    SCALE_SILENT: 'scaleSilent',
    REFUSAL: 'refusal',
    COMMAND: 'command',
    TARE: 'tare',
    PROFILE_UPLOAD: 'profileUpload',
});

export const MACHINE_NOTICE_WORDS = Object.freeze({
    [NOTICE.MACHINE_ERROR]: Object.freeze({
        headline: MACHINE_ERROR_WORDS.unknownHeadline,
        remedy: MACHINE_ERROR_WORDS.report,
        status: MACHINE_ERROR_WORDS.status,
        chipTone: 'error',
        bannerTone: null,
    }),
    [NOTICE.FRONT_SWITCH]: Object.freeze({
        headline: 'Front switch is off',
        remedy: 'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.',
        status: 'Front switch off',
        chipTone: 'busy',
        bannerTone: null,
    }),
    [NOTICE.OUT_OF_WATER]: Object.freeze({
        headline: 'Out of water',
        remedy: 'Fill the water tank. The machine cannot heat or pour until it has water.',
        status: 'Out of water',
        chipTone: 'attention',
        bannerTone: 'water',
    }),
    [NOTICE.DESCALE_PENDING]: Object.freeze({
        headline: 'The descale is not finished',
        remedy: null,
        status: 'Descale not finished',
        chipTone: 'attention',
        bannerTone: null,
    }),
    [NOTICE.DESCALE_RUNNING]: Object.freeze({
        headline: 'The machine is descaling',
        remedy: null,
        status: 'Descaling',
        chipTone: 'active',
        bannerTone: null,
    }),
    [NOTICE.PURGE_NEEDED]: Object.freeze({
        headline: 'The pump needs a Piston Purge',
        remedy: 'Run the Piston Purge in Settings, under Maintenance.',
        status: 'Piston Purge needed',
        chipTone: 'attention',
        bannerTone: null,
    }),
    [NOTICE.CLEANING_RUNNING]: Object.freeze({
        headline: 'The group cleaning runs',
        remedy: 'Do not touch the portafilter.',
        status: 'Group Cleaning',
        chipTone: 'active',
        bannerTone: null,
    }),
    [NOTICE.RINSE_NEEDED]: Object.freeze({
        headline: 'The group needs a rinse',
        remedy: 'Cleaner can still be in the group. Rinse the group before the next drink.',
        status: 'Rinse needed',
        chipTone: 'attention',
        bannerTone: null,
    }),
});

export const SCALE_SILENT_WORDS = 'The scale gives no correct weight. The drink will not stop at its weight.';

export const DRINK_LOCK_WORDS = Object.freeze({
    pistonPurgeRunning: 'Off while the Piston Purge runs.',
    descale: 'Off until the descale is finished.',
});

const RESTING = new Set([MACHINE_STATE.IDLE, MACHINE_STATE.SCHED_IDLE]);

const believable = (reading) => Boolean(reading)
    && reading.stale !== true
    && typeof reading.state === 'string';

export function isFrontSwitchOff(reading) {
    return believable(reading)
        && RESTING.has(reading.state)
        && reading.substate === MACHINE_SUBSTATE.ERROR_FRONT_SWITCH_OFF;
}

export function isMachineError(reading) {
    if (!believable(reading)) return false;
    if (reading.state === MACHINE_STATE.ERROR) return true;
    return reading.substate !== MACHINE_SUBSTATE.ERROR_FRONT_SWITCH_OFF
        && machineErrorFor(reading.substate) !== null;
}

export function machineErrorBanner(substate, machineClass = null) {
    const entry = machineErrorFor(substate, machineClass);
    const report = { id: 'report', key: MACHINE_ERROR_WORDS.report };
    if (!entry) {
        const named = typeof substate === 'string' && substate !== '' && substate !== MACHINE_SUBSTATE.IDLE;
        return {
            code: null,
            headline: { key: MACHINE_ERROR_WORDS.unknownHeadline, params: undefined },
            lines: [
                ...(named ? [{ id: 'substate', text: substate }] : []),
                { id: 'meaning', key: MACHINE_ERROR_WORDS.unknownCause },
                report,
            ],
        };
    }
    if (entry.substate === MACHINE_SUBSTATE.ERROR_FRONT_SWITCH_OFF) {
        const words = MACHINE_NOTICE_WORDS[NOTICE.FRONT_SWITCH];
        return {
            code: entry.code,
            headline: { key: words.headline, params: undefined },
            lines: [{ id: 'action', key: words.remedy }, report],
        };
    }
    return {
        code: entry.code,
        headline: { key: MACHINE_ERROR_WORDS.headline, params: { name: entry.name, code: entry.code } },
        lines: [
            { id: 'meaning', key: entry.meaning },
            ...(entry.action ? [{ id: 'action', key: entry.action }] : []),
            ...(entry.powerCycle ? [
                {
                    id: 'power-cycle',
                    key: machineClass === 'de1' ? MACHINE_ERROR_WORDS.powerCycleDe1 : MACHINE_ERROR_WORDS.powerCycle,
                },
                { id: 'comes-back', key: MACHINE_ERROR_WORDS.comesBack },
            ] : []),
            ...(entry.report ? [report] : []),
        ],
    };
}

export function isOutOfWater(reading) {
    return believable(reading) && reading.state === MACHINE_STATE.NEEDS_WATER;
}

export function isPistonPurgeNeeded(purge, machineState = null) {
    return Boolean(purge) && purge.supported === true && purge.needed === true
        && machineState !== MACHINE_STATE.PISTON_PURGE && !isRunning(machineState);
}

export function groupCleaningNotice(supported, reading, status) {
    if (!supported || !believable(reading)) return null;
    if (reading.state === MACHINE_STATE.CLEANING) return NOTICE.CLEANING_RUNNING;
    return status?.rinseNecessary === true && !isCleaningOn(status) && !isRunning(reading.state)
        ? NOTICE.RINSE_NEEDED : null;
}

export function drinkLock(purge, machineState) {
    if (!purge || purge.supported !== true) return null;
    return machineState === MACHINE_STATE.PISTON_PURGE ? 'pistonPurgeRunning' : null;
}

const DRINK_STATES = new Set([
    MACHINE_STATE.ESPRESSO, MACHINE_STATE.HOT_WATER, MACHINE_STATE.STEAM, MACHINE_STATE.FLUSH,
]);

export function isDrinkRequestLocked(state, purge, machineState, descale = null) {
    return DRINK_STATES.has(state) && (descale !== null || drinkLock(purge, machineState) !== null);
}

const isAlert = (outcome) => Boolean(outcome) && Boolean(outcome.alert);

const isScaleOverTare = (s) => s.scaleSilent === true && s.tare?.status === TARE_STATUS.UNCONFIRMED;

export const NOTICE_ORDER = Object.freeze([
    Object.freeze({ notice: NOTICE.CONNECTION, when: (s) => s.connection === 'alert' }),
    Object.freeze({ notice: NOTICE.MACHINE_ERROR, when: (s) => s.machine === NOTICE.MACHINE_ERROR }),
    Object.freeze({ notice: NOTICE.FRONT_SWITCH, when: (s) => s.machine === NOTICE.FRONT_SWITCH }),
    Object.freeze({ notice: NOTICE.OUT_OF_WATER, when: (s) => s.machine === NOTICE.OUT_OF_WATER }),
    Object.freeze({ notice: NOTICE.REFUSAL, when: (s) => s.refusal === true }),
    Object.freeze({ notice: NOTICE.COMMAND, when: (s) => isAlert(s.command) }),
    Object.freeze({ notice: NOTICE.TARE, when: (s) => isAlert(s.tare) && !isScaleOverTare(s) }),
    Object.freeze({ notice: NOTICE.DESCALE_PENDING, when: (s) => s.machine === NOTICE.DESCALE_PENDING }),
    Object.freeze({ notice: NOTICE.DESCALE_RUNNING, when: (s) => s.machine === NOTICE.DESCALE_RUNNING }),
    Object.freeze({ notice: NOTICE.CLEANING_RUNNING, when: (s) => s.machine === NOTICE.CLEANING_RUNNING }),
    Object.freeze({ notice: NOTICE.PURGE_NEEDED, when: (s) => s.machine === NOTICE.PURGE_NEEDED }),
    Object.freeze({ notice: NOTICE.RINSE_NEEDED, when: (s) => s.machine === NOTICE.RINSE_NEEDED }),
    Object.freeze({
        notice: NOTICE.SCALE_SILENT,
        when: (s) => s.scaleSilent === true && !s.command && (!s.tare || isScaleOverTare(s)),
    }),
    Object.freeze({ notice: NOTICE.CONNECTION, when: (s) => s.connection === 'status' }),
    Object.freeze({ notice: NOTICE.COMMAND, when: (s) => Boolean(s.command) }),
    Object.freeze({ notice: NOTICE.TARE, when: (s) => Boolean(s.tare) }),
    Object.freeze({ notice: NOTICE.PROFILE_UPLOAD, when: (s) => Boolean(s.profileUpload) }),
]);

export function noticeFor(signals) {
    const s = signals ?? {};
    for (const row of NOTICE_ORDER) if (row.when(s)) return row.notice;
    return null;
}
