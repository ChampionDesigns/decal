import { MACHINE_STATE, MACHINE_SUBSTATE } from '../data/machine-state.js';

export const NOTICE = Object.freeze({
    CONNECTION: 'connection',
    FRONT_SWITCH: 'frontSwitch',
    OUT_OF_WATER: 'outOfWater',
    REFUSAL: 'refusal',
    COMMAND: 'command',
    TARE: 'tare',
});

export const MACHINE_NOTICE_WORDS = Object.freeze({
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

export function isOutOfWater(reading) {
    return believable(reading) && reading.state === MACHINE_STATE.NEEDS_WATER;
}

const isAlert = (outcome) => Boolean(outcome) && Boolean(outcome.alert);

export const NOTICE_ORDER = Object.freeze([
    Object.freeze({ notice: NOTICE.CONNECTION, when: (s) => s.connection === 'alert' }),
    Object.freeze({ notice: NOTICE.FRONT_SWITCH, when: (s) => s.machine === NOTICE.FRONT_SWITCH }),
    Object.freeze({ notice: NOTICE.OUT_OF_WATER, when: (s) => s.machine === NOTICE.OUT_OF_WATER }),
    Object.freeze({ notice: NOTICE.REFUSAL, when: (s) => s.refusal === true }),
    Object.freeze({ notice: NOTICE.COMMAND, when: (s) => isAlert(s.command) }),
    Object.freeze({ notice: NOTICE.TARE, when: (s) => isAlert(s.tare) }),
    Object.freeze({ notice: NOTICE.CONNECTION, when: (s) => s.connection === 'status' }),
    Object.freeze({ notice: NOTICE.COMMAND, when: (s) => Boolean(s.command) }),
    Object.freeze({ notice: NOTICE.TARE, when: (s) => Boolean(s.tare) }),
]);

export function noticeFor(signals) {
    const s = signals ?? {};
    for (const row of NOTICE_ORDER) if (row.when(s)) return row.notice;
    return null;
}
