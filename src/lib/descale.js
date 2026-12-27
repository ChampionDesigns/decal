import { MACHINE_STATE } from '../data/machine-state.js';

export const DESCALE_STATE = Object.freeze({
    COOLDOWN: 'cooldown',
    DESCALING: MACHINE_STATE.DESCALING,
    RINSE: 'waterPathRinse',
});
export const DESCALE_PENDING = 'descalePending';
export const DESCALE_TOO_HOT = 'errorTooHotForDescale';
export const GUIDED_DESCALE = 'guidedDescale';

export const PROGRESS_FULL = 1;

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
});

export const COMMAND = Object.freeze({ START: 'start', CONFIRM: 'confirm', STOP: 'stop', DONE: 'done' });
export const REFUSAL = Object.freeze({ CONFIRM: 'confirm', COMMAND: 'command' });
export const BUTTON = Object.freeze({ MAIN: 'main', PLAIN: 'plain', DANGER: 'danger' });

export const SCREEN = Object.freeze({
    WAITING: 'waiting',
    START: 'start',
    PLAIN_WATER: 'plain-water',
    COOLING: 'cooling',
    PICKED: 'picked',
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

const STEP = Object.freeze({ NONE: 0, COOL: 1, CHECK: 2, ACID_LAST: 5, RINSE_LAST: 8, HOLD: 10 });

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

const CAUSE = Object.freeze({ TOO_HOT: 2, NO_TANK: 4, LOW_LEVEL: 5 });
const LEVEL = Object.freeze({ SUPPORT: 2, SERVICE: 3 });
const RESULT = Object.freeze({ NONE: 0, COMPLETE: 1, NO_ACID: 2, CLEARED: 3 });

export const CAUSE_WORDS = Object.freeze({
    1: 'The app is too old. Update the app.',
    2: 'The machine is too hot. Let it cool, then try again.',
    3: 'Acid can still be in the machine. Rinse it first.',
    4: 'The tank is out. Put it back.',
    5: 'The water level is low. Fill the tank.',
    6: 'The machine has no mains power. Check the front switch.',
    7: 'The pump is busy or needs a setup. Wait, then try again.',
    8: 'The machine has an open fault. Clear the fault first.',
    9: 'A firmware update waits. Finish the update first.',
    10: 'The machine could not save its progress. Try again.',
    11: 'The machine did not do the cooldown. Start the descale again.',
    12: 'No water flows. Check the tank and the steam wand.',
    13: 'The machine is not cold enough. Start the descale again.',
    20: 'The pressure went too high and the machine stopped.',
    21: 'A water path is blocked.',
    22: 'The metal was too hot with acid in the machine.',
    23: 'A temperature sensor does not work.',
    24: 'A pressure sensor does not work.',
    25: 'A valve does not work.',
    26: 'The pump does not work.',
    27: 'A heater did not switch off. Turn the machine off at the wall.',
    28: 'A step took too long.',
    29: 'The machine used all the water for this rinse.',
    30: 'The acid was in the machine for 3 hours, so the machine stopped.',
    31: 'The descale was stopped by hand.',
    32: 'The machine lost power or started again.',
    33: 'An old app asked for a descale. Update the app.',
});

const MODES = Object.freeze({
    1: Object.freeze({ heading: 'The machine picked Routine', time: 'About 1 hour.' }),
    2: Object.freeze({
        heading: 'The machine picked Deep',
        time: 'About 1 hour 20 min, and about 35 min for each extra pass.',
    }),
});

const LEVEL_WORDS = Object.freeze({
    [LEVEL.SUPPORT]: 'Contact support and tell them this cause.',
    [LEVEL.SERVICE]: 'Do not use the machine. It needs a service visit.',
});

const MESSAGES = Object.freeze({
    1: 'Water flows better now.',
    2: 'No measurable change in the flow.',
    3: 'Some scale is still there. Contact support.',
});

export const START_NEEDS = Object.freeze([
    '75 g of citric acid',
    'A jug of 2 L or more',
    'Water for 4 tank fills',
    'Leave the tip on the steam wand',
]);

const REFUSED = 'The machine did not accept this.';
const REFUSED_TANK = 'Take the tank out, fill it and put it back.';
const REFUSED_TRIES = 'After 3 tries the rinse counts as failed.';

const isRecord = (body) => Boolean(body) && typeof body === 'object' && !Array.isArray(body);
const numberOr = (value, other) => (typeof value === 'number' && Number.isFinite(value) ? value : other);

export function readDescaleStatus(body) {
    if (!isRecord(body) || !Number.isInteger(body.step)) return null;
    return Object.freeze({
        step: body.step,
        prompt: numberOr(body.prompt, 0),
        promptNumber: numberOr(body.promptNumber, 0),
        mode: numberOr(body.mode, 0),
        acidFlag: body.acidFlag === true,
        recommendedLevel: numberOr(body.recommendedLevel, 0),
        cause: numberOr(body.cause, 0),
        minutesLeft: numberOr(body.minutesLeft, null),
        progress: numberOr(body.progress, null),
    });
}

export function readDescaleRecord(body) {
    if (!isRecord(body) || !Number.isInteger(body.result)) return null;
    return Object.freeze({ result: body.result, message: numberOr(body.message, 0) });
}

export const isDescaleOver = (status) => status.step === STEP.NONE && !status.acidFlag;

function causeWords(cause) {
    if (!cause) return null;
    return CAUSE_WORDS[cause] ? { key: CAUSE_WORDS[cause] } : { key: 'Cause {n}', params: { n: cause } };
}

function recordWords(record) {
    switch (record?.result) {
        case RESULT.COMPLETE: return { heading: 'Descale complete', text: MESSAGES[record.message] ?? null };
        case RESULT.NO_ACID:
            return { heading: 'The descale ended before any acid went in.', text: 'The machine is ready.' };
        case RESULT.CLEARED: return { heading: 'The acid lock is cleared.', text: null };
        default: return { heading: 'The descale ended.', text: null };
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

const line = (key, params) => (params ? { key, params } : { key });
const button = (id, label, command, kind = BUTTON.PLAIN) => ({ id, label, command, kind });
const start = (phase) => ({ kind: COMMAND.START, phase });
const endButton = () => ({
    ...button('end', 'End the descale', { kind: COMMAND.STOP }),
    ask: { question: 'End the descale?', detail: null },
});
const stopButton = () => ({
    ...button('stop', 'Stop', { kind: COMMAND.STOP }),
    ask: { question: 'Stop and rinse?', detail: 'The machine stops and then asks for fresh water.' },
});

const withWayOut = (buttons, acidFlag) => (acidFlag
    ? buttons : [...buttons.filter(({ id }) => id !== 'stop'), endButton()]);

const timeLeft = (status) => (status.minutesLeft === null
    ? [] : [line('Do this in the next {n} min.', { n: status.minutesLeft })]);

const screen = (name, heading, lines = [], buttons = []) => ({
    name, heading: heading === null ? null : line(heading), lines: lines.map((key) => line(key)), buttons,
});

function promptScreen(status) {
    const number = status.promptNumber;
    const answer = (id, label, action, kind) => button(
        id, label, { kind: COMMAND.CONFIRM, action, promptNumber: number }, kind,
    );
    const main = (id, label, action) => answer(id, label, action, BUTTON.MAIN);
    switch (status.prompt) {
        case PROMPT.PLAIN_WATER:
            return screen(SCREEN.PLAIN_WATER, 'Fill the tank with plain water', [
                'Put the steam wand in an empty jug of 2 L or more.',
                'The water in the wand can be very hot.',
            ], [main('water-in', 'Water is in', ACTION.CONFIRM)]);
        case PROMPT.ACID_IN: {
            const acid = screen(SCREEN.ACID_IN, 'Fill the tank with acid', [
                'Empty the tank. Mix 75 g of citric acid in 1.5 L of cold water until it is clear. Fill the tank and put it back. Empty the jug and the drip tray.',
            ], [main('acid-in', 'Acid is in', ACTION.ACID_IN), stopButton()]);
            acid.lines.push(...timeLeft(status));
            return acid;
        }
        case PROMPT.PASS_OFFER: {
            const offer = screen(SCREEN.PASS_OFFER, 'Some scale is left', [
                'The water still flows slowly through the steam heater. A second pass with fresh acid takes about 35 min.',
            ], [
                main('add-acid', 'Add fresh acid', ACTION.ADD_ACID),
                answer('finish', 'Finish and rinse', ACTION.FINISH),
            ]);
            offer.lines.push(...timeLeft(status));
            return offer;
        }
        case PROMPT.FRESH_WATER:
            return screen(SCREEN.FRESH_WATER, 'Fill the tank with fresh water', [
                'Empty the tank and rinse it. Fill it with fresh water and put it back. Empty the jug and the drip tray.',
            ], [main('fresh-in', 'Fresh water is in', ACTION.CONFIRM)]);
        case PROMPT.FINAL_WATER:
            return screen(SCREEN.FINAL_WATER, 'Change the water one more time', [
                'Empty the tank. Fill it with fresh water and put it back.',
            ], [main('fresh-in', 'Fresh water is in', ACTION.CONFIRM)]);
        case PROMPT.CHECK_TANK:
            return screen(SCREEN.CHECK_TANK, 'Check the tank', [
                'The tank is out or the level is low. Put it back, or add more of the same liquid. The machine goes on by itself.',
            ]);
        case PROMPT.RINSE_FAILED: {
            const failed = screen(SCREEN.RINSE_FAILED, 'The rinse did not finish', [], [
                main('try-again', 'Try the rinse again', ACTION.CONFIRM),
                answer('clear', 'Clear the acid lock', ACTION.CLEAR),
            ]);
            const cause = causeWords(status.cause);
            if (cause) failed.lines.push(cause);
            const level = LEVEL_WORDS[status.recommendedLevel];
            if (level) failed.lines.push(line(level));
            if (status.recommendedLevel === LEVEL.SUPPORT && status.step === STEP.HOLD) {
                failed.buttons.push(button('extra-rinse', 'Support allowed one more rinse',
                    { kind: COMMAND.CONFIRM, action: ACTION.EXTRA_RINSE, promptNumber: 0 }));
            }
            return failed;
        }
        case PROMPT.CLEAR_WARNING:
            return screen(SCREEN.CLEAR_WARNING, 'Clear the acid lock?', [
                'Acid can still be in the machine. If it dries in a hot heater, it makes a hard plug. The first water can hold metal: do not drink it.',
            ], [
                main('back', 'Back to the rinse', ACTION.CONFIRM),
                answer('clear-confirmed', 'Clear the lock', ACTION.CLEAR_CONFIRMED, BUTTON.DANGER),
            ]);
        default: return unknownScreen(status);
    }
}

const unknownScreen = (status) => screen(SCREEN.UNKNOWN, 'A descale is open', [],
    status.acidFlag ? [stopButton()] : []);

const descalingScreen = () => screen(SCREEN.DESCALING, 'Descaling', [
    'Keep the end of the wand above the liquid in the jug.',
    'Do not take the tank out.',
], [stopButton()]);

const rinsingScreen = () => screen(SCREEN.RINSING, 'Rinsing', [
    'Acid is still in the machine. Do not drink the water.',
], [stopButton()]);

function runningScreen(status, machineState, rinseAsked) {
    const { step } = status;
    if (step === STEP.COOL || step === STEP.CHECK) {
        return screen(SCREEN.COOLING, 'Cooling and checking the machine', [
            'Hot water and steam come out of the wand and the group.',
        ]);
    }
    if (step > STEP.CHECK && step <= STEP.ACID_LAST) return descalingScreen();
    if (step > STEP.ACID_LAST && step <= STEP.RINSE_LAST) return rinsingScreen();
    if (!status.acidFlag) return unknownScreen(status);
    return machineState === DESCALE_STATE.RINSE || rinseAsked ? rinsingScreen() : descalingScreen();
}

function startScreen(status, substate, record) {
    const got = screen(SCREEN.START, 'Descale the machine', [
        'Routine: about 1 hour. Deep: about 1 hour 20 min, and about 35 min for each extra pass. The machine measures the scale and picks one.',
    ], [button('start', 'Start', start(PHASE.COOLDOWN), BUTTON.MAIN)]);
    const cause = causeWords(status.cause || (substate === DESCALE_TOO_HOT ? CAUSE.TOO_HOT : 0));
    if (cause) got.lines.unshift(cause);
    got.needs = START_NEEDS;
    got.last = record && record.result !== RESULT.NONE ? recordWords(record) : null;
    return got;
}

function pickScreen({ status, machineState, substate, owned, settling, rinseAsked, ended, record }) {
    if (!status) return screen(SCREEN.WAITING, null, ['The machine has not answered yet.']);
    if (isDescaleOver(status)) {
        if (!ended) return startScreen(status, substate, record);
        const words = recordWords(record);
        return screen(SCREEN.ENDED, words.heading, words.text ? [words.text] : [],
            [button('done', 'Done', { kind: COMMAND.DONE }, BUTTON.MAIN)]);
    }
    const resting = typeof machineState === 'string' && !RUNNING_STATES.has(machineState) && !settling;
    if (status.acidFlag && !status.prompt && (resting || (status.step === STEP.NONE && !machineState && !settling))) {
        const got = screen(SCREEN.UNFINISHED, 'The descale did not finish', [
            'Acid can still be in the machine. The heaters stay off until the rinse is done.',
        ], [button('rinse', 'Start the rinse', start(PHASE.RINSE), BUTTON.MAIN)]);
        const cause = causeWords(status.cause);
        if (cause) got.lines.push(cause);
        return got;
    }
    if (!owned) {
        return screen(SCREEN.OPEN, 'A descale is open', ['The machine waits for the next step.'], [
            button('continue-here', 'Continue on this tablet',
                { kind: COMMAND.CONFIRM, action: ACTION.CONTINUE, promptNumber: 0 }, BUTTON.MAIN),
        ]);
    }
    if (status.prompt) return promptScreen(status);
    const mode = MODES[status.mode];
    if (status.step === STEP.CHECK && mode && typeof machineState === 'string'
        && machineState !== DESCALE_STATE.COOLDOWN) {
        const got = screen(SCREEN.PICKED, mode.heading, [mode.time, 'Continue in the next 30 minutes.'],
            [button('continue', 'Continue', start(PHASE.ACID), BUTTON.MAIN)]);
        const cause = causeWords(status.cause);
        if (cause) got.lines.push(cause);
        return got;
    }
    return runningScreen(status, machineState, rinseAsked);
}

function refusalLines(status, refused) {
    const lines = [line(REFUSED)];
    if (refused === REFUSAL.COMMAND || !status?.prompt) return lines;
    if (status.cause === CAUSE.NO_TANK || status.cause === CAUSE.LOW_LEVEL) lines.push(causeWords(status.cause));
    else lines.push(line(REFUSED_TANK));
    if (status.prompt === PROMPT.FRESH_WATER || status.prompt === PROMPT.FINAL_WATER) lines.push(line(REFUSED_TRIES));
    return lines;
}

export function descaleScreen({
    status = null, machineState = null, substate = null, owned = false, settling = false, rinseAsked = false,
    refused = null, lost = false, ended = false, record = null,
} = {}) {
    const got = pickScreen({ status, machineState, substate, owned, settling, rinseAsked, ended, record });
    const session = Boolean(status) && !isDescaleOver(status);
    const open = session && got.name !== SCREEN.OPEN;
    if (session) got.buttons = withWayOut(got.buttons, status.acidFlag);
    if (refused) {
        const shown = new Set(got.lines.map((entry) => entry.key));
        got.lines.push(...refusalLines(status, refused).filter((entry) => !shown.has(entry.key)));
    }
    return { needs: null, last: null, ...got, progress: open ? status.progress : null, lost };
}
