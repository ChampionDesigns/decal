import { MACHINE_STATE, MACHINE_SUBSTATE } from '../data/machine-state.js';
import { NOTICE, MACHINE_NOTICE_WORDS, isFrontSwitchOff } from '../screens/live-notices.js';
import { formatCeilingDuration } from './profile-totals.js';
import { TANK_UNIT, tankDecimals, toDisplayLevel } from './tank-volume.js';

export const DESCALE_STATE = Object.freeze({
    COOLDOWN: MACHINE_STATE.COOLDOWN,
    DESCALING: MACHINE_STATE.DESCALING,
    RINSE: MACHINE_STATE.WATER_PATH_RINSE,
});
export const DESCALE_PENDING = MACHINE_SUBSTATE.DESCALE_PENDING;
export const DESCALE_TOO_HOT = MACHINE_SUBSTATE.ERROR_TOO_HOT_FOR_DESCALE;
export const GUIDED_DESCALE = 'guidedDescale';

export const PROGRESS_FULL = 100;

export const PHASE = Object.freeze({ COOLDOWN: 'cooldown', ACID: 'acid', RINSE: 'rinse' });

export const ACTION = Object.freeze({
    CONFIRM: 1,
    ACID_IN: 2,
    ADD_ACID: 3,
    FINISH: 4,
    CLEAR: 5,
    CLEAR_CONFIRMED: 6,
    EXTRA_RINSE: 7,
    CONTINUE: 8,
    NO_TANK: 9,
});

export const COMMAND = Object.freeze({ START: 'start', CONFIRM: 'confirm', STOP: 'stop', DONE: 'done' });
export const REFUSAL = Object.freeze({ CONFIRM: 'confirm', COMMAND: 'command', FRONT_SWITCH: 'frontSwitch' });
export const BUTTON = Object.freeze({ MAIN: 'main', PLAIN: 'plain', DANGER: 'danger', LINK: 'link' });

export const TANK_BAR = Object.freeze({ EMPTY: 'empty', READS: 'reads', LEVEL: 'level' });
export const STEP_MARK = Object.freeze({ NOW: 'now' });

export const SCREEN = Object.freeze({
    WAITING: 'waiting',
    START: 'start',
    PLAIN_WATER: 'plain-water',
    COOLING: 'cooling',
    COOLED: 'cooled',
    ACID_IN: 'acid-in',
    DESCALING: 'descaling',
    PASS_OFFER: 'pass-offer',
    FRESH_WATER: 'fresh-water',
    RINSING: 'rinsing',
    FINAL_WATER: 'final-water',
    CHECK_TANK: 'check-tank',
    RINSE_FAILED: 'rinse-failed',
    CLEAR_WARNING: 'clear-warning',
    UNFINISHED: 'unfinished',
    OPEN: 'open',
    UNKNOWN: 'unknown',
    FINISHING: 'finishing',
    ENDED: 'ended',
});

export const DESCALE_PAGE = Object.freeze({
    PLAIN: 'plain', GUIDED: 'guided', UPDATE: 'update', WAITING: 'waiting',
});

export function descalePage(machineClass, guided) {
    if (machineClass === 'de1') return DESCALE_PAGE.PLAIN;
    if (machineClass !== 'bengle') return DESCALE_PAGE.WAITING;
    return guided === true ? DESCALE_PAGE.GUIDED : DESCALE_PAGE.UPDATE;
}

const STEP = Object.freeze({ NONE: 0, COOL: 1, CHECK: 2, ACID_IN: 3, ACID_LAST: 5, FINAL: 8, DONE: 9, HOLD: 10 });

const PROMPT = Object.freeze({
    PLAIN_WATER: 1,
    ACID_IN: 2,
    PASS_OFFER: 3,
    FRESH_WATER: 4,
    FINAL_WATER: 5,
    RINSE_FAILED: 6,
    CLEAR_WARNING: 7,
    CHECK_TANK: 8,
});

const ANSWER_FIRST = new Set([PROMPT.FRESH_WATER, PROMPT.FINAL_WATER, PROMPT.CHECK_TANK]);

const PUMP_STATES = Object.freeze({
    2: DESCALE_STATE.COOLDOWN, 4: DESCALE_STATE.DESCALING, 5: DESCALE_STATE.DESCALING, 7: DESCALE_STATE.RINSE,
});

const STAGE = Object.freeze({
    PLAIN_WATER: 1, COOLING: 2, ACID_IN: 3, DESCALING: 4, FRESH_WATER: 5, RINSING: 6, FINAL_WATER: 7,
});

const CAUSE = Object.freeze({ TOO_HOT: 2, NO_TANK: 4, LOW_LEVEL: 5, NO_POWER: 6, NOT_READY: 7, NO_TEMPERATURE: 23, HEATER_ON: 27, STOPPED: 31 });
const CANNOT_GO_ON = new Set([CAUSE.NO_TANK, CAUSE.LOW_LEVEL, CAUSE.NO_POWER, CAUSE.NOT_READY, 8]);
const CAN_GO_AWAY = new Set([...CANNOT_GO_ON, 9, 10, CAUSE.NO_TEMPERATURE]);
const TANK = Object.freeze({ READY: 1, TAKE_OUT: 2, OUT: 3, READS: 4, LOW: 5, NOT_FULL: 6 });
const TANK_BLOCKS = new Set([TANK.TAKE_OUT, TANK.OUT, TANK.READS, TANK.LOW]);
const TANK_FULL_MM = 65;
const LEVEL = Object.freeze({ SUPPORT: 2, SERVICE: 3 });
const RESULT = Object.freeze({ NONE: 0, COMPLETE: 1, NO_ACID: 2, UNLOCKED: 3 });
const ACID_MIX = Object.freeze({ grams: 50, litres: 1 });

export const CAUSE_WORDS = Object.freeze({
    1: 'This app is too old. Update it.',
    2: 'The machine is too hot. Let it cool down.',
    3: 'Acid can still be in the machine. Rinse it first.',
    4: 'The water tank is out.',
    5: 'The water tank is low.',
    6: 'No mains power. Check the front switch.',
    7: 'The pump is not ready.',
    8: 'The machine has a fault.',
    9: 'A firmware update waits. Finish it first.',
    10: 'The machine could not save its progress. Try again.',
    11: 'The cool-down is too long ago. Start again.',
    12: 'Not enough water comes out. Check that the water tank is full and pushed in all the way. Then try again. If it happens again, contact support.',
    13: 'The machine is still too warm. Something can block the steam wand, and it can be hot. Turn the machine off and wait until the wand is cold. Then clean the steam tip, put it back on, and start again.',
    20: 'The pressure was too high.',
    21: 'A water path is blocked.',
    22: 'The machine got too warm with acid in it.',
    23: 'A temperature sensor does not work.',
    24: 'A pressure sensor does not work.',
    25: 'A valve does not work.',
    26: 'The pump does not work.',
    27: 'A heater did not switch off. Turn the machine off at the wall.',
    28: 'A step took too long. Did only a little water come out of the steam wand? Then something can block it. Keep the jug under it. Put a cloth around the steam tip and unscrew it slowly: water with acid can spray. Clean the tip, rinse your hands with water, and put the tip back on. Did the wand give water as usual? Then do not open the steam tip.',
    29: 'The time for this pass ended.',
    30: 'The descale took more than 3 hours.',
    31: 'You stopped the descale.',
    32: 'The machine lost power.',
    33: 'An old app asked for a descale. Update it.',
});

const LEVEL_WORDS = Object.freeze({
    [LEVEL.SUPPORT]: 'Contact support.',
    [LEVEL.SERVICE]: 'The machine needs service.',
});

const PUMP_BUSY = 'The pump is busy. Wait a few seconds. Then press Start again.';
const HEATS_NOW = 'The machine heats up. Wait until it is ready. Then press Start again.';
const HEATS = 'The machine now heats up. Some water and steam can come out of the steam wand. Keep the jug under it.';
const HEATS_EARLY = 'When the front switch is on, the machine heats up now. Some water and steam can come out of the steam wand. Put a jug under it.';
const MESSAGES = Object.freeze({
    1: 'Water flows better now.',
    2: 'Water flows normally.',
    3: 'Some limescale is left. Contact support.',
});

const REFUSED_WORDS = Object.freeze({
    COMMAND: 'The machine did not accept this.',
    ACID: 'Take the water tank out, check that it has {litres} L and put it back. Then press again.',
    LOW_LEVEL: 'Add water to the water tank and push it in all the way. Then press again.',
    TANK: 'Take the water tank out, put it back and push it in all the way. Then press again.',
    TANK_OUT: 'The water tank is out. Put it back. Then press again.',
    LOW_ACID: 'The water tank is low. Add acid mix. Then press again.',
    NO_MORE_RINSES: 'No more tries now. Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch. The rinse goes on after the start.',
});

const END_REFUSED = 'One water path is not rinsed, and the machine does not pump through it again. Only "Unlock without a rinse" ends the descale. Contact support first.';
const RINSE_ALLOWED = 'One more rinse is allowed. Press Try again.';

const isRecord = (body) => Boolean(body) && typeof body === 'object' && !Array.isArray(body);
const numberOr = (value, other) => (typeof value === 'number' && Number.isFinite(value) ? value : other);

export function readDescaleStatus(body) {
    if (!isRecord(body) || !Number.isInteger(body.step)) return null;
    return Object.freeze({
        step: body.step,
        prompt: numberOr(body.prompt, 0),
        promptNumber: numberOr(body.promptNumber, 0),
        passes: numberOr(body.passes, 0),
        acidFlag: body.acidFlag === true,
        exposure: numberOr(body.exposure, null),
        recommendedLevel: numberOr(body.recommendedLevel, 0),
        cause: numberOr(body.cause, 0),
        progress: numberOr(body.progress, null),
        flowReference: numberOr(body.flowReference, null),
        flowLast: numberOr(body.flowLast, null),
        plannedPause: typeof body.plannedPause === 'boolean' ? body.plannedPause : null,
        plannedPauseSeconds: numberOr(body.plannedPauseSeconds, null),
        tankCheck: numberOr(body.tankCheck, null),
    });
}

export function readDescaleRecord(body) {
    if (!isRecord(body) || !Number.isInteger(body.result)) return null;
    return Object.freeze({ result: body.result, message: numberOr(body.message, 0) });
}

export const isTankMissing = (status) => TANK_BLOCKS.has(status.tankCheck);

export const isTankCheck = (status) => status.prompt === PROMPT.CHECK_TANK;

export const isAnswerFirst = (status) => ANSWER_FIRST.has(status.prompt);

export const pauseSecondsOf = (status) => (status.prompt === 0 && status.plannedPause ? status.plannedPauseSeconds : null);

export const isWaterChanged = (status, before) => status.prompt === PROMPT.FINAL_WATER
    || (before && !status.prompt && status.step >= STEP.FINAL);

export function isEndRefused(status, last, before) {
    if (status.prompt === PROMPT.CLEAR_WARNING) return before;
    if (status.prompt !== PROMPT.RINSE_FAILED) return false;
    return last?.prompt === PROMPT.FINAL_WATER ? !CAN_GO_AWAY.has(status.cause) : before;
}

export const causeAtStart = ({ cause }) => (cause === CAUSE.STOPPED ? 0 : cause);

export const isBeforeAcid = (status) => status.step < STEP.CHECK || (status.step === STEP.CHECK && status.prompt !== 0);

export const isAfterCooldown = (status) => status.step === STEP.CHECK && !status.prompt && !status.acidFlag;

export const isDescaleOver = (status) => status.step === STEP.NONE && !status.acidFlag;

const isTankCause = (cause) => cause === CAUSE.NO_TANK || cause === CAUSE.LOW_LEVEL;

function causeWords(cause) {
    if (!cause) return null;
    return CAUSE_WORDS[cause] ? { key: CAUSE_WORDS[cause] } : { key: 'Cause {n}', params: { n: cause } };
}

function recordWords(record) {
    switch (record?.result) {
        case RESULT.COMPLETE: {
            const message = MESSAGES[record.message] ?? null;
            return { heading: 'Descale complete', lines: message ? [HEATS, message] : [HEATS], last: message };
        }
        case RESULT.NO_ACID: return { heading: 'The descale ended', lines: [HEATS], last: null };
        case RESULT.UNLOCKED: {
            const text = 'Do not drink the first water.';
            return { heading: 'The machine is unlocked', lines: [HEATS, text], last: text };
        }
        default: return { heading: 'The descale ended', lines: [], last: null };
    }
}

const RUNNING_STATES = new Set(Object.values(DESCALE_STATE));

export function isDescalePending(supported, reading) {
    return supported === true && Boolean(reading) && reading.stale !== true
        && reading.state === MACHINE_STATE.IDLE && reading.substate === DESCALE_PENDING;
}

export function isDescaleState(supported, state) {
    return supported === true && RUNNING_STATES.has(state);
}

export function descaleLock(supported, reading) {
    return isDescalePending(supported, reading) || isDescaleState(supported, reading?.state) ? 'descale' : null;
}

export function descaleSleepLock(supported, state, tankCheck = false) {
    return isDescaleState(supported, state) || (supported === true && tankCheck) ? 'descale' : null;
}

const line = (key, params) => (params ? { key, params } : { key });
const mixLine = (key) => line(key, ACID_MIX);
const asLine = (entry) => (typeof entry === 'string' ? line(entry) : entry);
const button = (id, label, command, kind = BUTTON.PLAIN) => ({ id, label, command, kind });
const start = (phase) => ({ kind: COMMAND.START, phase });
const stop = (id, label, question, confirm, detail = null) => ({
    ...button(id, label, { kind: COMMAND.STOP }), ask: { question, detail, confirm, cancel: 'Continue', danger: true },
});
const END_HEATS = 'The machine heats up after you press End. Put a jug under the steam wand first.';
const endButton = () => stop('end', 'End the descale', 'End the descale?', 'End', END_HEATS);
const stopFirstButton = () => stop('stop', 'Stop the descale', 'Stop the descale?', 'Stop');
const stopButton = () => stop('stop', 'Stop and rinse', 'Stop and rinse?', 'Stop and rinse');
const stopRinseButton = () => stop('stop', 'Stop the rinse', 'Stop the rinse?', 'Stop', 'You must start the rinse again.');

const screen = (name, heading, { stage = null, cause = 0, before = [], steps = [], after = [], buttons = [] } = {}) => ({
    name,
    stage,
    heading: heading === null ? null : line(heading),
    alerts: [],
    cause: causeWords(cause),
    before: before.map(asLine),
    steps: steps.map(asLine),
    after: after.map(asLine),
    buttons,
});

const EMPTY_JUG = 'Remove and empty the jug and the drip tray.';
const EMPTY_JUGS = 'Remove and empty the jugs and the drip tray.';
const RINSE_JUGS = 'Remove and rinse the jugs and the drip tray.';
const TAKE_JUG = 'Remove the jug and the drip tray.';
const TAKE_JUGS = 'Remove the jugs and the drip tray.';
const EMPTY_TANK = 'Take the water tank out and empty it.';
const RINSE_TANK = 'Take the water tank out, also when it is full. Empty it and rinse it.';
const OLD_WATER = 'The old water can have acid in it. Do not add fresh water to it.';
const PLAIN_IN = 'Fill the water tank with plain water. Put it back.';
const FRESH_IN = 'Fill it to the top with fresh water. Push it back in all the way.';
const TRAY_IN = 'Put the drip tray back.';
const TRAY_AND_JUG = 'Put the drip tray back. Put a jug under the steam wand.';
const FINISH_HEATS = 'Warning: After you press Finish, the machine heats up. Hot water and steam can come out of the steam wand. Do not touch it.';
const WAND_IN = 'Put the wand in the large jug.';
const JUG_BACK = 'Put the drip tray and the jug back.';
const JUGS_BACK = 'Put the drip tray and the jugs back.';
const LEAVE_IN = 'Leave the water tank, the drip tray and the jugs in place.';
const LEAVE_IN_COOLING = 'Leave the water tank, the drip tray and the jug in place.';

const isPlainWater = ({ step, acidFlag }) => step <= STEP.CHECK && !acidFlag;
const isWaterChange = (prompt) => prompt === PROMPT.FRESH_WATER || prompt === PROMPT.FINAL_WATER;
const isAcidTank = (status) => !isPlainWater(status) && status.step <= STEP.ACID_LAST;

function tankScreen(status, confirm) {
    const tankBack = confirm('water-back', 'Continue');
    if (isPlainWater(status)) {
        return screen(SCREEN.CHECK_TANK, 'Check the water tank', {
            stage: STAGE.COOLING,
            steps: [TAKE_JUG, PLAIN_IN, JUG_BACK],
            buttons: [tankBack, endButton()],
        });
    }
    if (isAcidTank(status)) {
        return screen(SCREEN.CHECK_TANK, 'Check the water tank', {
            stage: STAGE.DESCALING,
            steps: [
                TAKE_JUGS,
                mixLine('If the water tank is low, add acid mix: {grams} g of citric acid for {litres} L of water.'),
                'Put the water tank back.',
                JUGS_BACK,
            ],
            buttons: [tankBack, stopButton()],
        });
    }
    return screen(SCREEN.CHECK_TANK, 'Check the water tank', {
        stage: STAGE.RINSING,
        steps: [EMPTY_JUGS, 'Fill the water tank to the top with fresh water. Push it back in all the way.', JUGS_BACK],
        after: ['The rinse can start again from the beginning.'],
        buttons: [tankBack, stopRinseButton()],
    });
}

function freshWaterScreen(status, confirm) {
    const dry = status.exposure === 0;
    return screen(SCREEN.FRESH_WATER, 'Fill the water tank with fresh water', {
        stage: dry ? null : STAGE.FRESH_WATER,
        cause: status.cause,
        before: dry ? ['No acid went into the machine. It needs no rinse.', OLD_WATER] : [OLD_WATER],
        steps: [
            dry ? EMPTY_JUG : RINSE_JUGS,
            RINSE_TANK,
            FRESH_IN,
            ...(dry ? [TRAY_AND_JUG] : [TRAY_IN, WAND_IN, 'Put the small jug under the group.']),
        ],
        after: dry ? [FINISH_HEATS] : [],
        buttons: [confirm('fresh-in', dry ? 'Finish' : 'Start the rinse')],
    });
}

const ADD_WATER = 'Add water to the water tank.';
const ADD_ACID = 'Add acid mix to the water tank.';
const CHANGE_WATER = 'The water level is low. Empty the water tank. Then fill it to the top with fresh water.';
const WATER_READS = 'The machine reads enough water. Press only when the fresh water is in and the water tank is pushed in all the way.';
const CHANGE_AND_RETURN = 'The water tank is out. Empty it and rinse it. Then fill it to the top with fresh water and put it back.';
const TANK_WORDS = Object.freeze({
    [TANK.READS]: 'The machine reads the water level. This takes up to 15 seconds.',
});
const TANK_STEPS = Object.freeze({
    [PROMPT.ACID_IN]: {
        out: 1,
        words: {
            [TANK.TAKE_OUT]: 'Take the water tank out.',
            [TANK.OUT]: 'The water tank is out. Pour the acid mix in and put it back.',
            [TANK.LOW]: 'The level is low. Empty the old water out first. Then pour in all of the acid mix.',
            [TANK.READY]: 'The machine reads enough liquid. Press only when the acid mix is in and the water tank is pushed in all the way.',
        },
    },
    [PROMPT.FRESH_WATER]: {
        out: 1,
        words: {
            [TANK.TAKE_OUT]: 'Take the water tank out, also when it is full. The old water can have acid in it.',
            [TANK.OUT]: CHANGE_AND_RETURN,
            [TANK.LOW]: CHANGE_WATER,
            [TANK.NOT_FULL]: CHANGE_WATER,
            [TANK.READY]: WATER_READS,
        },
    },
    [PROMPT.FINAL_WATER]: {
        out: 1,
        words: {
            [TANK.TAKE_OUT]: 'Take the water tank out, also when it is full. The old water can have a little acid in it.',
            [TANK.OUT]: CHANGE_AND_RETURN,
            [TANK.LOW]: CHANGE_WATER,
            [TANK.READY]: WATER_READS,
        },
    },
    [PROMPT.CHECK_TANK]: {
        words: {
            [TANK.OUT]: 'The water tank is out. Put it back.',
            [TANK.READY]: 'The machine reads enough liquid. Press only when the water tank is pushed in all the way.',
        },
    },
});
const BAR_OF = Object.freeze({
    [TANK.TAKE_OUT]: TANK_BAR.EMPTY, [TANK.OUT]: TANK_BAR.EMPTY, [TANK.READS]: TANK_BAR.READS,
});
const NO_NUMBER = Object.freeze({ [TANK_BAR.EMPTY]: '–', [TANK_BAR.READS]: '…' });

function tankWords(status) {
    const { prompt, tankCheck } = status;
    const place = TANK_STEPS[prompt];
    if (!place) return null;
    if (prompt === PROMPT.CHECK_TANK && tankCheck === TANK.LOW) return isAcidTank(status) ? ADD_ACID : ADD_WATER;
    return place.words[tankCheck] ?? TANK_WORDS[tankCheck] ?? null;
}

function tankBox(status, { level, minimum, tankUnit }) {
    const text = tankWords(status);
    if (!text) return null;
    if (level === null) return { text: line(text), state: null };
    const state = BAR_OF[status.tankCheck] ?? TANK_BAR.LEVEL;
    const none = NO_NUMBER[state] ?? null;
    const shown = (mm) => `${toDisplayLevel(mm, tankUnit).toFixed(tankDecimals())} ${tankUnit}`;
    return {
        text: line(text),
        state,
        level: none ?? shown(level),
        fill: none ? 0 : level / TANK_FULL_MM,
        minimum: minimum === null ? null : shown(minimum),
        mark: minimum === null ? null : minimum / TANK_FULL_MM,
    };
}

function markOf({ out }, tankCheck, index) {
    return index === out && (tankCheck === TANK.TAKE_OUT || tankCheck === TANK.OUT) ? STEP_MARK.NOW : null;
}

function wayOut({ promptNumber }) {
    return {
        ...button('not-seen', 'The page does not see the water tank',
            { kind: COMMAND.CONFIRM, action: ACTION.NO_TANK, promptNumber }, BUTTON.LINK),
        ask: {
            question: 'Is the water tank in the machine?',
            detail: 'Take it out and empty it. Fill it with fresh water and push it in all the way. Wait 15 seconds. If this page still does not change, press Continue.',
            confirm: 'Continue', cancel: 'Go back', danger: false,
        },
    };
}

function withTank(got, status, water, tankStuck) {
    const tank = status?.prompt && got.name !== SCREEN.OPEN ? tankBox(status, water) : null;
    if (!tank) return { ...got, tank: null };
    const { prompt, tankCheck } = status;
    const stuck = tankStuck && isTankMissing(status) && isWaterChange(prompt);
    return {
        ...got,
        tank,
        cause: isTankCause(status.cause) ? null : got.cause,
        steps: got.steps.map((entry, index) => ({ ...entry, mark: markOf(TANK_STEPS[prompt], tankCheck, index) })),
        after: prompt === PROMPT.CHECK_TANK ? [] : got.after,
        buttons: stuck ? [...got.buttons, wayOut(status)] : got.buttons,
    };
}

function acidScreen({ passes }, confirm) {
    const again = passes > 0;
    return screen(SCREEN.ACID_IN, 'Fill the water tank with acid', {
        stage: STAGE.ACID_IN,
        steps: [
            again ? RINSE_JUGS : EMPTY_JUG,
            EMPTY_TANK,
            mixLine('Mix {grams} g of citric acid into {litres} L of fresh cold water until clear.'),
            'Pour it into the water tank. Push the water tank back in all the way.',
            TRAY_IN,
            WAND_IN,
            'Put the small jug under the group to catch acid.',
        ],
        buttons: [confirm('acid-in', 'Start descaling', ACTION.ACID_IN), again ? stopButton() : stopFirstButton()],
    });
}

function offerScreen({ flowReference, flowLast }, answer) {
    const measured = flowReference !== null && flowLast !== null;
    return screen(SCREEN.PASS_OFFER, measured ? 'Some limescale is left' : 'Do you want another pass?', {
        before: [
            ...(measured ? [] : ['The machine cannot measure if limescale is left.']),
            mixLine('Another pass takes about 25 min and {grams} g of citric acid.'),
            'If you do not choose, the machine goes to the rinse.',
        ],
        buttons: [
            answer('add-acid', 'Add fresh acid for another pass', ACTION.ADD_ACID, measured ? BUTTON.MAIN : BUTTON.PLAIN),
            answer('finish', 'Finish and rinse', ACTION.FINISH, measured ? BUTTON.PLAIN : BUTTON.MAIN),
        ],
    });
}

function promptScreen(status, endRefused) {
    const number = status.promptNumber;
    const answer = (id, label, action, kind) => button(
        id, label, { kind: COMMAND.CONFIRM, action, promptNumber: number }, kind,
    );
    const main = (id, label, action = ACTION.CONFIRM) => answer(id, label, action, BUTTON.MAIN);
    switch (status.prompt) {
        case PROMPT.PLAIN_WATER:
            return screen(SCREEN.PLAIN_WATER, 'Prepare the machine', {
                stage: STAGE.PLAIN_WATER,
                steps: [
                    'Remove the portafilter and all cups.',
                    'Remove and empty the drip tray.',
                    'If the water tank is less than half full, add plain water.',
                    TRAY_IN,
                    'Put the steam wand in the large jug.',
                ],
                after: ['Warning: Hot water and steam come out next.'],
                buttons: [main('water-in', 'Start the cool-down'), endButton()],
            });
        case PROMPT.ACID_IN: return acidScreen(status, main);
        case PROMPT.PASS_OFFER: return offerScreen(status, answer);
        case PROMPT.FRESH_WATER: return freshWaterScreen(status, main);
        case PROMPT.FINAL_WATER:
            return screen(SCREEN.FINAL_WATER, 'Change the water', {
                stage: STAGE.FINAL_WATER,
                before: [OLD_WATER],
                steps: [EMPTY_JUGS, RINSE_TANK, FRESH_IN, TRAY_AND_JUG],
                after: [FINISH_HEATS],
                buttons: [main('fresh-in', 'Finish')],
            });
        case PROMPT.CHECK_TANK: return tankScreen(status, main);
        case PROMPT.RINSE_FAILED: {
            const level = LEVEL_WORDS[status.recommendedLevel];
            const supportSaid = endRefused && status.recommendedLevel === LEVEL.SUPPORT;
            const extra = !endRefused && status.recommendedLevel === LEVEL.SUPPORT && status.step === STEP.HOLD;
            const waits = CANNOT_GO_ON.has(status.cause)
                || (status.cause === CAUSE.NO_TEMPERATURE && status.step !== STEP.HOLD);
            const heading = waits ? "The machine can't continue yet" : 'The rinse did not finish';
            return screen(SCREEN.RINSE_FAILED, heading, {
                cause: status.cause,
                before: ['Acid can still be in the machine.', ...(level && !supportSaid ? [level] : [])],
                after: endRefused ? [END_REFUSED] : [],
                buttons: [
                    ...(endRefused ? [] : [main('try-again', 'Try again')]),
                    answer('clear', 'Unlock without a rinse', ACTION.CLEAR),
                    ...(extra ? [button('extra-rinse', 'Extra rinse from support',
                        { kind: COMMAND.CONFIRM, action: ACTION.EXTRA_RINSE, promptNumber: 0 })] : []),
                ],
            });
        }
        case PROMPT.CLEAR_WARNING: {
            const heaterOn = status.cause === CAUSE.HEATER_ON;
            return screen(SCREEN.CLEAR_WARNING, 'Unlock without a rinse?', {
                cause: heaterOn ? status.cause : 0,
                before: [
                    'Acid can dry in a hot heater and block it.', 'Do not drink the first water.',
                    ...(heaterOn ? [] : ['Put a jug under the steam wand.']),
                ],
                after: ['Warning: After you press Unlock, the machine heats up. Hot water and steam can come out of the steam wand. Do not touch it.'],
                buttons: [
                    main('back', 'Go back'),
                    answer('clear-confirmed', 'Unlock', ACTION.CLEAR_CONFIRMED, BUTTON.DANGER),
                ],
            });
        }
        default: return unknownScreen(status);
    }
}

const finishingScreen = () => screen(SCREEN.FINISHING, 'Finishing');

const unknownScreen = (status) => screen(SCREEN.UNKNOWN, 'A descale is in progress', {
    buttons: [status.acidFlag ? stopButton() : endButton()],
});

const descalingScreen = () => screen(SCREEN.DESCALING, 'Descaling', {
    stage: STAGE.DESCALING,
    before: ['About 25 min.', 'Acid comes out of the wand and the group.', LEAVE_IN],
    buttons: [stopButton()],
});

const rinsingScreen = () => screen(SCREEN.RINSING, 'Rinsing', {
    stage: STAGE.RINSING,
    before: ['About 20 min.', 'Do not drink the water.', LEAVE_IN],
    buttons: [stopRinseButton()],
});

function runningScreen(status, machineState, rinseAsked) {
    const { step } = status;
    if (step === STEP.COOL || step === STEP.CHECK || (step === STEP.ACID_IN && status.passes === 0)) {
        return screen(SCREEN.COOLING, 'Cooling down', {
            stage: STAGE.COOLING,
            before: [
                'Up to 20 min. A cold machine takes less.', 'Hot water and steam come out of the wand and the group.',
                LEAVE_IN_COOLING,
            ],
            buttons: [endButton()],
        });
    }
    if (step > STEP.CHECK && step <= STEP.ACID_LAST) return descalingScreen();
    if (step > STEP.ACID_LAST && step <= STEP.FINAL) return rinsingScreen();
    if (!status.acidFlag) return unknownScreen(status);
    return machineState === DESCALE_STATE.RINSE || rinseAsked ? rinsingScreen() : descalingScreen();
}

const READY_SUBSTATES = new Set([MACHINE_SUBSTATE.IDLE, MACHINE_SUBSTATE.PUMP_PURGE_NEEDED]);

const frontSwitchWords = () => line(MACHINE_NOTICE_WORDS[NOTICE.FRONT_SWITCH].remedy);

function notReadyWords(cause, reading) {
    const { state, substate } = reading;
    if (isFrontSwitchOff(reading)) return frontSwitchWords();
    if (state === MACHINE_STATE.IDLE && substate === MACHINE_SUBSTATE.PREPARING_FOR_SHOT) return line(HEATS_NOW);
    if (state === MACHINE_STATE.IDLE && READY_SUBSTATES.has(substate)) return null;
    if (cause === CAUSE.NOT_READY && state === MACHINE_STATE.BUSY) return line(PUMP_BUSY);
    return causeWords(cause);
}

function startCause(status, machineState, substate) {
    const cause = causeAtStart(status);
    if (cause === CAUSE.NO_POWER || cause === CAUSE.NOT_READY) return notReadyWords(cause, { state: machineState, substate });
    return causeWords(cause || (substate === DESCALE_TOO_HOT ? CAUSE.TOO_HOT : 0));
}

function startScreen(status, machineState, substate, record) {
    const got = screen(SCREEN.START, 'Descale the machine', {
        before: ['About 1 hour, plus about 25 min for each extra pass.'],
        after: ['Leave the steam tip on.'],
        buttons: [button('start', 'Start', start(PHASE.COOLDOWN), BUTTON.MAIN)],
    });
    got.cause = startCause(status, machineState, substate);
    got.needs = [
        mixLine('{grams} g of citric acid for each pass'),
        line('A large jug, 1 to 2 L'),
        line('A small jug, 0.5 L or more'),
        mixLine('A container to mix {litres} L'),
    ];
    if (record && record.result !== RESULT.NONE) {
        const { heading, last } = recordWords(record);
        got.last = { heading, text: last };
    }
    return got;
}

function endedScreen(status, acidSeen, record) {
    const done = [button('done', 'Done', { kind: COMMAND.DONE }, BUTTON.MAIN)];
    if (!acidSeen) {
        return screen(SCREEN.ENDED, 'The descale ended', {
            cause: status.cause,
            before: ['No acid went into the machine.', ...(status.cause === CAUSE.HEATER_ON ? [] : [HEATS_EARLY])],
            buttons: done,
        });
    }
    const words = recordWords(record);
    return screen(SCREEN.ENDED, words.heading, { before: words.lines, buttons: done });
}

function pickScreen({
    status, machineState, substate, owned, settling, rinseAsked, waterChanged, closing, cooled, ended, acidSeen, record,
    endRefused,
}) {
    if (!status) return screen(SCREEN.WAITING, null, { before: ['The machine has not answered yet.'] });
    if (isDescaleOver(status)) {
        return ended ? endedScreen(status, acidSeen, record) : startScreen(status, machineState, substate, record);
    }
    const finishing = closing || waterChanged || status.step === STEP.DONE;
    if (!status.prompt && finishing) return finishingScreen();
    const resting = typeof machineState === 'string' && !RUNNING_STATES.has(machineState) && !settling;
    if (status.acidFlag && !status.prompt && (resting || (status.step === STEP.NONE && !machineState && !settling))) {
        const dry = status.exposure === 0;
        const got = screen(SCREEN.UNFINISHED, 'The descale did not finish', {
            cause: status.cause,
            before: dry
                ? ['No acid went into the machine.', 'Change the water before you use the machine.']
                : ['Rinse the machine before you use it.'],
            buttons: [button('rinse', dry ? 'Continue' : 'Go to the rinse', start(PHASE.RINSE), BUTTON.MAIN)],
        });
        const noPower = status.cause === CAUSE.NO_POWER || status.cause === CAUSE.NOT_READY;
        return noPower && isFrontSwitchOff({ state: machineState, substate }) ? { ...got, cause: frontSwitchWords() } : got;
    }
    if (!owned) {
        return screen(SCREEN.OPEN, 'A descale is open', {
            buttons: [button('continue-here', 'Continue on this tablet',
                { kind: COMMAND.CONFIRM, action: ACTION.CONTINUE, promptNumber: 0 }, BUTTON.MAIN)],
        });
    }
    if (status.prompt) return promptScreen(status, endRefused);
    if (cooled && isAfterCooldown(status)) {
        return screen(SCREEN.COOLED, 'The cool-down is done', {
            stage: STAGE.COOLING,
            cause: status.cause,
            buttons: [button('continue', 'Continue', start(PHASE.ACID), BUTTON.MAIN), endButton()],
        });
    }
    return runningScreen(status, machineState, rinseAsked);
}

function refusedTankCheck(status) {
    if (status.cause === CAUSE.NO_TANK) return line(REFUSED_WORDS.TANK_OUT);
    if (status.cause !== CAUSE.LOW_LEVEL) return line(REFUSED_WORDS.COMMAND);
    return line(isAcidTank(status) ? REFUSED_WORDS.LOW_ACID : REFUSED_WORDS.LOW_LEVEL);
}

function refusedConfirm(status, action) {
    const { prompt, cause } = status;
    if (prompt === PROMPT.CHECK_TANK) return refusedTankCheck(status);
    if (prompt === PROMPT.ACID_IN) return mixLine(REFUSED_WORDS.ACID);
    if (prompt === PROMPT.RINSE_FAILED && action === ACTION.CONFIRM) return line(REFUSED_WORDS.NO_MORE_RINSES);
    if (cause === CAUSE.LOW_LEVEL) return line(isWaterChange(prompt) ? CHANGE_WATER : REFUSED_WORDS.LOW_LEVEL);
    if (prompt === PROMPT.PLAIN_WATER && cause) return causeWords(cause);
    return line(REFUSED_WORDS.TANK);
}

function withRefusal(got, status, refused, action) {
    if (got.tank && refused === REFUSAL.CONFIRM && isTankMissing(status) !== (action === ACTION.NO_TANK)) return got;
    if (refused === REFUSAL.COMMAND || !status?.prompt || got.tank) return { ...got, alerts: [line(REFUSED_WORDS.COMMAND)] };
    const said = status.prompt !== PROMPT.RINSE_FAILED
        && isTankCause(status.cause);
    return { ...got, alerts: [refusedConfirm(status, action)], cause: said ? null : got.cause };
}

const COMES_BACK = 'This is planned. The pump starts again by itself.';
const SOAKS = 'This is planned. The water soaks the parts that the flow does not reach.';
const RUNNING_SCREENS = new Set([SCREEN.COOLING, SCREEN.DESCALING, SCREEN.RINSING]);

function pumpFlow(status, machineState, pauseLeft) {
    if (status.prompt || status.plannedPause === null || PUMP_STATES[status.step] !== machineState) return null;
    if (!status.plannedPause) return { text: line('Pumping'), note: null };
    if (pauseLeft === null) return { text: line('Paused'), note: line(COMES_BACK) };
    return {
        text: line('Paused, {time} left', { time: formatCeilingDuration(pauseLeft) }),
        note: line(machineState === DESCALE_STATE.RINSE ? SOAKS : COMES_BACK),
    };
}

export function descaleScreen({
    status = null, machineState = null, substate = null, owned = false, settling = false, rinseAsked = false,
    refused = null, refusedAction = null, rinseAllowed = false, lost = false, waterChanged = false, closing = false, cooled = false,
    ended = false, acidSeen = false, record = null, fresh = false, pauseLeft = null, waits = false,
    level = null, minimum = null, tankUnit = TANK_UNIT.MM, tankStuck = false, endRefused = false,
} = {}) {
    const picked = pickScreen({
        status, machineState, substate, owned, settling, rinseAsked, waterChanged, closing, cooled, ended, acidSeen, record,
        endRefused,
    });
    const got = withTank(picked, status, { level, minimum, tankUnit }, tankStuck);
    const held = got.tank !== null && isTankMissing(status);
    const measured = Boolean(status) && !isDescaleOver(status)
        && got.name !== SCREEN.OPEN && got.name !== SCREEN.FINISHING;
    const allowed = rinseAllowed && got.name === SCREEN.RINSE_FAILED ? { ...got, alerts: [line(RINSE_ALLOWED)] } : got;
    const switchOff = isFrontSwitchOff({ state: machineState, substate });
    const shown = refused === REFUSAL.FRONT_SWITCH ? { ...got, cause: switchOff ? frontSwitchWords() : got.cause }
        : refused ? withRefusal(got, status, refused, refusedAction) : allowed;
    const running = fresh && !lost && RUNNING_SCREENS.has(got.name);
    return {
        needs: null,
        last: null,
        ...shown,
        buttons: shown.buttons.map((entry) => ({
            ...entry,
            waits: (waits && entry.command.kind === COMMAND.CONFIRM) || (held && entry.kind === BUTTON.MAIN),
        })),
        flow: running ? pumpFlow(status, machineState, pauseLeft) : null,
        progress: measured ? status.progress : null,
        lost,
    };
}

export const isAcidStep = (status) => status.acidFlag || status.step > STEP.CHECK;
