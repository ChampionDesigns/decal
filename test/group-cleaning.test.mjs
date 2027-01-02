import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { cleaningScreen, readCleaningStatus } from '../src/lib/group-cleaning.js';
import { refusalWords } from '../src/lib/start-refusal.js';

const REST = {
    run: 0, stage: 0, block: 0, repeat: 0, secondsLeft: 0, result: 0, safeToOpen: false, rinseNecessary: false,
};
const screenOf = (served, state = {}) => {
    const status = readCleaningStatus({ ...REST, ...served });
    return cleaningScreen({
        status, machineState: 'idle', view: null, run: null, lost: false, lostInRun: false,
        canFlush: true, ...state,
    });
};
const ids = (screen) => screen.buttons.map(({ id }) => id).join(' ');
const mainOf = (screen) => screen.buttons.filter(({ kind }) => kind === 'main').map(({ id }) => id).join(' ');
const wordsOf = ({ heading, alerts, lines, steps, needs, after }) => [heading, ...alerts, ...lines, ...steps, ...needs, ...after];
const TAKE_OFF = 'Take the portafilter off slowly, over the drip tray.';
const RINSE_FIRST = 'Cleaner can still be in the group. Rinse the group before the next drink.';
const PRESSURE = 'The portafilter can be under pressure. Do not force it.';

describe('a run', () => {
    test('the soak has its heading and the time left', () => {
        const soak = screenOf({
            run: 1, stage: 3, block: 2, repeat: 2, secondsLeft: 184, result: 0, rinseNecessary: true,
        }, { machineState: 'cleaning' });
        assert.equal(soak.heading, 'The cleaner soaks.');
        assert.equal(soak.time, '3:04');
        assert.deepEqual(soak.alerts, ['Do not touch the portafilter.']);
        assert.equal(ids(soak), 'stop');
    });

    for (const [name, served, heading, buttons, time = '1:00'] of [
        ['the spread', { stage: 2, block: 1 }, 'The cleaner goes into the group.', 'stop'],
        ['the soak', { stage: 4, block: 2 }, 'The cleaner soaks.', 'stop'],
        ['the flush', { stage: 3, block: 3 }, 'The machine flushes the group.', 'stop'],
        ['the rinse', { run: 2, stage: 5, block: 4 }, 'The machine rinses the group.', 'stop'],
        ['the safe end', { stage: 6, block: 0 }, 'The pressure goes down.', '', null],
        ['a newer block', { stage: 3, block: 9 }, 'The machine cleans the group.', 'stop'],
    ]) {
        test(`${name} has its heading and its Stop`, () => {
            const shown = screenOf({ run: 1, secondsLeft: 60, ...served });
            assert.equal(shown.heading, heading);
            assert.equal(shown.time, time);
            assert.equal(ids(shown), buttons);
            assert.deepEqual(shown.alerts, ['Do not touch the portafilter.']);
        });
    }

    test('the heat shows its longest time and no countdown', () => {
        const heat = screenOf({ run: 1, stage: 1, secondsLeft: null });
        assert.equal(heat.heading, 'The machine heats the water.');
        assert.deepEqual(heat.lines, ['This can take up to 10 minutes.']);
        assert.equal(heat.time, null);
        assert.equal(ids(heat), 'stop');
    });
});

describe('a run that did not finish', () => {
    for (const [result, cause] of [
        [2, 'You stopped it.'],
        [3, 'The pressure did not go up. Check that the blind basket is in.'],
        [4, 'The drain did not open.'],
        [5, 'The water tank is empty.'],
        [6, 'The pressure was too high.'],
        [7, 'The machine stopped. Check the front switch and the power.'],
        [8, 'The water did not get hot in time.'],
        [9, 'The drain opened late.'],
        [99, 'The machine gave no reason.'],
    ]) {
        test(`result ${result} names its cause`, () => {
            const ended = screenOf({ run: 1, result });
            assert.equal(ended.heading, 'The cleaning did not finish');
            assert.equal(ended.lines[0], cause);
            assert.equal(screenOf({ run: 2, result }).heading, 'The rinse did not finish');
            assert.ok(!wordsOf(ended).includes(TAKE_OFF));
        });
    }

    test('a basket that is safe to open comes off with a warning about its water', () => {
        const clean = screenOf({ run: 1, result: 2, safeToOpen: true, rinseNecessary: true });
        assert.deepEqual(clean.alerts, ['The basket can be full of hot water with cleaner.', RINSE_FIRST]);
        assert.ok(clean.lines.includes(TAKE_OFF));
        const rinse = screenOf({ run: 2, result: 2, safeToOpen: true });
        assert.deepEqual(rinse.alerts, ['The basket can be full of hot water.']);
    });

    test('a run that the power or the front switch ended warns about the pressure', () => {
        for (const served of [{ run: 1, result: 7 }, { run: 0, rinseNecessary: true }]) {
            const ended = screenOf(served);
            assert.ok(ended.alerts.includes(PRESSURE));
            assert.ok(ended.lines.includes('Empty the water tank and rinse it.'));
        }
        assert.ok(!screenOf({ run: 1, result: 2 }).alerts.includes(PRESSURE));
        assert.ok(screenOf({ run: 1, result: 2 }, { lostInRun: true }).alerts.includes(PRESSURE));
    });

    test('a shut drain keeps the portafilter on and offers no button, whatever the user opened', () => {
        const shut = screenOf({ run: 1, result: 4, rinseNecessary: true });
        assert.deepEqual(shut.alerts, ['Do not take the portafilter off. It is under pressure.', RINSE_FIRST]);
        assert.deepEqual(shut.lines, ['The drain did not open.', 'Empty the water tank and rinse it.', 'Ask for help.']);
        assert.equal(ids(shut), '');
        for (const view of ['choose', 'prepare']) {
            assert.deepEqual(screenOf({ run: 1, result: 4, rinseNecessary: true }, { view, run: 'rinse' }), shut);
        }
    });

    test('a slow drain that let the pressure go down lets the portafilter off and keeps the usual buttons', () => {
        const slow = screenOf({ run: 1, result: 9, safeToOpen: true, rinseNecessary: true });
        assert.deepEqual(slow.alerts, ['The basket can be full of hot water with cleaner.', RINSE_FIRST]);
        assert.deepEqual(slow.lines, ['The drain opened late.', TAKE_OFF]);
        assert.equal(ids(slow), 'rinse back');
        assert.equal(ids(screenOf({ run: 2, result: 9, safeToOpen: true })), 'retry back');
    });

    test('the main button is the rinse when cleaner can be in the group, else Try again', () => {
        assert.equal(mainOf(screenOf({ run: 1, result: 3, rinseNecessary: true })), 'rinse');
        assert.equal(mainOf(screenOf({ run: 1, result: 8 })), 'retry');
    });
});

describe('the screens for the user', () => {
    test('Choose makes the rinse the main button when cleaner can be in the group', () => {
        assert.equal(mainOf(screenOf({})), 'clean');
        const rinse = screenOf({ run: 1, result: 1, rinseNecessary: true });
        assert.equal(rinse.name, 'choose');
        assert.equal(mainOf(rinse), 'rinse');
        assert.deepEqual(rinse.alerts, [RINSE_FIRST]);
    });

    test('Flush shows only where the app can start one, and turns into Stop while it runs', () => {
        const good = { run: 1, result: 1, safeToOpen: true };
        assert.equal(ids(screenOf(good, { view: 'empty' })), 'flush next');
        assert.equal(ids(screenOf(good, { view: 'empty', canFlush: false })), 'next');
        assert.equal(ids(screenOf(good, { view: 'empty', machineState: 'flush' })), 'stop next');
    });

    test('the page does not say to take the portafilter off while the group flushes', () => {
        for (const view of ['empty', 'finish']) {
            const flush = screenOf({ run: 1, result: 1, safeToOpen: true }, { view, machineState: 'flush' });
            assert.ok(!wordsOf(flush).some((words) => words?.startsWith('Take the portafilter off')), view);
        }
    });

    test('a cleaning that ended does not say to take the portafilter off while the group flushes', () => {
        const served = { run: 1, result: 2, safeToOpen: true };
        const ready = screenOf(served);
        assert.equal(ready.name, 'ended');
        assert.ok(wordsOf(ready).includes(TAKE_OFF));
        const flush = screenOf(served, { machineState: 'flush' });
        assert.equal(flush.name, 'ended');
        assert.ok(!wordsOf(flush).includes(TAKE_OFF));
        assert.notDeepEqual(flush.alerts, ready.alerts);
    });

    test('the page says to take the portafilter off only while the machine says it is safe', () => {
        for (const view of ['empty', 'finish']) {
            assert.ok(wordsOf(screenOf({ run: 1, result: 1, safeToOpen: true }, { view })).includes(TAKE_OFF));
            const after = wordsOf(screenOf({ run: 1, result: 1 }, { view }));
            assert.ok(!after.some((words) => words?.startsWith('Take the portafilter off')));
        }
    });
});

test('each reason of a refused start has its words', () => {
    for (const [reason, words] of [
        [1, 'The group is still cold. Wait until it is warm. Then try again.'],
        [21, 'The pump is not ready. Wait a moment, then try again.'],
        [25, 'Fill the water tank first.'],
        [27, 'A descale is not finished. Finish it first.'],
        [101, 'A firmware update runs. Wait until it ends.'],
        [102, 'The machine still works. Wait until it stops.'],
        [103, 'The app still sends the profile. Wait a moment. Then try again.'],
        [106, 'The profile did not reach the machine completely. Load the profile again.'],
        [107, 'The heaters do not have power yet. Wait 5 seconds. Then try again.'],
        [204, 'A temperature sensor is faulty. Contact Decent support.'],
        [217, 'The machine has no mains power.'],
        [218, 'The pump reset did not complete. Put the machine to sleep and wake it. Then try again.'],
        [219, 'The pump needs service.'],
        [220, 'The front switch is off. Turn it on.'],
        [221, 'The pumps do not work. Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch.'],
        ...[3, 104, 105, 108, 109, 223].map((other) => [other, 'The machine cannot do this now.']),
        [null, 'The machine cannot do this now.'],
    ]) assert.equal(refusalWords(reason), words, `${reason}`);
});
