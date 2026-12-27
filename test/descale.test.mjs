import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    ACTION, BUTTON, CAUSE_WORDS, COMMAND, DESCALE_PAGE, REFUSAL, SCREEN, descaleLock, descalePage, descaleScreen,
    isDescalePending, readDescaleRecord, readDescaleStatus,
} from '../src/lib/descale.js';

const status = (over = {}) => readDescaleStatus({
    step: 0, prompt: 0, promptNumber: 0, mode: 0, passes: 0, acidFlag: false, exposure: 0,
    heatersLocked: false, recommendedLevel: 0, cause: 0, minutesLeft: null, progress: null,
    flowReference: null, flowFirst: null, flowLast: null, lastFlow: null, ...over,
});
const screenOf = (over = {}, more = {}) => descaleScreen({
    status: status(over), machineState: 'idle', owned: true, ...more,
});
const keys = (screen) => screen.lines.map((line) => line.key);
const buttons = (screen) => screen.buttons.map(({ label, command }) => [label, command]);
const confirm = (action, promptNumber) => ({ kind: COMMAND.CONFIRM, action, promptNumber });
const start = (phase) => ({ kind: COMMAND.START, phase });
const STOP = { kind: COMMAND.STOP };

test('the machine and its capability pick the page', () => {
    assert.equal(descalePage('de1', false), DESCALE_PAGE.PLAIN);
    assert.equal(descalePage('de1', true), DESCALE_PAGE.PLAIN);
    assert.equal(descalePage('bengle', true), DESCALE_PAGE.GUIDED);
    assert.equal(descalePage('bengle', false), DESCALE_PAGE.UPDATE);
    assert.equal(descalePage(null, false), DESCALE_PAGE.WAITING);
});

describe('the screen for each status', () => {
    test('no session shows the start screen, its list and one start', () => {
        const screen = screenOf();
        assert.equal(screen.name, SCREEN.START);
        assert.equal(screen.heading.key, 'Descale the machine');
        assert.deepEqual(screen.needs, [
            '75 g of citric acid', 'A jug of 2 L or more', 'Water for 4 tank fills',
            'Leave the tip on the steam wand',
        ]);
        assert.deepEqual(buttons(screen), [['Start', start('cooldown')]]);
    });

    const PROMPTS = [
        [1, 1, SCREEN.PLAIN_WATER, 'Fill the tank with plain water', [['Water is in', confirm(1, 17)]]],
        [3, 2, SCREEN.ACID_IN, 'Fill the tank with acid', [['Acid is in', confirm(2, 17)], ['Stop', STOP]]],
        [5, 3, SCREEN.PASS_OFFER, 'Some scale is left',
            [['Add fresh acid', confirm(3, 17)], ['Finish and rinse', confirm(4, 17)]]],
        [6, 4, SCREEN.FRESH_WATER, 'Fill the tank with fresh water', [['Fresh water is in', confirm(1, 17)]]],
        [8, 5, SCREEN.FINAL_WATER, 'Change the water one more time', [['Fresh water is in', confirm(1, 17)]]],
        [10, 6, SCREEN.RINSE_FAILED, 'The rinse did not finish',
            [['Try the rinse again', confirm(1, 17)], ['Clear the acid lock', confirm(5, 17)]]],
        [10, 7, SCREEN.CLEAR_WARNING, 'Clear the acid lock?',
            [['Back to the rinse', confirm(1, 17)], ['Clear the lock', confirm(6, 17)]]],
        [7, 8, SCREEN.CHECK_TANK, 'Check the tank', []],
    ];
    for (const [step, prompt, name, heading, wanted] of PROMPTS) {
        for (const machineState of ['idle', 'needsWater', 'busy', 'descaling', null]) {
            test(`prompt ${prompt} in ${machineState} shows ${name} and answers with its own number`, () => {
                const screen = screenOf({ step, prompt, promptNumber: 17, acidFlag: step > 2 }, { machineState });
                assert.equal(screen.name, name);
                assert.equal(screen.heading.key, heading);
                assert.deepEqual(buttons(screen), step > 2 ? wanted : [...wanted, ['End the descale', STOP]]);
                assert.equal(screen.buttons.filter((b) => b.kind === BUTTON.MAIN).length, wanted.length ? 1 : 0);
            });
        }
    }

    test('each screen of an open session ends with End the descale while no acid is in', () => {
        const END = ['End the descale', STOP];
        for (const [step, prompt, , , wanted] of PROMPTS) {
            const got = buttons(screenOf({ step, prompt, promptNumber: 17 }));
            assert.deepEqual(got, [...wanted.filter(([label]) => label !== 'Stop'), END], `prompt ${prompt}`);
        }
        for (const step of [1, 2, 3, 4, 5, 6, 7, 8, 14]) {
            assert.deepEqual(buttons(screenOf({ step }, { machineState: 'descaling' })), [END], `step ${step}`);
        }
        assert.deepEqual(buttons(screenOf({ step: 1 }, { owned: false })).at(-1), END);
        assert.equal(buttons(screenOf()).length, 1);
        assert.equal(buttons(screenOf({}, { ended: true })).length, 1);
    });

    test('the clear is the destructive button and the way back is the main one', () => {
        const screen = screenOf({ step: 10, prompt: 7, promptNumber: 4, acidFlag: true });
        assert.deepEqual(screen.buttons.map((b) => b.kind), [BUTTON.MAIN, BUTTON.DANGER]);
    });

    const RUNNING = [
        [1, 'cooldown', SCREEN.COOLING, 'Cooling and checking the machine', 'End the descale'],
        [2, 'cooldown', SCREEN.COOLING, 'Cooling and checking the machine', 'End the descale'],
        [3, 'descaling', SCREEN.DESCALING, 'Descaling', 'Stop'],
        [4, 'descaling', SCREEN.DESCALING, 'Descaling', 'Stop'],
        [5, 'descaling', SCREEN.DESCALING, 'Descaling', 'Stop'],
        [6, 'waterPathRinse', SCREEN.RINSING, 'Rinsing', 'Stop'],
        [7, 'waterPathRinse', SCREEN.RINSING, 'Rinsing', 'Stop'],
        [8, 'waterPathRinse', SCREEN.RINSING, 'Rinsing', 'Stop'],
    ];
    for (const [step, machineState, name, heading, label] of RUNNING) {
        test(`step ${step} without a prompt shows ${name}`, () => {
            const screen = screenOf({ step, mode: 1, acidFlag: step > 2 }, { machineState });
            assert.equal(screen.name, name);
            assert.equal(screen.heading.key, heading);
            assert.deepEqual(buttons(screen), [[label, STOP]]);
        });
    }

    test('the end question names the rinse only when acid can be in the machine', () => {
        const ask = (over, machineState) => screenOf(over, { machineState }).buttons.at(-1).ask;
        assert.deepEqual(ask({ step: 1 }, 'cooldown'), { question: 'End the descale?', detail: null });
        const after = {
            question: 'Stop and rinse?', detail: 'The machine stops and then asks for fresh water.',
        };
        assert.deepEqual(ask({ step: 3, prompt: 2, promptNumber: 1, acidFlag: true }, 'idle'), after);
        assert.deepEqual(ask({ step: 4, acidFlag: true }, 'descaling'), after);
        assert.deepEqual(ask({ step: 7, acidFlag: true }, 'waterPathRinse'), after);
    });

    for (const [mode, heading, time] of [
        [1, 'The machine picked Routine', 'About 1 hour.'],
        [2, 'The machine picked Deep', 'About 1 hour 20 min, and about 35 min for each extra pass.'],
    ]) {
        for (const machineState of ['idle', 'needsWater', 'busy']) {
            test(`step 2 after the check in ${machineState} offers the acid for mode ${mode}`, () => {
                const screen = screenOf({ step: 2, mode }, { machineState });
                assert.equal(screen.name, SCREEN.PICKED);
                assert.equal(screen.heading.key, heading);
                assert.deepEqual(keys(screen), [time, 'Continue in the next 30 minutes.']);
                assert.deepEqual(buttons(screen), [['Continue', start('acid')], ['End the descale', STOP]]);
            });
        }
    }

    test('step 2 without a mode still shows the check', () => {
        assert.equal(screenOf({ step: 2, mode: 0 }).name, SCREEN.COOLING);
    });

    for (const machineState of ['idle', 'needsWater', 'busy']) {
        for (const step of [0, 4, 7, 10]) {
            test(`acid without a prompt at step ${step} in ${machineState} offers the rinse`, () => {
                const screen = screenOf({ step, acidFlag: true, cause: 32 }, { machineState, owned: false });
                assert.equal(screen.name, SCREEN.UNFINISHED);
                assert.ok(keys(screen).includes(CAUSE_WORDS[32]));
                assert.deepEqual(buttons(screen), [['Start the rinse', start('rinse')]]);
            });
        }
    }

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
            { step: 1 }, { step: 2, mode: 1 }, { step: 3, prompt: 2, promptNumber: 9, acidFlag: true },
            { step: 10, prompt: 6, promptNumber: 9, acidFlag: true },
        ]) {
            const screen = screenOf(over, { machineState: over.step === 1 ? 'cooldown' : 'idle', owned: false });
            assert.equal(screen.name, SCREEN.OPEN);
            assert.deepEqual(keys(screen), ['The machine waits for the next step.']);
            assert.deepEqual(buttons(screen)[0], ['Continue on this tablet', confirm(ACTION.CONTINUE, 0)]);
            assert.equal(screen.buttons.length, over.acidFlag ? 1 : 2);
        }
    });

    test('an unknown prompt and an unknown step keep a way to stop and guess no answer', () => {
        const prompt = screenOf({ step: 4, prompt: 9, promptNumber: 3, acidFlag: true }, { machineState: 'descaling' });
        assert.equal(prompt.name, SCREEN.UNKNOWN);
        assert.deepEqual(buttons(prompt), [['Stop', STOP]]);
        const step = screenOf({ step: 14 }, { machineState: 'descaling' });
        assert.equal(step.name, SCREEN.UNKNOWN);
        assert.deepEqual(buttons(step), [['End the descale', STOP]]);
    });

    test('no answer yet shows no button', () => {
        const screen = descaleScreen({ status: null });
        assert.equal(screen.name, SCREEN.WAITING);
        assert.deepEqual(screen.buttons, []);
    });
});

describe('progress and time', () => {
    test('a number gives a bar and null gives none', () => {
        assert.equal(screenOf({ step: 4, progress: 0.25, acidFlag: true }, { machineState: 'descaling' }).progress, 0.25);
        assert.equal(screenOf({ step: 4, progress: 0, acidFlag: true }, { machineState: 'descaling' }).progress, 0);
        assert.equal(screenOf({ step: 4, acidFlag: true }, { machineState: 'descaling' }).progress, null);
    });
    test('the acid time shows only at the two acid prompts, and only as a number', () => {
        const at = (over, more = {}) => screenOf({ promptNumber: 3, acidFlag: true, minutesLeft: 150, ...over }, more)
            .lines.filter((line) => line.params?.n === 150);
        const wanted = [{ key: 'Do this in the next {n} min.', params: { n: 150 } }];
        assert.deepEqual(at({ step: 3, prompt: 2 }), wanted);
        assert.deepEqual(at({ step: 5, prompt: 3 }), wanted);
        for (const [step, prompt] of [[6, 4], [8, 5], [10, 6], [10, 7], [7, 8]]) {
            assert.deepEqual(at({ step, prompt }), [], `prompt ${prompt}`);
        }
        assert.deepEqual(at({ step: 4 }, { machineState: 'descaling' }), []);
        assert.deepEqual(at({ step: 7 }, { machineState: 'waterPathRinse' }), []);
        assert.deepEqual(at({ step: 3, prompt: 2 }, { owned: false }), []);
        assert.equal(keys(screenOf({ step: 3, prompt: 2, promptNumber: 3 })).length, 1);
    });
});

describe('causes and levels', () => {
    const KNOWN = [...Array.from({ length: 13 }, (_, i) => i + 1), ...Array.from({ length: 14 }, (_, i) => i + 20)];
    for (const cause of KNOWN) {
        test(`cause ${cause} has its own words`, () => {
            assert.equal(typeof CAUSE_WORDS[cause], 'string');
            assert.deepEqual(screenOf({ cause }).lines[0], { key: CAUSE_WORDS[cause] });
        });
    }
    test('there is no other cause, and no two causes share a sentence', () => {
        assert.deepEqual(Object.keys(CAUSE_WORDS).map(Number), KNOWN);
        assert.equal(new Set(Object.values(CAUSE_WORDS)).size, KNOWN.length);
    });
    test('an unknown cause shows its number and no cause shows nothing', () => {
        assert.deepEqual(screenOf({ cause: 77 }).lines[0], { key: 'Cause {n}', params: { n: 77 } });
        assert.equal(screenOf({ cause: 0 }).lines.length, 1);
        assert.ok(keys(screenOf({ step: 10, prompt: 6, promptNumber: 1, acidFlag: true, cause: 77 })).includes('Cause {n}'));
    });

    const failed = (recommendedLevel, step = 10) => screenOf({
        step, prompt: 6, promptNumber: 5, acidFlag: true, cause: 12, recommendedLevel,
    });
    test('level 1 adds nothing', () => assert.deepEqual(keys(failed(1)), [CAUSE_WORDS[12]]));
    test('level 2 names support, and the extra rinse only in the hold', () => {
        assert.deepEqual(keys(failed(2)), [CAUSE_WORDS[12], 'Contact support and tell them this cause.']);
        assert.deepEqual(buttons(failed(2)).at(-1), ['Support allowed one more rinse', confirm(7, 0)]);
        assert.equal(failed(2, 7).buttons.length, 2);
    });
    test('level 3 names a service visit and hides no button', () => {
        assert.deepEqual(keys(failed(3)), [CAUSE_WORDS[12], 'Do not use the machine. It needs a service visit.']);
        assert.equal(failed(3).buttons.length, 2);
    });
});

describe('refusals', () => {
    const REFUSED = 'The machine did not accept this.';
    const TANK = 'Take the tank out, fill it and put it back.';
    const THREE = 'After 3 tries the rinse counts as failed.';
    const at = (over) => keys(screenOf({ promptNumber: 3, ...over }, { refused: REFUSAL.CONFIRM }));

    test('a refused confirm says so and gives the tank as the remedy', () => {
        const got = at({ step: 1, prompt: 1 });
        assert.ok(got.includes(REFUSED) && got.includes(TANK) && !got.includes(THREE));
    });
    test('the tank causes replace the general remedy', () => {
        for (const cause of [4, 5]) {
            const got = at({ step: 1, prompt: 1, cause });
            assert.ok(got.includes(CAUSE_WORDS[cause]) && !got.includes(TANK));
        }
        assert.ok(at({ step: 1, prompt: 1, cause: 12 }).includes(TANK));
    });
    test('the rinse prompts name the three tries', () => {
        assert.ok(at({ step: 6, prompt: 4, acidFlag: true }).includes(THREE));
        assert.ok(at({ step: 8, prompt: 5, acidFlag: true }).includes(THREE));
    });
    test('a stop or a start that fails has no tank remedy', () => {
        const got = keys(screenOf({ step: 3, prompt: 2, promptNumber: 3, acidFlag: true }, { refused: REFUSAL.COMMAND }));
        assert.ok(got.includes(REFUSED) && !got.includes(TANK));
    });
    test('a cause is said one time', () => {
        const got = at({ step: 10, prompt: 6, acidFlag: true, cause: 4 });
        assert.equal(got.filter((key) => key === CAUSE_WORDS[4]).length, 1);
    });
    test('a refusal takes no button away', () => {
        const over = { step: 6, prompt: 4, promptNumber: 3, acidFlag: true, cause: 5, recommendedLevel: 3 };
        assert.deepEqual(screenOf(over, { refused: REFUSAL.CONFIRM }).buttons, screenOf(over).buttons);
    });
    test('a refused start shows the cause, and too hot counts as a cause', () => {
        const cause = screenOf({ cause: 9 });
        assert.equal(cause.name, SCREEN.START);
        assert.ok(keys(cause).includes(CAUSE_WORDS[9]));
        assert.ok(keys(screenOf({}, { substate: 'errorTooHotForDescale' })).includes(CAUSE_WORDS[2]));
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
    for (const [over, heading, text] of [
        [{ message: 0 }, 'Descale complete', null],
        [{ message: 1 }, 'Descale complete', 'Water flows better now.'],
        [{ message: 2 }, 'Descale complete', 'No measurable change in the flow.'],
        [{ message: 3 }, 'Descale complete', 'Some scale is still there. Contact support.'],
        [{ result: 2, message: 3 }, 'The descale ended before any acid went in.', 'The machine is ready.'],
        [{ result: 3 }, 'The acid lock is cleared.', null],
        [{ result: 9 }, 'The descale ended.', null],
    ]) {
        test(`${JSON.stringify(over)} reads ${heading}`, () => {
            assert.deepEqual(screenOf({}, { record: record(over) }).last, { heading, text });
            const screen = screenOf({}, { ended: true, record: record(over) });
            assert.equal(screen.name, SCREEN.ENDED);
            assert.equal(screen.heading.key, heading);
            assert.deepEqual(buttons(screen), [['Done', { kind: COMMAND.DONE }]]);
        });
    }
    test('an end without a readable record is still an end', () => {
        assert.equal(screenOf({}, { ended: true, record: null }).heading.key, 'The descale ended.');
    });
    test('the start screen carries the last record, and none when there is none', () => {
        assert.deepEqual(screenOf({}, { record: record({ message: 1 }) }).last,
            { heading: 'Descale complete', text: 'Water flows better now.' });
        assert.equal(screenOf({}, { record: record({ result: 0, message: null }) }).last, null);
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
});

test('a body that is not a status is no status', () => {
    for (const body of [null, 'x', [], {}, { step: '1' }]) assert.equal(readDescaleStatus(body), null);
    assert.equal(readDescaleRecord(null), null);
});
