import { MACHINE_STATE } from '../data/machine-state.js';
import { formatCeilingDuration } from './profile-totals.js';

export const GROUP_CLEANING = 'groupCleaning';

export const RUN = Object.freeze({ CLEAN: 'clean', RINSE: 'rinse' });
export const COMMAND = Object.freeze({
    CHOOSE: 'choose', PREPARE: 'prepare', AGAIN: 'again', START: 'start', FLUSH: 'flush', STOP: 'stop',
});
export const BUTTON = Object.freeze({ MAIN: 'main', PLAIN: 'plain', DANGER: 'danger', LINK: 'link' });
export const SCREEN = Object.freeze({
    WAITING: 'waiting',
    LOST: 'lost',
    CHOOSE: 'choose',
    PREPARE: 'prepare',
    WORKING: 'working',
    EMPTY: 'empty',
    AGAIN: 'again',
    FINISH: 'finish',
    ENDED: 'ended',
});

const RUN_CODE = Object.freeze({ NONE: 0, CLEAN: 1, RINSE: 2 });
const STAGE = Object.freeze({ NONE: 0, HEAT: 1, SAFE_END: 6 });
const RESULT = Object.freeze({ NONE: 0, GOOD: 1, DRAIN_SHUT: 4, ENDED: 7 });

const BLOCK_WORDS = Object.freeze({
    1: 'The cleaner goes into the group.',
    2: 'The cleaner soaks.',
    3: 'The machine flushes the group.',
    4: 'The machine rinses the group.',
});

const RESULT_WORDS = Object.freeze({
    2: 'You stopped it.',
    3: 'The pressure did not go up. Check that the blind basket is in.',
    4: 'The drain did not open.',
    5: 'The water tank is empty.',
    6: 'The pressure was too high.',
    7: 'The machine stopped. Check the front switch and the power.',
    8: 'The water did not get hot in time.',
    9: 'The drain opened late.',
});

const REFUSAL_WORDS = Object.freeze({
    21: 'The pump is not ready. Wait a moment, then try again.',
    25: 'Fill the water tank first.',
    27: 'A descale is not finished. Finish it first.',
    101: 'A firmware update runs. Wait until it ends.',
    102: 'The machine still works. Wait until it stops.',
    217: 'The machine has no mains power.',
    218: 'The pump needs service.',
    219: 'The pump needs service.',
    220: 'The front switch is off. Turn it on.',
});

const RINSE_FIRST = 'Cleaner can still be in the group. Rinse the group before the next drink.';
const TAKE_OFF = 'Take the portafilter off slowly, over the drip tray.';
const EMPTY_TRAY = 'Empty the drip tray and put it back.';
const EMPTY_TANK = 'Empty the water tank and rinse it.';
const EMPTY_BASKET = 'Put the empty blind basket in the portafilter. Use no cleaner.';
const LOCK = 'Lock the portafilter in the group.';
const UNDER_PRESSURE = 'The portafilter can be under pressure. Do not force it.';

export const refusalWords = (reason) => REFUSAL_WORDS[reason] ?? 'The machine cannot do this now.';

const isCode = (value) => Number.isInteger(value) && value >= 0;

export function readCleaningStatus(data) {
    if (!data || ![data.run, data.stage, data.block, data.result].every(isCode)) return null;
    return Object.freeze({
        run: data.run,
        stage: data.stage,
        block: data.block,
        secondsLeft: isCode(data.secondsLeft) ? data.secondsLeft : null,
        result: data.result,
        safeToOpen: data.safeToOpen === true,
        rinseNecessary: data.rinseNecessary === true,
    });
}

export const isCleaningOn = (status) => Boolean(status) && status.stage !== STAGE.NONE;

export const isWorking = ({ status, machineState }) => machineState === MACHINE_STATE.CLEANING || isCleaningOn(status);

export function userScreenOf(status) {
    if (!status || isCleaningOn(status) || status.result !== RESULT.GOOD || !status.safeToOpen) return null;
    return status.run === RUN_CODE.RINSE ? SCREEN.FINISH : SCREEN.EMPTY;
}

const screen = (name, parts = {}) => ({
    name, heading: null, time: null, alerts: [], lines: [], steps: [], needs: [], after: [], buttons: [], ...parts,
});
const button = (id, label, kind, command) => ({ id, label, kind, command });

const stopButton = () => button('stop', 'Stop', BUTTON.DANGER, { kind: COMMAND.STOP });
const backButton = () => button('back', 'Back', BUTTON.LINK, { kind: COMMAND.CHOOSE });
const rinseButton = (kind) => button('rinse', 'Rinse with water only', kind, { kind: COMMAND.PREPARE, run: RUN.RINSE });
const startButton = (run) => button(
    'start', run === RUN.CLEAN ? 'Start the cleaning' : 'Start the rinse', BUTTON.MAIN, { kind: COMMAND.START, run },
);

function flushButtons({ canFlush, machineState }) {
    if (!canFlush) return [];
    return machineState === MACHINE_STATE.FLUSH
        ? [stopButton()]
        : [button('flush', 'Flush', BUTTON.PLAIN, { kind: COMMAND.FLUSH })];
}

const isDrainShut = (status) => status.result === RESULT.DRAIN_SHUT;
const isCut = (status) => status.run === RUN_CODE.NONE && status.rinseNecessary;

function pressure({ status, lostInRun }) {
    if (status.safeToOpen) return { alerts: [], lines: [] };
    if (isDrainShut(status)) {
        return {
            alerts: ['Do not take the portafilter off. It is under pressure.'], lines: [EMPTY_TANK, 'Ask for help.'],
        };
    }
    if (status.result === RESULT.ENDED || isCut(status) || lostInRun) {
        return { alerts: [UNDER_PRESSURE], lines: [EMPTY_TANK] };
    }
    return { alerts: [], lines: [] };
}

function chooseScreen(state) {
    const rinse = state.status.rinseNecessary;
    const held = pressure(state);
    return screen(SCREEN.CHOOSE, {
        heading: 'Clean the group',
        alerts: [...held.alerts, ...(rinse ? [RINSE_FIRST] : [])],
        lines: [
            ...held.lines,
            'The machine cleans the group with cleaner. Then it rinses the group with water. Plan about 20 minutes.',
        ],
        needs: ['a blind basket', '3 g of espresso machine cleaner (1/2 teaspoon)', 'fresh water'],
        buttons: [
            button('clean', 'Clean with cleaner', rinse ? BUTTON.PLAIN : BUTTON.MAIN, { kind: COMMAND.PREPARE, run: RUN.CLEAN }),
            rinseButton(rinse ? BUTTON.MAIN : BUTTON.PLAIN),
        ],
    });
}

function prepareScreen(state) {
    const { run } = state;
    const clean = run === RUN.CLEAN;
    const held = pressure(state);
    return screen(SCREEN.PREPARE, {
        heading: 'Prepare the machine',
        alerts: [...held.alerts, ...(clean ? ['Never put cleaner in the water tank.'] : [])],
        lines: held.lines,
        steps: [
            'Fill the water tank with fresh water.',
            EMPTY_TRAY,
            ...(clean
                ? ['Put the blind basket in the portafilter.', 'Put 3 g of cleaner in the basket (1/2 teaspoon).']
                : [EMPTY_BASKET]),
            LOCK,
        ],
        buttons: [startButton(run), backButton()],
    });
}

function workingScreen({ status }) {
    const on = isCleaningOn(status);
    const stage = on ? status.stage : null;
    const ends = stage === STAGE.SAFE_END;
    const left = on && !ends ? status.secondsLeft : null;
    const buttons = ends ? [] : [stopButton()];
    const alerts = ['Do not touch the portafilter.'];
    if (stage === STAGE.HEAT) {
        return screen(SCREEN.WORKING, {
            heading: 'The machine heats the water.', alerts, lines: ['This can take up to 10 minutes.'], buttons,
        });
    }
    const words = ends ? 'The pressure goes down.' : BLOCK_WORDS[on ? status.block : null];
    return screen(SCREEN.WORKING, {
        heading: words ?? 'The machine cleans the group.',
        time: left !== null ? formatCeilingDuration(left) : null,
        alerts,
        buttons,
    });
}

const canTakeOff = ({ status, machineState }) => status.safeToOpen && machineState !== MACHINE_STATE.FLUSH;

function emptyScreen(state) {
    const safe = canTakeOff(state);
    return screen(SCREEN.EMPTY, {
        heading: safe ? 'Take the portafilter off' : null,
        alerts: safe ? ['The basket is full of hot water with cleaner.'] : [],
        steps: [
            ...(safe ? [TAKE_OFF] : []),
            'Rinse the basket and the portafilter with water.',
            'Flush the group for about 15 seconds. If the flush stops sooner, start it again.',
            'Wipe the shower screen with a wet cloth. Be careful, it is hot.',
        ],
        buttons: [...flushButtons(state), button('next', 'Next', BUTTON.MAIN, { kind: COMMAND.AGAIN })],
    });
}

function againScreen() {
    return screen(SCREEN.AGAIN, {
        heading: 'Put the blind basket in again',
        steps: [EMPTY_BASKET, LOCK, 'Check that the water tank has water.'],
        buttons: [startButton(RUN.RINSE)],
    });
}

function finishScreen(state) {
    const safe = canTakeOff(state);
    return screen(SCREEN.FINISH, {
        heading: safe ? 'Take the portafilter off' : 'The group is clean.',
        alerts: safe ? ['The basket is full of hot water.'] : [],
        steps: [
            ...(safe ? [TAKE_OFF] : []),
            'Flush the group for about 20 seconds. If the flush stops sooner, start it again.',
            EMPTY_TRAY,
        ],
        after: safe ? ['The group is clean.'] : [],
        buttons: [...flushButtons(state), button('done', 'Done', BUTTON.MAIN, { kind: COMMAND.CHOOSE })],
    });
}

function endedScreen(state) {
    const { status } = state;
    const rinsed = status.run === RUN_CODE.RINSE;
    const held = pressure(state);
    const cause = RESULT_WORDS[isCut(status) ? RESULT.ENDED : status.result] ?? 'The machine gave no reason.';
    const next = status.rinseNecessary
        ? rinseButton(BUTTON.MAIN)
        : button('retry', 'Try again', BUTTON.MAIN, { kind: COMMAND.PREPARE, run: rinsed ? RUN.RINSE : RUN.CLEAN });
    return screen(SCREEN.ENDED, {
        heading: rinsed ? 'The rinse did not finish' : 'The cleaning did not finish',
        alerts: [
            ...(status.safeToOpen
                ? [rinsed ? 'The basket can be full of hot water.' : 'The basket can be full of hot water with cleaner.']
                : []),
            ...held.alerts,
            ...(status.rinseNecessary ? [RINSE_FIRST] : []),
        ],
        lines: [cause, ...(status.safeToOpen ? [TAKE_OFF] : []), ...held.lines],
        buttons: isDrainShut(status) ? [] : [next, backButton()],
    });
}

const isUnfinished = (status) => isCut(status) || ![RESULT.NONE, RESULT.GOOD].includes(status.result);

export function cleaningScreen(state) {
    const { status, view, lost, lostInRun } = state;
    if (lost) {
        return screen(SCREEN.LOST, lostInRun ? { alerts: [UNDER_PRESSURE], buttons: [stopButton()] } : {});
    }
    if (isWorking(state)) return workingScreen(state);
    if (!status) return screen(SCREEN.WAITING, { lines: ['The machine has not answered yet.'] });
    if (isDrainShut(status)) return endedScreen(state);
    switch (view) {
        case SCREEN.CHOOSE: return chooseScreen(state);
        case SCREEN.PREPARE: return prepareScreen(state);
        case SCREEN.EMPTY: return emptyScreen(state);
        case SCREEN.AGAIN: return againScreen();
        case SCREEN.FINISH: return finishScreen(state);
        default: return isUnfinished(status) ? endedScreen(state) : chooseScreen(state);
    }
}
