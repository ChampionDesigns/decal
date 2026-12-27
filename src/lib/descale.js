import { MACHINE_STATE } from '../data/machine-state.js';

export const DESCALE_STATE = Object.freeze({
    COOLDOWN: 'cooldown',
    DESCALING: MACHINE_STATE.DESCALING,
    RINSE: 'waterPathRinse',
});
export const DESCALE_PENDING = 'descalePending';
export const DESCALE_TOO_HOT = 'errorTooHotForDescale';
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
const RESULT = Object.freeze({ NONE: 0, COMPLETE: 1, NO_ACID: 2, UNLOCKED: 3 });
const MESSAGE_LIMESCALE_LEFT = 3;
const MODE = Object.freeze({ ROUTINE: 1, DEEP: 2 });

export const CAUSE_WORDS = Object.freeze({
    1: 'This app is too old. Update the app.',
    2: 'The machine is too hot. Let it cool down, then try again.',
    3: 'Acid can still be in the machine. Rinse it first.',
    4: 'The tank is out. Put it back.',
    5: 'The water level is low. Fill the tank.',
    6: 'The machine has no mains power. Check the front switch.',
    7: 'The pump is busy or needs a setup. Wait, then try again.',
    8: 'The machine has a fault. Clear it first.',
    9: 'A firmware update waits. Finish the update first.',
    10: 'The machine could not save its progress. Try again.',
    11: 'The cool-down is missing or too long ago. Start the descale again.',
    12: 'No water flows. Check the tank and the steam wand.',
    13: 'The machine is still too warm. Start the descale again.',
    20: 'The pressure went too high.',
    21: 'Water cannot flow through a part of the machine.',
    22: 'The machine got too warm with acid in it.',
    23: 'A temperature sensor does not work.',
    24: 'A pressure sensor does not work.',
    25: 'A valve does not work.',
    26: 'The pump does not work.',
    27: 'A heater did not switch off. Turn the machine off at the wall.',
    28: 'A step took too long.',
    29: 'The time for the acid pass ended.',
    30: 'The descale took more than 3 hours, so the machine stopped it.',
    31: 'You stopped the descale.',
    32: 'The machine lost power or started again.',
    33: 'An old app asked for a descale. Update the app.',
});

const PICKED = Object.freeze({
    [MODE.ROUTINE]: Object.freeze({
        heading: 'Your machine needs the Routine program', time: 'About 1 hour in total.',
    }),
    [MODE.DEEP]: Object.freeze({
        heading: 'Your machine needs the Deep program',
        time: 'About 1 hour 20 min in total, and about 35 min for each extra pass.',
    }),
});

const LEVEL_WORDS = Object.freeze({
    [LEVEL.SUPPORT]: 'Contact support and tell them the reason above.',
    [LEVEL.SERVICE]: 'Do not use the machine. It needs a service visit.',
});

const MESSAGES = Object.freeze({
    1: 'Water flows better now.',
    2: 'The flow did not change.',
    [MESSAGE_LIMESCALE_LEFT]: 'Some limescale is still there. You can use the machine, but contact support.',
});

export const START_NEEDS = Object.freeze([
    '75 g of citric acid for each pass',
    'A kitchen scale',
    'An open jug of 2 L or more for the steam wand',
    'A second container of 2 L or more to mix the acid',
]);

const REFUSED_WORDS = Object.freeze({
    COMMAND: 'The machine did not accept this.',
    ACID: 'Take the tank out and check the level: it needs 1.5 L of acid mix. Put the tank back, then press the button again.',
    LOW_LEVEL: 'The water level is too low. Fill the tank, then press the button again.',
    TANK: 'Take the tank out, put it back, then press the button again.',
    NO_MORE_RINSES: 'The machine does not permit one more rinse now. Turn it off and on, then start the rinse again.',
    TRIES: '3 failed tries count as a failed rinse.',
});

const isRecord = (body) => Boolean(body) && typeof body === 'object' && !Array.isArray(body);
const numberOr = (value, other) => (typeof value === 'number' && Number.isFinite(value) ? value : other);

export function readDescaleStatus(body) {
    if (!isRecord(body) || !Number.isInteger(body.step)) return null;
    return Object.freeze({
        step: body.step,
        prompt: numberOr(body.prompt, 0),
        promptNumber: numberOr(body.promptNumber, 0),
        mode: numberOr(body.mode, 0),
        passes: numberOr(body.passes, 0),
        acidFlag: body.acidFlag === true,
        exposure: numberOr(body.exposure, null),
        recommendedLevel: numberOr(body.recommendedLevel, 0),
        cause: numberOr(body.cause, 0),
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
        case RESULT.COMPLETE: {
            const message = MESSAGES[record.message] ?? null;
            const ready = record.message === MESSAGE_LIMESCALE_LEFT ? [] : ['The machine is ready to use.'];
            return { heading: 'Descale complete', lines: message ? [...ready, message] : ready, last: message };
        }
        case RESULT.NO_ACID: return {
            heading: 'The descale ended', lines: ['No acid went into the machine. It is ready to use.'], last: null,
        };
        case RESULT.UNLOCKED: {
            const text = 'The rinse was not completed. Do not drink the first water.';
            return { heading: 'The machine is unlocked', lines: [text], last: text };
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

export function descaleSleepLock(supported, state) {
    return isDescaleState(supported, state) ? 'descale' : null;
}

const line = (key, params) => (params ? { key, params } : { key });
const button = (id, label, command, kind = BUTTON.PLAIN) => ({ id, label, command, kind });
const start = (phase) => ({ kind: COMMAND.START, phase });
const stop = (id, label, question, detail, cancel) => ({
    ...button(id, label, { kind: COMMAND.STOP }), ask: { question, detail, cancel },
});
const endButton = () => stop('end', 'End the descale', 'End the descale?', null, 'Continue the descale');
const stopButton = () => stop('stop', 'Stop and rinse', 'Stop and rinse?',
    'You cannot cancel now. The machine stops, then you fill the tank with fresh water for the rinse.',
    'Continue the descale');
const stopRinseButton = () => stop('stop', 'Stop the rinse', 'Stop the rinse?',
    'This counts as a failed rinse. You must start the rinse again before the machine makes drinks.',
    'Continue the rinse');

const screen = (name, heading, { stage = null, cause = 0, before = [], steps = [], after = [], buttons = [] } = {}) => ({
    name,
    stage,
    heading: heading === null ? null : line(heading),
    alerts: [],
    cause: causeWords(cause),
    before: before.map((key) => line(key)),
    steps: steps.map((key) => line(key)),
    after: after.map((key) => line(key)),
    buttons,
});

const TANK_CHECKS = Object.freeze({
    WATER: Object.freeze(['Take the tank out. If the level is low, fill it with plain water.', 'Put the tank back.']),
    ACID: Object.freeze([
        'Take the tank out. If the level is low, mix 50 g of citric acid into 1 L of cold water in the second container and add it.',
        'Put the tank back.',
    ]),
    RINSE: Object.freeze([
        'Empty the jug and the drip tray and put them back.',
        'Put the steam wand in the open jug, near the top.',
        'Take the tank out, fill it with fresh water and put it back. The rinse starts again from the beginning.',
    ]),
});

function tankScreen({ step, acidFlag }) {
    let stage = 4;
    let steps = TANK_CHECKS.RINSE;
    let buttons = [];
    if (step <= STEP.CHECK && !acidFlag) {
        stage = 1;
        steps = TANK_CHECKS.WATER;
        buttons = [endButton()];
    } else if (step <= STEP.ACID_LAST) {
        stage = 3;
        steps = TANK_CHECKS.ACID;
        buttons = [stopButton()];
    }
    return screen(SCREEN.CHECK_TANK, 'Check the tank', {
        stage, steps, after: ['The machine continues by itself when the tank is back.'], buttons,
    });
}

function freshWaterScreen(status, confirm) {
    if (status.exposure === 0) {
        return screen(SCREEN.FRESH_WATER, 'Fill the tank with fresh water', {
            stage: 4,
            cause: status.cause,
            before: ['No acid went into the machine, so it does not need a rinse.'],
            steps: [
                'Empty the jug and the drip tray and put the drip tray back.',
                'Take the tank out. Pour out the acid and rinse the tank.',
                'Fill the tank with fresh water and put it back.',
            ],
            buttons: [confirm('fresh-in', 'Finish the descale')],
        });
    }
    return screen(SCREEN.FRESH_WATER, 'Fill the tank with fresh water', {
        stage: 4,
        cause: status.cause,
        steps: [
            'Empty the jug and the drip tray and put them back. They have acid in them.',
            'Put the steam wand in the open jug, near the top.',
            'Take the tank out. Pour out the acid and rinse the tank.',
            'Fill the tank with fresh water and put it back.',
        ],
        buttons: [confirm('fresh-in', 'Start the rinse')],
    });
}

function promptScreen(status) {
    const number = status.promptNumber;
    const answer = (id, label, action, kind) => button(
        id, label, { kind: COMMAND.CONFIRM, action, promptNumber: number }, kind,
    );
    const main = (id, label, action = ACTION.CONFIRM) => answer(id, label, action, BUTTON.MAIN);
    const later = status.passes > 0;
    const another = status.passes > 1;
    switch (status.prompt) {
        case PROMPT.PLAIN_WATER:
            return screen(SCREEN.PLAIN_WATER, 'Fill the tank with plain water', {
                stage: 1,
                steps: [
                    'Take out the portafilter and all cups.',
                    'Empty the drip tray and put it back.',
                    'Put the steam wand in the open, empty 2 L jug, near the top. Leave the tip on the wand.',
                    'Take the tank out, fill it with plain water and put it back. Do not add acid yet.',
                ],
                after: ['Warning: Very hot water and steam come out of the wand and the group after you press Start the cool-down.'],
                buttons: [main('water-in', 'Start the cool-down'), endButton()],
            });
        case PROMPT.ACID_IN:
            return screen(SCREEN.ACID_IN, 'Fill the tank with the acid mix', {
                stage: 2,
                steps: [
                    later ? 'Empty the jug and the drip tray and put them back. They have acid in them.'
                        : 'Empty the jug and the drip tray and put them back. The water can be hot.',
                    'Put the steam wand in the open jug. Keep the end of the wand near the top, so that it stays above the liquid.',
                    'Take the tank out and empty it.',
                    'In the second container, mix 75 g of citric acid into 1.5 L of cold water. Stir until it is clear.',
                    'Pour the mix into the tank and put the tank back.',
                ],
                after: later ? ['If you wait too long, the machine goes to the rinse by itself.'] : [],
                buttons: [main('acid-in', 'Start the acid pass', ACTION.ACID_IN), stopButton()],
            });
        case PROMPT.PASS_OFFER:
            return screen(SCREEN.PASS_OFFER, 'Some limescale is left', {
                stage: 3,
                before: [
                    another ? 'Another pass with fresh acid can remove more. It takes about 35 min and 75 g of citric acid.'
                        : 'A second pass with fresh acid can remove more. It takes about 35 min and 75 g of citric acid.',
                    'If you wait too long, the machine goes to the rinse by itself.',
                ],
                buttons: [
                    main('add-acid', another ? 'Add fresh acid for another pass' : 'Add fresh acid for a second pass',
                        ACTION.ADD_ACID),
                    answer('finish', 'Finish and rinse', ACTION.FINISH),
                ],
            });
        case PROMPT.FRESH_WATER: return freshWaterScreen(status, main);
        case PROMPT.FINAL_WATER:
            return screen(SCREEN.FINAL_WATER, 'Change the water one last time', {
                stage: 5,
                steps: [
                    'Empty the jug and the drip tray. Put the drip tray back.',
                    'Take the tank out and pour out the water.',
                    'Fill the tank with fresh water and put it back.',
                ],
                after: ['No more water comes out after this.'],
                buttons: [main('fresh-in', 'Finish the descale')],
            });
        case PROMPT.CHECK_TANK: return tankScreen(status);
        case PROMPT.RINSE_FAILED: {
            const level = LEVEL_WORDS[status.recommendedLevel];
            const extra = status.recommendedLevel === LEVEL.SUPPORT && status.step === STEP.HOLD;
            return screen(SCREEN.RINSE_FAILED, 'The rinse did not finish', {
                cause: status.cause,
                before: [
                    'Acid can still be in the machine. It makes no drinks until the rinse is done.',
                    ...(level ? [level] : []),
                ],
                buttons: [
                    main('try-again', 'Try the rinse again'),
                    answer('clear', 'Unlock the machine without a rinse', ACTION.CLEAR),
                    ...(extra ? [button('extra-rinse', 'Support allowed one more rinse',
                        { kind: COMMAND.CONFIRM, action: ACTION.EXTRA_RINSE, promptNumber: 0 })] : []),
                ],
            });
        }
        case PROMPT.CLEAR_WARNING:
            return screen(SCREEN.CLEAR_WARNING, 'Unlock the machine without a rinse?', {
                before: [
                    'Acid can still be in the machine. It can dry in a hot heater and block it.',
                    'Acid and metal can be in the first water. Do not drink it.',
                ],
                buttons: [
                    main('back', 'Go back to the rinse'),
                    answer('clear-confirmed', 'Unlock anyway', ACTION.CLEAR_CONFIRMED, BUTTON.DANGER),
                ],
            });
        default: return unknownScreen(status);
    }
}

const unknownScreen = (status) => screen(SCREEN.UNKNOWN, 'A descale is in progress', {
    buttons: [status.acidFlag ? stopButton() : endButton()],
});

const descalingScreen = ({ mode, passes }) => screen(SCREEN.DESCALING, 'The acid removes the limescale', {
    stage: 3,
    before: [
        mode === MODE.DEEP || passes > 1 ? 'This takes about 35 min.' : 'This takes about 25 min.',
        'Acid comes out of the wand and the group.',
        'Do not take the tank out. Keep the jug open.',
    ],
    buttons: [stopButton()],
});

const rinsingScreen = () => screen(SCREEN.RINSING, 'The machine rinses', {
    stage: 4,
    before: [
        'This takes about 20 min.',
        'Water comes out of the wand, the group and the hot water spout. Do not drink it.',
        'Do not take the tank out.',
    ],
    buttons: [stopRinseButton()],
});

function runningScreen(status, machineState, rinseAsked) {
    const { step } = status;
    if (step === STEP.COOL || step === STEP.CHECK) {
        return screen(SCREEN.COOLING, 'The machine cools down', {
            stage: 1,
            before: [
                'This takes up to 20 min. Then the machine measures the limescale.',
                'Very hot water and steam come out of the wand and the group. Do not touch them.',
            ],
            buttons: [endButton()],
        });
    }
    if (step > STEP.CHECK && step <= STEP.ACID_LAST) return descalingScreen(status);
    if (step > STEP.ACID_LAST && step <= STEP.RINSE_LAST) return rinsingScreen();
    if (!status.acidFlag) return unknownScreen(status);
    return machineState === DESCALE_STATE.RINSE || rinseAsked ? rinsingScreen() : descalingScreen(status);
}

function startScreen(status, substate, record) {
    const got = screen(SCREEN.START, 'Descale the machine', {
        cause: status.cause || (substate === DESCALE_TOO_HOT ? CAUSE.TOO_HOT : 0),
        before: [
            'Removes limescale from the inside of the machine. The machine measures the limescale and picks the program.',
            'Routine: about 1 hour. Deep: about 1 hour 20 min, and about 35 min for each extra pass.',
            'Stay near the machine. You fill the tank 4 times, and one more time for each extra pass.',
        ],
        buttons: [button('start', 'Start', start(PHASE.COOLDOWN), BUTTON.MAIN)],
    });
    got.needs = START_NEEDS;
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
            cause: status.cause, before: ['No acid went into the machine.'], buttons: done,
        });
    }
    const words = recordWords(record);
    return screen(SCREEN.ENDED, words.heading, { before: words.lines, buttons: done });
}

function pickScreen({
    status, machineState, substate, owned, settling, rinseAsked, ended, acidSeen, record,
}) {
    if (!status) return screen(SCREEN.WAITING, null, { before: ['The machine has not answered yet.'] });
    if (isDescaleOver(status)) {
        return ended ? endedScreen(status, acidSeen, record) : startScreen(status, substate, record);
    }
    const resting = typeof machineState === 'string' && !RUNNING_STATES.has(machineState) && !settling;
    if (status.acidFlag && !status.prompt && (resting || (status.step === STEP.NONE && !machineState && !settling))) {
        return screen(SCREEN.UNFINISHED, 'The descale did not finish', {
            cause: status.cause,
            before: ['Acid can still be in the machine. It makes no drinks until it is rinsed.'],
            buttons: [button('rinse', 'Go to the rinse', start(PHASE.RINSE), BUTTON.MAIN)],
        });
    }
    if (!owned) {
        return screen(SCREEN.OPEN, 'A descale is in progress', {
            before: ['It started on another screen. You can continue it here.'],
            buttons: [button('continue-here', 'Continue on this tablet',
                { kind: COMMAND.CONFIRM, action: ACTION.CONTINUE, promptNumber: 0 }, BUTTON.MAIN)],
        });
    }
    if (status.prompt) return promptScreen(status);
    const picked = PICKED[status.mode];
    if (status.step === STEP.CHECK && picked && typeof machineState === 'string'
        && machineState !== DESCALE_STATE.COOLDOWN) {
        return screen(SCREEN.PICKED, picked.heading, {
            stage: 1,
            cause: status.cause,
            before: [
                picked.time,
                'The acid is next. After you continue, you cannot cancel: the machine must rinse before it makes drinks again.',
                'Continue in the next 30 min, or you must start again.',
            ],
            buttons: [button('continue', 'Continue', start(PHASE.ACID), BUTTON.MAIN), endButton()],
        });
    }
    return runningScreen(status, machineState, rinseAsked);
}

function refusedConfirm({ prompt, cause }, action) {
    if (prompt === PROMPT.ACID_IN) return line(REFUSED_WORDS.ACID);
    if (prompt === PROMPT.RINSE_FAILED && action === ACTION.CONFIRM) return line(REFUSED_WORDS.NO_MORE_RINSES);
    if (cause === CAUSE.NO_TANK) return line(REFUSED_WORDS.TANK);
    if (cause === CAUSE.LOW_LEVEL) return line(REFUSED_WORDS.LOW_LEVEL);
    if (prompt === PROMPT.PLAIN_WATER && cause) return causeWords(cause);
    return line(REFUSED_WORDS.TANK);
}

function withRefusal(got, status, refused, action) {
    if (refused === REFUSAL.COMMAND || !status?.prompt) return { ...got, alerts: [line(REFUSED_WORDS.COMMAND)] };
    const alerts = [refusedConfirm(status, action)];
    if (status.prompt === PROMPT.FRESH_WATER || status.prompt === PROMPT.FINAL_WATER) {
        alerts.push(line(REFUSED_WORDS.TRIES));
    }
    const said = status.prompt !== PROMPT.RINSE_FAILED
        && (status.cause === CAUSE.NO_TANK || status.cause === CAUSE.LOW_LEVEL);
    return { ...got, alerts, cause: said ? null : got.cause };
}

export function descaleScreen({
    status = null, machineState = null, substate = null, owned = false, settling = false, rinseAsked = false,
    refused = null, refusedAction = null, lost = false, ended = false, acidSeen = false, record = null,
} = {}) {
    const got = pickScreen({
        status, machineState, substate, owned, settling, rinseAsked, ended, acidSeen, record,
    });
    const open = Boolean(status) && !isDescaleOver(status) && got.name !== SCREEN.OPEN;
    const shown = refused ? withRefusal(got, status, refused, refusedAction) : got;
    return { needs: null, last: null, ...shown, progress: open ? status.progress : null, lost };
}

export const isAcidStep = (status) => status.acidFlag || status.step > STEP.CHECK;
