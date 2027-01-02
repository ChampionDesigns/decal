import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    ACTION, BUTTON, CAUSE_WORDS, COMMAND, DESCALE_PAGE, REFUSAL, SCREEN, descaleLock, descalePage, descaleScreen,
    descaleSleepLock, isDescalePending, readDescaleRecord, readDescaleStatus,
} from '../src/lib/descale.js';
import { interpolate } from '../src/lib/i18n.js';

const status = (over = {}) => readDescaleStatus({
    step: 0, prompt: 0, promptNumber: 0, mode: 0, passes: 0, acidFlag: false, exposure: 0,
    heatersLocked: false, recommendedLevel: 0, cause: 0, minutesLeft: null, progress: null,
    flowReference: null, flowFirst: null, flowLast: null, lastFlow: null, ...over,
});
const screenOf = (over = {}, more = {}) => descaleScreen({
    status: status(over), machineState: 'idle', owned: true, ...more,
});
const keys = (lines) => lines.map(({ key, params }) => interpolate(key, params));
const buttons = (screen) => screen.buttons.map(({ label, command }) => [label, command]);
const confirm = (action, promptNumber = 17) => ({ kind: COMMAND.CONFIRM, action, promptNumber });
const start = (phase) => ({ kind: COMMAND.START, phase });
const STOP = { kind: COMMAND.STOP };
const END = ['End the descale', STOP];
const STOP_RINSE = ['Stop and rinse', STOP];
const words = (screen) => ({
    name: screen.name,
    stage: screen.stage,
    heading: screen.heading.key,
    cause: screen.cause?.key ?? null,
    before: keys(screen.before),
    steps: keys(screen.steps),
    after: keys(screen.after),
    buttons: buttons(screen),
});

test('the machine and its capability pick the page', () => {
    assert.equal(descalePage('de1', false), DESCALE_PAGE.PLAIN);
    assert.equal(descalePage('de1', true), DESCALE_PAGE.PLAIN);
    assert.equal(descalePage('bengle', true), DESCALE_PAGE.GUIDED);
    assert.equal(descalePage('bengle', false), DESCALE_PAGE.UPDATE);
    assert.equal(descalePage(null, false), DESCALE_PAGE.WAITING);
});

const JUGS_BACK = [
    'Put the drip tray back.', 'Put the wand in the large jug.', 'Put the small jug under the group to catch acid.',
];
const FIRST_ACID = [
    'Remove and empty the jug and the drip tray.',
    'Take the water tank out and empty it.',
    'Mix 50 g of citric acid into 1 L of fresh cold water until clear.',
    'Pour it into the water tank. Push the water tank back in all the way.',
    ...JUGS_BACK,
];
const MORE_ACID = [
    'Remove and rinse the jugs and the drip tray.',
    'Take the water tank out and empty it.',
    'Mix 50 g of citric acid into 1 L of fresh cold water until clear.',
    'Pour it into the water tank. Push the water tank back in all the way.',
    ...JUGS_BACK,
];
const TO_THE_TOP = 'Fill it to the top with fresh water. Push it back in all the way.';
const CHANGE_TANK = 'Take the water tank out, also when it is full. Empty it and rinse it.';
const OLD_WATER = 'The old water can have acid in it. Do not add fresh water to it.';
const HEATS_UP = 'Warning: After you press Finish, the machine heats up. Hot water and steam can come out of the steam wand. '
    + 'Do not touch it.';
const PASS_COST = 'Another pass takes about 25 min and 50 g of citric acid.';
const AUTO_RINSE = 'If you do not choose, the machine goes to the rinse.';
const PROMPTS = [
    ['plain water', { step: 1, prompt: 1 }, {
        name: SCREEN.PLAIN_WATER, stage: 1, heading: 'Prepare the machine',
        steps: [
            'Remove the portafilter and all cups.', 'Remove and empty the drip tray.',
            'If the water tank is less than half full, add plain water.', 'Put the drip tray back.',
            'Put the steam wand in the large jug.',
        ],
        after: ['Warning: Hot water and steam come out next.'],
        buttons: [['Start the cool-down', confirm(1)], END],
    }],
    ['the first acid', { step: 3, prompt: 2 }, {
        name: SCREEN.ACID_IN, stage: 3, heading: 'Fill the water tank with acid', steps: FIRST_ACID,
        buttons: [['Start descaling', confirm(2)], ['Stop the descale', STOP]],
    }],
    ['the first acid with the flag set', { step: 3, prompt: 2, acidFlag: true }, {
        name: SCREEN.ACID_IN, stage: 3, heading: 'Fill the water tank with acid', steps: FIRST_ACID,
        buttons: [['Start descaling', confirm(2)], ['Stop the descale', STOP]],
    }],
    ['more acid', { step: 3, prompt: 2, acidFlag: true, passes: 1, exposure: 1 }, {
        name: SCREEN.ACID_IN, stage: 3, heading: 'Fill the water tank with acid', steps: MORE_ACID,
        buttons: [['Start descaling', confirm(2)], STOP_RINSE],
    }],
    ...[1, 2, 15].flatMap((passes) => [
        [`the offer after pass ${passes}`, {
            step: 5, prompt: 3, acidFlag: true, passes, flowReference: 900, flowLast: 1200,
        }, {
            name: SCREEN.PASS_OFFER, stage: null, heading: 'Some limescale is left',
            before: [PASS_COST, AUTO_RINSE],
            buttons: [['Add fresh acid for another pass', confirm(3)], ['Finish and rinse', confirm(4)]],
        }],
        ...[[null, null], [null, 1200], [900, null]].map(([flowReference, flowLast]) => [
            `the offer after pass ${passes} with reference ${flowReference} and last reading ${flowLast}`,
            { step: 5, prompt: 3, acidFlag: true, passes, flowReference, flowLast },
            {
                name: SCREEN.PASS_OFFER, stage: null, heading: 'Do you want another pass?',
                before: ['The machine cannot measure if limescale is left.', PASS_COST, AUTO_RINSE],
                buttons: [['Add fresh acid for another pass', confirm(3)], ['Finish and rinse', confirm(4)]],
            },
        ]),
    ]),
    ['fresh water after acid', { step: 6, prompt: 4, acidFlag: true, exposure: 1, cause: 29 }, {
        name: SCREEN.FRESH_WATER, stage: 5, heading: 'Fill the water tank with fresh water', cause: CAUSE_WORDS[29],
        before: [OLD_WATER],
        steps: [
            'Remove and rinse the jugs and the drip tray.', CHANGE_TANK,
            TO_THE_TOP, 'Put the drip tray back.',
            'Put the wand in the large jug.', 'Put the small jug under the group.',
        ],
        buttons: [['Start the rinse', confirm(1)]],
    }],
    ...[null, 1].map((tankCheck) => [`fresh water before any acid with the tank state ${tankCheck}`, {
        step: 6, prompt: 4, acidFlag: true, exposure: 0, cause: 31, tankCheck,
    }, {
        name: SCREEN.FRESH_WATER, stage: null, heading: 'Fill the water tank with fresh water', cause: CAUSE_WORDS[31],
        before: ['No acid went into the machine. It needs no rinse.', OLD_WATER],
        steps: [
            'Remove and empty the jug and the drip tray.', CHANGE_TANK,
            TO_THE_TOP, 'Put the drip tray back. Put a jug under the steam wand.',
        ],
        after: [HEATS_UP],
        buttons: [['Finish', confirm(1)]],
    }]),
    ['the last water', { step: 8, prompt: 5, acidFlag: true }, {
        name: SCREEN.FINAL_WATER, stage: 7, heading: 'Change the water',
        before: [OLD_WATER],
        steps: [
            'Remove and empty the jugs and the drip tray.', CHANGE_TANK,
            TO_THE_TOP, 'Put the drip tray back. Put a jug under the steam wand.',
        ],
        after: [HEATS_UP],
        buttons: [['Finish', confirm(1)]],
    }],
    ['the failed rinse', { step: 10, prompt: 6, acidFlag: true, cause: 12 }, {
        name: SCREEN.RINSE_FAILED, stage: null, heading: 'The rinse did not finish', cause: CAUSE_WORDS[12],
        before: ['Acid can still be in the machine.'],
        buttons: [['Try again', confirm(1)], ['Unlock without a rinse', confirm(5)]],
    }],
    ...[4, 5, 6, 7, 8].flatMap((cause) => [6, 8, 10].map((step) => [`the failed rinse at step ${step} with cause ${cause}`, {
        step, prompt: 6, acidFlag: true, cause,
    }, {
        name: SCREEN.RINSE_FAILED, stage: null, heading: "The machine can't continue yet", cause: CAUSE_WORDS[cause],
        before: ['Acid can still be in the machine.'],
        buttons: [['Try again', confirm(1)], ['Unlock without a rinse', confirm(5)]],
    }])),
    ...[
        [6, 23, "The machine can't continue yet"], [8, 23, "The machine can't continue yet"],
        [10, 23, 'The rinse did not finish'], [10, 24, 'The rinse did not finish'],
    ].map(([step, cause, heading]) => [`the failed rinse at step ${step} with cause ${cause}`, {
        step, prompt: 6, acidFlag: true, cause,
    }, {
        name: SCREEN.RINSE_FAILED, stage: null, heading, cause: CAUSE_WORDS[cause],
        before: ['Acid can still be in the machine.'],
        buttons: [['Try again', confirm(1)], ['Unlock without a rinse', confirm(5)]],
    }]),
    ['the unlock question', { step: 10, prompt: 7, acidFlag: true }, {
        name: SCREEN.CLEAR_WARNING, stage: null, heading: 'Unlock without a rinse?',
        before: [
            'Acid can dry in a hot heater and block it.', 'Do not drink the first water.',
            'Put a jug under the steam wand.',
        ],
        after: [HEATS_UP.replace('Finish', 'Unlock')],
        buttons: [['Go back', confirm(1)], ['Unlock', confirm(6)]],
    }],
    ['the unlock question with a heater that stays on', { step: 10, prompt: 7, acidFlag: true, cause: 27 }, {
        name: SCREEN.CLEAR_WARNING, stage: null, heading: 'Unlock without a rinse?', cause: CAUSE_WORDS[27],
        before: ['Acid can dry in a hot heater and block it.', 'Do not drink the first water.'],
        after: [HEATS_UP.replace('Finish', 'Unlock')],
        buttons: [['Go back', confirm(1)], ['Unlock', confirm(6)]],
    }],
    ...[1, 2].map((step) => [`the tank at step ${step}`, { step, prompt: 8 }, {
        name: SCREEN.CHECK_TANK, stage: 2, heading: 'Check the water tank',
        steps: [
            'Remove the jug and the drip tray.', 'Fill the water tank with plain water. Put it back.',
            'Put the drip tray and the jug back.',
        ],
        buttons: [['Continue', confirm(1)], END],
    }]),
    ...[3, 4, 5].map((step) => [`the tank at step ${step}`, { step, prompt: 8, acidFlag: true }, {
        name: SCREEN.CHECK_TANK, stage: 4, heading: 'Check the water tank',
        steps: [
            'Remove the jugs and the drip tray.',
            'If the water tank is low, add acid mix: 50 g of citric acid for 1 L of water.', 'Put the water tank back.',
            'Put the drip tray and the jugs back.',
        ],
        buttons: [['Continue', confirm(1)], STOP_RINSE],
    }]),
    ...[6, 7, 8].map((step) => [`the tank at step ${step}`, { step, prompt: 8, acidFlag: true }, {
        name: SCREEN.CHECK_TANK, stage: 6, heading: 'Check the water tank',
        steps: [
            'Remove and empty the jugs and the drip tray.', 'Fill the water tank to the top with fresh water. Push it back in all the way.',
            'Put the drip tray and the jugs back.',
        ],
        after: ['The rinse can start again from the beginning.'],
        buttons: [['Continue', confirm(1)], ['Stop the rinse', STOP]],
    }]),
];

describe('the screen for each status', () => {
    test('no session shows the start screen, its list and one start', () => {
        const screen = screenOf();
        assert.deepEqual(words(screen), {
            name: SCREEN.START, stage: null, heading: 'Descale the machine', cause: null,
            before: ['About 1 hour, plus about 25 min for each extra pass.'],
            steps: [], after: ['Leave the steam tip on.'], buttons: [['Start', start('cooldown')]],
        });
        assert.deepEqual(keys(screen.needs), [
            '50 g of citric acid for each pass', 'A large jug, 1 to 2 L', 'A small jug, 0.5 L or more',
            'A container to mix 1 L',
        ]);
    });

    for (const [title, over, wanted] of PROMPTS) {
        for (const machineState of ['idle', 'needsWater', 'busy', 'descaling', null]) {
            test(`the prompt for ${title} in ${machineState} has its own words and answers with its own number`, () => {
                const screen = screenOf({ promptNumber: 17, ...over }, { machineState });
                assert.deepEqual(words(screen), { cause: null, before: [], steps: [], after: [], ...wanted });
                assert.equal(screen.buttons.filter((b) => b.kind === BUTTON.MAIN).length, 1);
            });
        }
    }

    test('the offer has the same buttons in the same order, and only its main button follows the measurement', () => {
        const kinds = (flowReference, flowLast) => screenOf({
            step: 5, prompt: 3, acidFlag: true, passes: 1, flowReference, flowLast,
        }).buttons.map(({ id, kind }) => [id, kind]);
        const measured = [['add-acid', BUTTON.MAIN], ['finish', BUTTON.PLAIN]];
        const unmeasured = [['add-acid', BUTTON.PLAIN], ['finish', BUTTON.MAIN]];
        assert.deepEqual(kinds(900, 1200), measured);
        assert.deepEqual(kinds(0, 0), measured);
        assert.deepEqual(kinds(null, 1200), unmeasured);
        assert.deepEqual(kinds(900, null), unmeasured);
        assert.deepEqual(kinds(null, null), unmeasured);
    });

    test('each line with an amount takes it as a parameter', () => {
        const params = { grams: 50, litres: 1 };
        const refused = screenOf({ step: 3, prompt: 2, promptNumber: 3 },
            { refused: REFUSAL.CONFIRM, refusedAction: 2 });
        const offer = screenOf({ step: 5, prompt: 3, passes: 1 });
        const { needs } = screenOf();
        for (const entry of [
            needs[0], needs[3], refused.alerts[0], refused.steps[2],
            screenOf({ step: 3, prompt: 2, passes: 1 }).steps[2], offer.before[1],
            screenOf({ step: 4, prompt: 8, acidFlag: true }).steps[1],
        ]) {
            assert.deepEqual(entry.params, params, entry.key);
            assert.match(entry.key, /\{(grams|litres)\}/);
        }
    });

    test('an exposure that the machine does not give keeps the rinse', () => {
        const screen = screenOf({ step: 6, prompt: 4, promptNumber: 17, exposure: null });
        assert.deepEqual(buttons(screen), [['Start the rinse', confirm(1)]]);
    });

    test('the unlock is the destructive button and the way back is the main one', () => {
        const screen = screenOf({ step: 10, prompt: 7, promptNumber: 4, acidFlag: true });
        assert.deepEqual(screen.buttons.map((b) => b.kind), [BUTTON.MAIN, BUTTON.DANGER]);
    });

    const COOLS = [SCREEN.COOLING, 2, 'Cooling down', [
        'Up to 20 min. A cold machine takes less.', 'Hot water and steam come out of the wand and the group.',
        'Leave the water tank, the drip tray and the jug in place.',
    ], 'End the descale'];
    const ACID = [SCREEN.DESCALING, 4, 'Descaling', [
        'About 25 min.', 'Acid comes out of the wand and the group.', 'Leave the water tank, the drip tray and the jugs in place.',
    ], 'Stop and rinse'];
    const RINSES = [SCREEN.RINSING, 6, 'Rinsing', [
        'About 20 min.', 'Do not drink the water.', 'Leave the water tank, the drip tray and the jugs in place.',
    ], 'Stop the rinse'];
    for (const [over, machineState, [name, stage, heading, before, label]] of [
        [{ step: 1 }, 'cooldown', COOLS],
        [{ step: 2 }, 'cooldown', COOLS],
        [{ step: 3, passes: 0 }, 'descaling', COOLS],
        ...[3, 4, 5].map((step) => [{ step, passes: 1 }, 'descaling', ACID]),
        [{ step: 4, passes: 2 }, 'descaling', ACID],
        ...[6, 7, 8].map((step) => [{ step }, 'waterPathRinse', RINSES]),
    ]) {
        test(`a running machine at ${JSON.stringify(over)} shows ${name}`, () => {
            const screen = screenOf({ acidFlag: over.step > 2, ...over }, { machineState });
            assert.deepEqual(words(screen), {
                name, stage, heading, cause: null, before, steps: [], after: [], buttons: [[label, STOP]],
            });
        });
    }

    test('each stop asks the question of its own step', () => {
        const ask = (over, machineState = 'idle') => screenOf(over, { machineState }).buttons.at(-1).ask;
        const end = { question: 'End the descale?', detail: 'The machine heats up after you press End. Put a jug under the steam wand first.', confirm: 'End', cancel: 'Continue', danger: true };
        const first = { question: 'Stop the descale?', detail: null, confirm: 'Stop', cancel: 'Continue', danger: true };
        const stop = { question: 'Stop and rinse?', detail: null, confirm: 'Stop and rinse', cancel: 'Continue', danger: true };
        const rinse = {
            question: 'Stop the rinse?', detail: 'You must start the rinse again.', confirm: 'Stop', cancel: 'Continue',
            danger: true,
        };
        assert.deepEqual(ask({ step: 1, prompt: 1 }), end);
        assert.deepEqual(ask({ step: 1 }, 'cooldown'), end);
        assert.deepEqual(ask({ step: 2 }), end);
        assert.deepEqual(ask({ step: 2, prompt: 8 }), end);
        assert.deepEqual(ask({ step: 3, prompt: 2, acidFlag: true }), first);
        assert.deepEqual(ask({ step: 3, prompt: 2, acidFlag: true, passes: 1 }), stop);
        assert.deepEqual(ask({ step: 4, acidFlag: true }, 'descaling'), stop);
        assert.deepEqual(ask({ step: 4, prompt: 8, acidFlag: true }), stop);
        assert.deepEqual(ask({ step: 7, acidFlag: true }, 'waterPathRinse'), rinse);
        assert.deepEqual(ask({ step: 7, prompt: 8, acidFlag: true }, 'needsWater'), rinse);
    });

    for (const [title, cause, wanted] of [['no cause', 0, null], ['a cause', 7, CAUSE_WORDS[7]]]) {
        test(`a start of the acid that failed with ${title} offers it again`, () => {
            assert.deepEqual(words(screenOf({ step: 2, cause }, { cooled: true })), {
                name: SCREEN.COOLED, stage: 2, heading: 'The cool-down is done', cause: wanted,
                before: [], steps: [], after: [], buttons: [['Continue', start('acid')], END],
            });
        });
    }

    test('step 2 is the cool-down in each machine state until the start of the acid failed', () => {
        for (const machineState of ['cooldown', 'idle', 'needsWater', 'busy', null]) {
            assert.equal(screenOf({ step: 2 }, { machineState }).name, SCREEN.COOLING, String(machineState));
        }
        assert.equal(screenOf({ step: 2, prompt: 8 }, { cooled: true }).name, SCREEN.CHECK_TANK);
        assert.equal(screenOf({ step: 2 }, { cooled: true, owned: false }).name, SCREEN.OPEN);
    });

    test('the mode that an older firmware sends changes no screen', () => {
        const all = [
            ...PROMPTS.map(([, over]) => over),
            ...[0, 1, 2].map((step) => ({ step })), ...[3, 4, 5, 6, 7, 8, 9, 10].map((step) => ({ step, acidFlag: true })),
        ];
        for (const over of all) {
            for (const machineState of ['idle', 'needsWater', 'busy', 'cooldown', 'descaling', 'waterPathRinse', null]) {
                const at = (mode) => screenOf({ promptNumber: 17, ...over, mode }, { machineState });
                assert.deepEqual(at(1), at(0));
                assert.deepEqual(at(2), at(0));
            }
        }
        assert.equal('mode' in status({ mode: 2 }), false);
    });

    test('a normal run counts from 1 to 7, one number for each screen', () => {
        const run = [
            [{ step: 1, prompt: 1 }, 'idle'], [{ step: 2 }, 'cooldown'],
            [{ step: 3, prompt: 2 }, 'idle'], [{ step: 4, acidFlag: true }, 'descaling'],
            [{ step: 6, prompt: 4, acidFlag: true, exposure: 1 }, 'idle'],
            [{ step: 7, acidFlag: true }, 'waterPathRinse'], [{ step: 8, prompt: 5, acidFlag: true }, 'idle'],
        ];
        assert.deepEqual(run.map(([over, machineState]) => screenOf(over, { machineState }).stage),
            [1, 2, 3, 4, 5, 6, 7]);
    });

    for (const machineState of ['idle', 'needsWater', 'busy']) {
        for (const step of [0, 4, 7, 10]) {
            test(`acid without a prompt at step ${step} in ${machineState} offers the rinse`, () => {
                const screen = screenOf({ step, acidFlag: true, exposure: 1, cause: 32 }, { machineState, owned: false });
                assert.deepEqual(words(screen), {
                    name: SCREEN.UNFINISHED, stage: null, heading: 'The descale did not finish', cause: CAUSE_WORDS[32],
                    before: ['Rinse the machine before you use it.'],
                    steps: [], after: [], buttons: [['Go to the rinse', start('rinse')]],
                });
            });
        }
    }

    test('an unfinished descale asks for no rinse only when the machine says that no acid went in', () => {
        const unfinished = (exposure) => words(screenOf({ step: 0, acidFlag: true, cause: 31, exposure }, { machineState: 'idle' }));
        assert.deepEqual(unfinished(0), {
            name: SCREEN.UNFINISHED, stage: null, heading: 'The descale did not finish', cause: CAUSE_WORDS[31],
            before: ['No acid went into the machine.', 'Change the water before you use the machine.'],
            steps: [], after: [], buttons: [['Continue', start('rinse')]],
        });
        for (const exposure of [1, 2, null]) {
            const { before, buttons } = unfinished(exposure);
            assert.deepEqual(before, ['Rinse the machine before you use it.'], `exposure ${exposure}`);
            assert.deepEqual(buttons, [['Go to the rinse', start('rinse')]], `exposure ${exposure}`);
        }
    });

    test('the end of the last step is not an unfinished descale and has nothing to stop', () => {
        for (const [over, more] of [
            [{ step: 9 }, { machineState: 'waterPathRinse' }], [{ step: 9 }, { machineState: 'idle' }],
            [{ step: 0 }, { machineState: 'idle', closing: true }],
            [{ step: 8 }, { machineState: 'waterPathRinse', waterChanged: true }],
            [{ step: 8 }, { machineState: 'idle', waterChanged: true }],
            [{ step: 10 }, { machineState: 'waterPathRinse', waterChanged: true }],
        ]) {
            const screen = screenOf({ acidFlag: true, ...over }, more);
            assert.deepEqual(words(screen), {
                name: SCREEN.FINISHING, stage: null, heading: 'Finishing', cause: null, before: [], steps: [], after: [],
                buttons: [],
            });
        }
    });

    test('the last step reads as the rinse until the last water is in', () => {
        const screen = screenOf({ step: 8, acidFlag: true }, { machineState: 'waterPathRinse' });
        assert.equal(screen.name, SCREEN.RINSING);
        assert.equal(screen.heading.key, 'Rinsing');
    });

    test('acid at step 0 never shows the start screen while the machine runs', () => {
        for (const [machineState, name] of [
            ['cooldown', SCREEN.DESCALING], ['descaling', SCREEN.DESCALING], ['waterPathRinse', SCREEN.RINSING],
        ]) assert.equal(screenOf({ acidFlag: true }, { machineState }).name, name);
    });

    test('a command that the machine still works on does not flash the unfinished screen', () => {
        assert.equal(screenOf({ step: 6, acidFlag: true }, { settling: true }).name, SCREEN.RINSING);
        assert.equal(screenOf({ step: 6, acidFlag: true }).name, SCREEN.UNFINISHED);
    });

    test('a session of another page asks to continue, with number 0', () => {
        for (const over of [
            { step: 1 }, { step: 2 }, { step: 3, prompt: 2, promptNumber: 9, acidFlag: true },
            { step: 10, prompt: 6, promptNumber: 9, acidFlag: true },
        ]) {
            const screen = screenOf(over, { machineState: over.step === 1 ? 'cooldown' : 'idle', owned: false });
            assert.deepEqual(words(screen), {
                name: SCREEN.OPEN, stage: null, heading: 'A descale is open', cause: null, before: [],
                steps: [], after: [], buttons: [['Continue on this tablet', confirm(ACTION.CONTINUE, 0)]],
            });
        }
    });

    test('an unknown prompt and an unknown step keep a way to stop and guess no answer', () => {
        const prompt = screenOf({ step: 4, prompt: 9, promptNumber: 3, acidFlag: true }, { machineState: 'descaling' });
        assert.equal(prompt.name, SCREEN.UNKNOWN);
        assert.deepEqual(buttons(prompt), [STOP_RINSE]);
        const step = screenOf({ step: 14 }, { machineState: 'descaling' });
        assert.equal(step.name, SCREEN.UNKNOWN);
        assert.deepEqual(buttons(step), [END]);
    });

    test('no answer yet shows no button', () => {
        const screen = descaleScreen({ status: null });
        assert.equal(screen.name, SCREEN.WAITING);
        assert.deepEqual(screen.buttons, []);
    });
});

describe('the line that says if the machine pumps or waits', () => {
    const COMES_BACK = 'This is planned. The pump starts again by itself.';
    const SOAK = 'This is planned. The water soaks the parts that the flow does not reach.';
    const RUNS = [
        [2, 'cooldown', SCREEN.COOLING], [4, 'descaling', SCREEN.DESCALING], [5, 'descaling', SCREEN.DESCALING],
        [7, 'waterPathRinse', SCREEN.RINSING],
    ];
    const at = (over, machineState, more = {}) => screenOf({ acidFlag: over.step > 2, passes: 1, plannedPause: false,
        plannedPauseSeconds: null, ...over }, { machineState, fresh: true, ...more });
    const said = ({ flow }) => flow && [interpolate(flow.text.key, flow.text.params), flow.note?.key ?? null];

    for (const [step, machineState, name] of RUNS) {
        test(`step ${step} says Pumping, Paused with a time and Paused`, () => {
            const pause = { step, plannedPause: true, plannedPauseSeconds: 600 };
            assert.equal(at({ step }, machineState).name, name);
            assert.deepEqual(said(at({ step }, machineState)), ['Pumping', null]);
            assert.deepEqual(said(at(pause, machineState, { pauseLeft: 575 })),
                ['Paused, 9:35 left', step === 7 ? SOAK : COMES_BACK]);
            assert.deepEqual(said(at(pause, machineState, { pauseLeft: 0 }))[0], 'Paused, 0:00 left');
            assert.deepEqual(said(at({ step, plannedPause: true }, machineState)), ['Paused', COMES_BACK]);
        });

        test(`step ${step} says nothing when the page cannot know it`, () => {
            const none = (over, state = machineState, more = {}) => assert.equal(at({ step, ...over }, state, more).flow, null);
            none({ plannedPause: undefined, plannedPauseSeconds: undefined });
            none({}, machineState, { fresh: false });
            none({}, machineState, { lost: true });
            for (const state of ['idle', 'needsWater', 'busy', null]) none({}, state);
            for (const prompt of [1, 2, 3, 4, 5, 6, 7, 8, 99]) none({ prompt, promptNumber: 3 });
            none({}, machineState, { owned: false });
            none({}, machineState, { closing: true });
        });
    }

    test('each other step says nothing', () => {
        for (const step of [0, 1, 3, 6, 8, 9, 10]) {
            for (const machineState of ['cooldown', 'descaling', 'waterPathRinse']) {
                assert.equal(at({ step }, machineState).flow, null, `${step} ${machineState}`);
            }
        }
    });

    test('a step whose state is not here yet says nothing', () => {
        assert.equal(at({ step: 2 }, 'descaling').flow, null);
        assert.equal(at({ step: 5 }, 'waterPathRinse').flow, null);
    });
});

describe('progress and time', () => {
    test('a number gives a bar and null gives none', () => {
        const at = (over) => screenOf({ step: 4, acidFlag: true, ...over }, { machineState: 'descaling' }).progress;
        assert.equal(at({ progress: 25 }), 25);
        assert.equal(at({ progress: 0 }), 0);
        assert.equal(at({}), null);
    });
    test('the minutes that the machine counts change no screen', () => {
        for (const [, over] of [...PROMPTS, ['', { step: 4, acidFlag: true }], ['', { step: 2 }]]) {
            const at = (minutesLeft) => screenOf({ promptNumber: 17, ...over, minutesLeft });
            assert.deepEqual(at(150), at(null));
        }
    });
});

describe('causes and levels', () => {
    const WORDS = {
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
    };
    for (const [cause, text] of Object.entries(WORDS)) {
        test(`cause ${cause} has its own words`, () => {
            assert.deepEqual(screenOf({ cause: Number(cause) }, { ended: true }).cause, { key: text });
        });
    }
    test('there is no other cause', () => assert.deepEqual({ ...CAUSE_WORDS }, WORDS));
    test('an unknown cause shows its number and no cause shows nothing', () => {
        const unknown = { key: 'Cause {n}', params: { n: 77 } };
        assert.deepEqual(screenOf({ cause: 77 }).cause, unknown);
        assert.equal(screenOf({ cause: 0 }).cause, null);
        assert.deepEqual(screenOf({ step: 10, prompt: 6, promptNumber: 1, acidFlag: true, cause: 77 }).cause, unknown);
    });

    test('a descale that the user stopped has no cause on the start page, and the result says it', () => {
        assert.equal(screenOf({ cause: 31 }).name, SCREEN.START);
        assert.equal(screenOf({ cause: 31 }).cause, null);
        assert.equal(screenOf({ cause: 30 }).cause.key, WORDS[30]);
        assert.equal(screenOf({ cause: 31 }, { ended: true }).cause.key, WORDS[31]);
        assert.equal(screenOf({ step: 6, prompt: 4, promptNumber: 1, acidFlag: true, exposure: 1, cause: 31 }).cause.key, WORDS[31]);
    });
    test('an unfinished descale names the front switch only for a cause that the switch makes', () => {
        const at = (cause, substate) => screenOf({ step: 10, acidFlag: true, exposure: 1, cause }, { substate });
        const SWITCH = 'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.';
        for (const cause of [6, 7]) {
            assert.equal(at(cause, 'errorFrontSwitchOff').name, SCREEN.UNFINISHED);
            assert.equal(at(cause, 'errorFrontSwitchOff').cause.key, SWITCH);
            assert.equal(at(cause, 'idle').cause.key, WORDS[cause]);
        }
        assert.equal(at(20, 'errorFrontSwitchOff').cause.key, WORDS[20]);
    });

    const failed = (recommendedLevel, step = 10) => screenOf({
        step, prompt: 6, promptNumber: 5, acidFlag: true, cause: 12, recommendedLevel,
    });
    test('level 1 adds nothing', () => assert.equal(failed(1).before.length, 1));
    test('level 2 names support, and the extra rinse only in the hold', () => {
        assert.equal(failed(2).before.at(-1).key, 'Contact support.');
        assert.deepEqual(buttons(failed(2)).at(-1), ['Extra rinse from support', confirm(7, 0)]);
        assert.equal(failed(2, 7).buttons.length, 2);
    });
    test('level 3 names a service visit and hides no button', () => {
        assert.equal(failed(3).before.at(-1).key, 'The machine needs service.');
        assert.equal(failed(3).buttons.length, 2);
    });
});

describe('refusals', () => {
    const ACID = 'Take the water tank out, check that it has 1 L and put it back. Then press again.';
    const TANK = 'Take the water tank out, put it back and push it in all the way. Then press again.';
    const LOW = 'Add water to the water tank and push it in all the way. Then press again.';
    const CHANGE_WATER = 'The water level is low. Empty the water tank. Then fill it to the top with fresh water.';
    const NO_MORE = 'No more tries now. Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch. The rinse goes on after the start.';
    const OUT = 'The water tank is out. Put it back. Then press again.';
    const LOW_ACID = 'The water tank is low. Add acid mix. Then press again.';
    const NOT_TAKEN = 'The machine did not accept this.';
    const at = (over, refusedAction = 1) => screenOf({ promptNumber: 3, ...over }, { refused: REFUSAL.CONFIRM, refusedAction });

    for (const [title, over, action, alerts] of [
        ['the acid', { step: 3, prompt: 2 }, 2, [ACID]],
        ['the acid with a cause', { step: 3, prompt: 2, cause: 5 }, 2, [ACID]],
        ['the plain water with cause 4', { step: 1, prompt: 1, cause: 4 }, 1, [CAUSE_WORDS[4]]],
        ['the plain water with cause 5', { step: 1, prompt: 1, cause: 5 }, 1, [LOW]],
        ['the plain water with another cause', { step: 1, prompt: 1, cause: 7 }, 1, [CAUSE_WORDS[7]]],
        ['the plain water with no cause', { step: 1, prompt: 1 }, 1, [TANK]],
        ['the fresh water', { step: 6, prompt: 4, exposure: 1, cause: 31 }, 1, [TANK]],
        ['the fresh water with cause 5', { step: 6, prompt: 4, exposure: 1, cause: 5 }, 1, [CHANGE_WATER]],
        ['the last water', { step: 8, prompt: 5 }, 1, [TANK]],
        ['the last water with cause 5', { step: 8, prompt: 5, cause: 5 }, 1, [CHANGE_WATER]],
        ...[2, 4, 5, 7].flatMap((step) => [
            [`the tank check at step ${step} with the tank out`,
                { step, prompt: 8, acidFlag: step > 2, cause: 4 }, 1, [OUT]],
            [`the tank check at step ${step} with a low tank`,
                { step, prompt: 8, acidFlag: step > 2, cause: 5 }, 1, [step === 4 || step === 5 ? LOW_ACID : LOW]],
            [`the tank check at step ${step} with another cause`,
                { step, prompt: 8, acidFlag: step > 2, cause: 29 }, 1, [NOT_TAKEN]],
        ]),
        ['one more rinse', { step: 10, prompt: 6, cause: 12 }, 1, [NO_MORE]],
        ['one more rinse after a low tank', { step: 10, prompt: 6, cause: 5 }, 1, [NO_MORE]],
        ['the unlock', { step: 10, prompt: 6, cause: 12 }, 5, [TANK]],
    ]) {
        test(`a refused button for ${title} says what to do next`, () => {
            assert.deepEqual(keys(at(over, action).alerts), alerts);
        });
    }
    test('a tank cause is said one time, but the failed rinse keeps its reason', () => {
        assert.equal(at({ step: 6, prompt: 4, exposure: 1, cause: 5 }).cause, null);
        assert.equal(at({ step: 6, prompt: 4, exposure: 1, cause: 31 }).cause.key, CAUSE_WORDS[31]);
        assert.equal(at({ step: 10, prompt: 6, cause: 5 }).cause.key, CAUSE_WORDS[5]);
    });
    test('a stop or a start that the app refuses says only that', () => {
        const got = screenOf({ step: 3, prompt: 2, promptNumber: 3 }, { refused: REFUSAL.COMMAND });
        assert.deepEqual(keys(got.alerts), ['The machine did not accept this.']);
    });
    test('an extra rinse that is allowed names the next button, on the failed rinse only', () => {
        const failed = { step: 10, prompt: 6, promptNumber: 3, acidFlag: true, cause: 12, recommendedLevel: 2 };
        const got = screenOf(failed, { rinseAllowed: true });
        assert.deepEqual(keys(got.alerts), ['One more rinse is allowed. Press Try again.']);
        assert.deepEqual(got.cause, screenOf(failed).cause);
        assert.deepEqual(got.buttons, screenOf(failed).buttons);
        assert.deepEqual(screenOf({ ...failed, prompt: 7 }, { rinseAllowed: true }).alerts, []);
        assert.deepEqual(keys(screenOf(failed, { rinseAllowed: true, refused: REFUSAL.CONFIRM, refusedAction: 1 }).alerts),
            [NO_MORE]);
    });
    test('a refusal takes no button away', () => {
        const over = { step: 6, prompt: 4, promptNumber: 3, acidFlag: true, cause: 5, recommendedLevel: 3 };
        assert.deepEqual(screenOf(over, { refused: REFUSAL.CONFIRM }).buttons, screenOf(over).buttons);
    });
    test('a refused start shows the cause, and too hot counts as a cause', () => {
        const got = screenOf({ cause: 9 });
        assert.equal(got.name, SCREEN.START);
        assert.equal(got.cause.key, CAUSE_WORDS[9]);
        assert.equal(screenOf({}, { substate: 'errorTooHotForDescale' }).cause.key, CAUSE_WORDS[2]);
    });
    test('a refused start names the pump only while the pump is not ready', () => {
        for (const [machineState, substate] of [
            ['idle', 'errorPumpZero'], ['idle', 'errorTooHotForDescale'],
        ]) {
            assert.equal(screenOf({ cause: 7 }, { machineState, substate }).cause?.key, CAUSE_WORDS[7], `${machineState} ${substate}`);
        }
        for (const substate of ['idle', 'pumpPurgeNeeded']) {
            assert.equal(screenOf({ cause: 7 }, { substate }).cause, null, substate);
        }
    });
    test('a start that the busy pump refuses says to wait and to press Start again', () => {
        for (const substate of ['idle', 'pumpZeroing']) {
            assert.deepEqual(keys([screenOf({ cause: 7 }, { machineState: 'busy', substate }).cause]),
                ['The pump is busy. Wait a few seconds. Then press Start again.'], substate);
        }
    });
    test('a start that a broken heater sensor refuses names the sensor and not the front switch', () => {
        assert.deepEqual(keys([screenOf({ cause: 23 }).cause]), ['A temperature sensor does not work.']);
    });
    test('the lost connection keeps the screen and its buttons', () => {
        const over = { step: 6, prompt: 4, promptNumber: 3, acidFlag: true };
        const lost = screenOf(over, { lost: true });
        assert.equal(lost.name, SCREEN.FRESH_WATER);
        assert.equal(lost.lost, true);
        assert.deepEqual(lost.buttons, screenOf(over).buttons);
    });
});

describe('the record', () => {
    const record = (over) => readDescaleRecord({ result: 1, message: 0, ...over });
    const HEATS = 'The machine now heats up. Some water and steam can come out of the steam wand. Keep the jug under it.';
    const LEFT = 'Some limescale is left. Contact support.';
    const UNLOCKED = 'Do not drink the first water.';
    for (const [over, heading, lines, last] of [
        [{ message: 0 }, 'Descale complete', [HEATS], null],
        [{ message: 1 }, 'Descale complete', [HEATS, 'Water flows better now.'], 'Water flows better now.'],
        [{ message: 2 }, 'Descale complete', [HEATS, 'Water flows normally.'], 'Water flows normally.'],
        [{ message: 3 }, 'Descale complete', [HEATS, LEFT], LEFT],
        [{ result: 2, message: 3 }, 'The descale ended', [HEATS], null],
        [{ result: 3 }, 'The machine is unlocked', [HEATS, UNLOCKED], UNLOCKED],
        [{ result: 9 }, 'The descale ended', [], null],
    ]) {
        test(`${JSON.stringify(over)} reads ${heading}`, () => {
            assert.deepEqual(screenOf({}, { record: record(over) }).last, { heading, text: last });
            assert.deepEqual(words(screenOf({}, { ended: true, acidSeen: true, record: record(over) })), {
                name: SCREEN.ENDED, stage: null, heading, cause: null, before: lines, steps: [], after: [],
                buttons: [['Done', { kind: COMMAND.DONE }]],
            });
        });
    }
    test('an end before the acid shows its cause and never the record of an earlier session', () => {
        const got = words(screenOf({ cause: 31 }, { ended: true, acidSeen: false, record: record({ message: 1 }) }));
        assert.equal(got.heading, 'The descale ended');
        assert.equal(got.cause, CAUSE_WORDS[31]);
        assert.deepEqual(got.before, ['No acid went into the machine.',
            'When the front switch is on, the machine heats up now. Some water and steam can come out of the steam wand. Put a jug under it.']);
    });
    test('an end with a heater that stays on asks only to turn the machine off', () => {
        const got = words(screenOf({ cause: 27 }, { ended: true, acidSeen: false }));
        assert.equal(got.cause, CAUSE_WORDS[27]);
        assert.deepEqual(got.before, ['No acid went into the machine.']);
    });
    test('an end without a readable record is still an end, and claims nothing about acid', () => {
        const got = words(screenOf({}, { ended: true, acidSeen: true, record: null }));
        assert.equal(got.heading, 'The descale ended');
        assert.deepEqual(got.before, []);
    });
    test('the start screen has no last result when there is none', () => {
        assert.equal(screenOf({}, { record: record({ result: 0, message: null }) }).last, null);
    });
});

describe('the water tank at an open prompt', () => {
    const ACID = { step: 3, prompt: 2, acidFlag: true };
    const FRESH = { step: 6, prompt: 4, acidFlag: true, exposure: 1 };
    const FINAL = { step: 8, prompt: 5, acidFlag: true, exposure: 1 };
    const PLAIN_CHECK = { step: 2, prompt: 8 };
    const ACID_CHECK = { step: 4, prompt: 8, acidFlag: true };
    const RINSE_CHECK = { step: 7, prompt: 8, acidFlag: true };
    const WATER = { level: 21, minimum: 17 };
    const at = (over, tankCheck, more = {}) => screenOf({ promptNumber: 17, ...over, tankCheck }, { ...WATER, ...more });
    const marks = (screen) => screen.steps.flatMap(({ mark }, index) => (mark ? [[index + 1, mark]] : []));
    const main = (screen) => screen.buttons.find(({ kind }) => kind === BUTTON.MAIN);
    const OUT = 'The water tank is out. Empty it and rinse it. Then fill it to the top with fresh water and put it back.';
    const READS = 'The machine reads the water level. This takes up to 15 seconds.';
    const ADD_WATER = 'Add water to the water tank.';
    const ADD_ACID = 'Add acid mix to the water tank.';
    const CHANGE_WATER = 'The water level is low. Empty the water tank. Then fill it to the top with fresh water.';
    const WATER_READS = 'The machine reads enough water. Press only when the fresh water is in and the water tank is pushed in all the way.';
    const LIQUID_READS = 'The machine reads enough liquid. Press only when the water tank is pushed in all the way.';

    for (const [title, over, texts] of [
        ['the fresh water', FRESH, {
            2: 'Take the water tank out, also when it is full. The old water can have acid in it.', 3: OUT, 5: CHANGE_WATER, 1: WATER_READS,
        }],
        ['the last water', FINAL, {
            2: 'Take the water tank out, also when it is full. The old water can have a little acid in it.', 3: OUT, 5: CHANGE_WATER, 1: WATER_READS,
        }],
        ['the acid', ACID, {
            2: 'Take the water tank out.', 3: 'The water tank is out. Pour the acid mix in and put it back.',
            5: 'The level is low. Empty the old water out first. Then pour in all of the acid mix.',
            1: 'The machine reads enough liquid. Press only when the acid mix is in and the water tank is pushed in all the way.',
        }],
    ]) {
        for (const [value, text, ticks, on] of [
            [2, texts[2], [[2, 'now']], false],
            [3, texts[3], [[2, 'now']], false],
            [4, READS, [], false],
            [5, texts[5], [], false],
            [1, texts[1], [], true],
        ]) {
            test(`${title} with the value ${value}`, () => {
                const screen = at(over, value);
                assert.equal(screen.tank.text.key, text);
                assert.deepEqual(marks(screen), ticks);
                assert.equal(main(screen).waits, !on);
            });
        }
    }

    test('a tank that has enough water for the start but is not full asks for a change of the water and takes the press', () => {
        const screen = at(FRESH, 6);
        assert.equal(screen.tank.text.key, CHANGE_WATER);
        assert.deepEqual(marks(screen), []);
        assert.equal(main(screen).waits, false);
    });

    for (const [title, over, low] of [
        ['the cool-down', PLAIN_CHECK, ADD_WATER], ['the acid', ACID_CHECK, ADD_ACID], ['the rinse', RINSE_CHECK, ADD_WATER],
    ]) {
        test(`the tank check in ${title} ticks no step, and its stop stays on`, () => {
            for (const [value, text, on] of [
                [3, 'The water tank is out. Put it back.', false], [4, READS, false], [5, low, false], [1, LIQUID_READS, true],
            ]) {
                const screen = at(over, value);
                assert.equal(screen.tank.text.key, text);
                assert.deepEqual(marks(screen), []);
                assert.deepEqual(screen.buttons.map(({ waits }) => waits), [!on, false]);
                assert.deepEqual(screen.after, []);
            }
        });
    }

    test('the stop of the acid prompt stays on while the water tank is not ready', () => {
        assert.deepEqual(at(ACID, 3).buttons.map(({ waits }) => waits), [true, false]);
    });

    test('a machine or an app that does not report the water tank keeps the page with its button on', () => {
        for (const over of [ACID, FRESH, FINAL, PLAIN_CHECK, ACID_CHECK, RINSE_CHECK]) {
            for (const value of [null, undefined, 0, 7]) {
                const screen = at(over, value);
                assert.equal(screen.tank, null);
                assert.deepEqual(marks(screen), []);
                assert.equal(screen.buttons.some(({ waits }) => waits), false);
            }
        }
        assert.deepEqual(keys(at(RINSE_CHECK, null).after), ['The rinse can start again from the beginning.']);
    });

    test('the bar shows the level and the minimum, and no level while there is none to show', () => {
        const bar = (value, more) => {
            const { state, level, fill, minimum, mark } = at(FRESH, value, more).tank;
            return [state, level, fill, minimum, mark];
        };
        const line = ['17 mm', 17 / 65];
        assert.deepEqual(bar(1), ['level', '21 mm', 21 / 65, ...line]);
        assert.deepEqual(bar(5), ['level', '21 mm', 21 / 65, ...line]);
        assert.deepEqual(bar(6), ['level', '21 mm', 21 / 65, ...line]);
        assert.deepEqual(bar(2), ['empty', '–', 0, ...line]);
        assert.deepEqual(bar(3), ['empty', '–', 0, ...line]);
        assert.deepEqual(bar(4), ['reads', '…', 0, ...line]);
        assert.deepEqual(bar(1, { tankUnit: 'mL' }), ['level', '840 mL', 21 / 65, '680 mL', 17 / 65]);
        assert.deepEqual(bar(1, { minimum: null }), ['level', '21 mm', 21 / 65, null, null]);
    });

    test('with no water level the box shows its text and no bar', () => {
        for (const value of [1, 2, 3, 4, 5, 6]) {
            const { tank } = at(FRESH, value, { level: null });
            assert.equal(tank.state, null);
            assert.ok(tank.text.key);
        }
    });

    test('a wait for the water tank has no red text and does not say its cause a second time', () => {
        for (const over of [ACID, FRESH, FINAL, RINSE_CHECK]) {
            for (const cause of [4, 5]) {
                for (const value of [3, 4, 5]) {
                    const screen = at({ ...over, cause }, value, { refused: REFUSAL.CONFIRM, refusedAction: 1 });
                    assert.deepEqual(screen.alerts, []);
                    assert.equal(screen.cause, null);
                }
                assert.equal(at({ ...over, cause }, 1).cause, null);
            }
        }
        assert.equal(at({ ...FRESH, cause: 29 }, 3).cause.key, CAUSE_WORDS[29]);
    });

    test('a press that the machine refuses while its button is on says so', () => {
        const got = at({ ...FRESH, cause: 4 }, 1, { refused: REFUSAL.CONFIRM, refusedAction: 1 });
        assert.deepEqual(keys(got.alerts), ['The machine did not accept this.']);
    });

    test('the way out shows after the long wait at the fresh and the last water only', () => {
        const link = (over, value, tankStuck = true) => at(over, value, { tankStuck }).buttons.find(({ kind }) => kind === BUTTON.LINK);
        for (const over of [FRESH, FINAL]) {
            for (const value of [2, 3, 4, 5]) {
                const got = link(over, value);
                assert.equal(got.label, 'The page does not see the water tank');
                assert.deepEqual(got.command, confirm(ACTION.NO_TANK));
                assert.equal(got.waits, false);
                assert.deepEqual(got.ask, {
                    question: 'Is the water tank in the machine?',
                    detail: 'Take it out and empty it. Fill it with fresh water and push it in all the way. Wait 15 seconds. '
                        + 'If this page still does not change, press Continue.',
                    confirm: 'Continue', cancel: 'Go back', danger: false,
                });
                assert.equal(link(over, value, false), undefined);
            }
        }
        for (const over of [ACID, PLAIN_CHECK, ACID_CHECK, RINSE_CHECK]) assert.equal(link(over, 3), undefined);
        assert.equal(ACTION.NO_TANK, 9);
        assert.deepEqual(keys(at(FRESH, 3, { tankStuck: true, refused: REFUSAL.CONFIRM, refusedAction: 9 }).alerts),
            ['The machine did not accept this.']);
    });
});

describe('the live screen questions', () => {
    const S = (state, substate = 'idle') => ({ state, substate });
    test('an unfinished descale is idle with its own substate', () => {
        assert.equal(isDescalePending(true, S('idle', 'descalePending')), true);
        assert.equal(isDescalePending(true, S('idle')), false);
        assert.equal(isDescalePending(true, S('sleeping', 'descalePending')), false);
        assert.equal(isDescalePending(false, S('idle', 'descalePending')), false);
        assert.equal(isDescalePending(true, { ...S('idle', 'descalePending'), stale: true }), false);
    });
    test('the lock covers the unfinished idle and the three states, on a supporting machine only', () => {
        for (const reading of [S('idle', 'descalePending'), S('cooldown'), S('descaling'), S('waterPathRinse')]) {
            assert.equal(descaleLock(true, reading), 'descale');
            assert.equal(descaleLock(false, reading), null);
        }
        for (const reading of [S('idle'), S('needsWater'), S('espresso')]) assert.equal(descaleLock(true, reading), null);
    });

    test('Sleep is locked while the tank check is open, whatever the machine state is', () => {
        for (const state of ['idle', 'needsWater', 'busy', 'waterPathRinse', null]) {
            assert.equal(descaleSleepLock(true, state, true), 'descale', String(state));
            assert.equal(descaleSleepLock(false, state, true), null, String(state));
        }
    });

    test('Sleep is locked while the machine runs a step, and not between the steps', () => {
        for (const state of ['cooldown', 'descaling', 'waterPathRinse']) {
            assert.equal(descaleSleepLock(true, state), 'descale', state);
            assert.equal(descaleSleepLock(false, state), null, state);
        }
        for (const state of ['idle', 'needsWater', 'sleeping', 'espresso', null]) {
            assert.equal(descaleSleepLock(true, state), null, String(state));
        }
    });
});

test('every text of the page calls it the water tank', () => {
    const texts = new Set(Object.values(CAUSE_WORDS));
    const add = (value) => {
        if (typeof value === 'string') texts.add(value);
        else if (value && typeof value === 'object') Object.values(value).forEach(add);
    };
    const range = (count) => Array.from({ length: count }, (_, index) => index);
    for (const step of range(11)) {
        for (const prompt of range(9)) {
            for (const [acidFlag, passes, exposure] of [[false, 0, 0], [true, 0, 0], [true, 1, 1]]) {
                for (const [cause, tankCheck] of [[0, null], [5, null], ...[1, 2, 3, 4, 5, 6].map((value) => [0, value])]) {
                    const over = { step, prompt, promptNumber: 1, acidFlag, passes, exposure, cause, tankCheck };
                    for (const more of [{}, { tankStuck: true }, { machineState: 'descaling' }, { refused: REFUSAL.CONFIRM, refusedAction: 1 }]) {
                        const { name: _, ...shown } = screenOf(over, more);
                        add(shown);
                    }
                }
            }
        }
    }
    const named = [...texts].filter((text) => /\btank\b/i.test(text));
    assert.ok(named.length >= 20, `${named.length} texts name the tank`);
    assert.deepEqual(named.filter((text) => /(?<!\bwater )\btank\b/i.test(text)), []);
});

test('a body that is not a status is no status', () => {
    for (const body of [null, 'x', [], {}, { step: '1' }]) assert.equal(readDescaleStatus(body), null);
    assert.equal(readDescaleRecord(null), null);
});
