import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    groupCleaningNotice,
    NOTICE, NOTICE_ORDER, MACHINE_NOTICE_WORDS,
    isFrontSwitchOff, isOutOfWater, isPistonPurgeNeeded, drinkLock, DRINK_LOCK_WORDS, noticeFor,
    isDrinkRequestLocked, isMachineError, machineErrorBanner,
} from '../src/screens/live-notices.js';
import {
    MACHINE_STATE, MACHINE_STATES, MACHINE_SUBSTATE, MACHINE_SUBSTATES,
} from '../src/data/machine-state.js';
import { readMachineSnapshot } from '../src/data/rea-address.js';
import { FEED_STATUS, valueOf } from '../src/stores/feed-store.js';
import { READING_FRESHNESS, freshnessOf } from '../src/lib/feed-freshness.js';

const SWITCH_OFF = MACHINE_SUBSTATE.ERROR_FRONT_SWITCH_OFF;
const TOO_HOT = MACHINE_SUBSTATE.ERROR_TOO_HOT_FOR_DESCALE;
const reading = (state, substate = MACHINE_SUBSTATE.IDLE, stale = false) => ({ state, substate, stale });
const machineNoticeFor = (r) => {
    if (isFrontSwitchOff(r)) return NOTICE.FRONT_SWITCH;
    if (isOutOfWater(r)) return NOTICE.OUT_OF_WATER;
    return null;
};
const ERRORS = MACHINE_SUBSTATES.filter((name) => name.startsWith('error') && name !== SWITCH_OFF);

describe('isFrontSwitchOff', () => {
    test('true for idle and schedIdle with the front switch substate', () => {
        assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.IDLE, SWITCH_OFF)), true);
        assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.SCHED_IDLE, SWITCH_OFF)), true);
    });

    test('false for idle with the ready substate', () => {
        assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.IDLE, MACHINE_SUBSTATE.IDLE)), false);
        assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.SCHED_IDLE, MACHINE_SUBSTATE.IDLE)), false);
    });

    test('false for every other state with the front switch substate', () => {
        for (const state of MACHINE_STATES) {
            if (state === MACHINE_STATE.IDLE || state === MACHINE_STATE.SCHED_IDLE) continue;
            assert.equal(isFrontSwitchOff(reading(state, SWITCH_OFF)), false, state);
        }
    });

    test('false for every other error substate', () => {
        assert.ok(ERRORS.length > 0);
        for (const substate of ERRORS) {
            assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.IDLE, substate)), false, substate);
        }
    });

    test('false for a stale feed and for no reading', () => {
        assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.IDLE, SWITCH_OFF, true)), false);
        assert.equal(isFrontSwitchOff(reading(null, null)), false);
        assert.equal(isFrontSwitchOff(reading(MACHINE_STATE.IDLE, null)), false);
        assert.equal(isFrontSwitchOff(null), false);
        assert.equal(isFrontSwitchOff(undefined), false);
    });
});

describe('isOutOfWater', () => {
    test('true for needsWater, with each substate the contract shows for it', () => {
        for (const substate of [MACHINE_SUBSTATE.IDLE, MACHINE_SUBSTATE.REFILL_STOPPED, null]) {
            assert.equal(isOutOfWater(reading(MACHINE_STATE.NEEDS_WATER, substate)), true, String(substate));
        }
    });

    test('false for idle, sleeping and every other state', () => {
        for (const state of MACHINE_STATES) {
            if (state === MACHINE_STATE.NEEDS_WATER) continue;
            assert.equal(isOutOfWater(reading(state)), false, state);
        }
    });

    test('false for other errors, and for the refill substate outside needsWater', () => {
        for (const substate of [...ERRORS, SWITCH_OFF, MACHINE_SUBSTATE.REFILL_STOPPED]) {
            assert.equal(isOutOfWater(reading(MACHINE_STATE.IDLE, substate)), false, substate);
        }
        assert.equal(isOutOfWater(reading(MACHINE_STATE.ERROR, MACHINE_SUBSTATE.ERROR_W_LEVEL)), false);
    });

    test('false for a stale feed and for no reading', () => {
        assert.equal(isOutOfWater(reading(MACHINE_STATE.NEEDS_WATER, MACHINE_SUBSTATE.IDLE, true)), false);
        assert.equal(isOutOfWater(reading(null, null)), false);
        assert.equal(isOutOfWater(null), false);
    });
});

describe('the two conditions and their words', () => {
    test('each condition names its own notice', () => {
        assert.equal(machineNoticeFor(reading(MACHINE_STATE.IDLE, SWITCH_OFF)), NOTICE.FRONT_SWITCH);
        assert.equal(machineNoticeFor(reading(MACHINE_STATE.NEEDS_WATER)), NOTICE.OUT_OF_WATER);
        assert.equal(machineNoticeFor(reading(MACHINE_STATE.IDLE)), null);
    });

    test('the chip and banner words are the agreed ones', () => {
        const fs = MACHINE_NOTICE_WORDS[NOTICE.FRONT_SWITCH];
        assert.equal(fs.headline, 'Front switch is off');
        assert.equal(fs.remedy,
            'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.');
        assert.equal(fs.status, 'Front switch off');
        assert.equal(fs.bannerTone, null);
        const water = MACHINE_NOTICE_WORDS[NOTICE.OUT_OF_WATER];
        assert.equal(water.headline, 'Out of water');
        assert.equal(water.status, 'Out of water');
        assert.equal(water.bannerTone, 'water');
    });
});

describe('the notice order', () => {
    test('the order table lists each notice in severity order', () => {
        assert.deepEqual(NOTICE_ORDER.map((row) => row.notice), [
            NOTICE.CONNECTION, NOTICE.MACHINE_ERROR, NOTICE.FRONT_SWITCH, NOTICE.OUT_OF_WATER, NOTICE.REFUSAL,
            NOTICE.COMMAND, NOTICE.TARE, NOTICE.DESCALE_PENDING,
            NOTICE.DESCALE_RUNNING, NOTICE.CLEANING_RUNNING, NOTICE.PURGE_NEEDED, NOTICE.RINSE_NEEDED,
            NOTICE.SCALE_SILENT, NOTICE.CONNECTION, NOTICE.COMMAND, NOTICE.TARE, NOTICE.PROFILE_UPLOAD,
        ]);
    });

    test('the unfinished descale has its words, and its lock turns every drink request off', () => {
        assert.equal(noticeFor({ machine: NOTICE.DESCALE_PENDING, connection: 'status' }), NOTICE.DESCALE_PENDING);
        assert.equal(noticeFor({ machine: NOTICE.DESCALE_PENDING, refusal: true }), NOTICE.REFUSAL);
        assert.equal(MACHINE_NOTICE_WORDS[NOTICE.DESCALE_PENDING].headline, 'The descale is not finished');
        assert.equal(noticeFor({ machine: NOTICE.DESCALE_RUNNING, connection: 'status' }), NOTICE.DESCALE_RUNNING);
        assert.equal(MACHINE_NOTICE_WORDS[NOTICE.DESCALE_RUNNING].headline, 'The machine is descaling');
        assert.equal(MACHINE_NOTICE_WORDS[NOTICE.DESCALE_RUNNING].status, 'Descaling');
        assert.equal(DRINK_LOCK_WORDS.descale, 'Off until the descale is finished.');
        for (const state of [
            MACHINE_STATE.ESPRESSO, MACHINE_STATE.HOT_WATER, MACHINE_STATE.STEAM, MACHINE_STATE.FLUSH,
        ]) {
            assert.equal(isDrinkRequestLocked(state, null, MACHINE_STATE.IDLE, 'descale'), true, state);
            assert.equal(isDrinkRequestLocked(state, null, MACHINE_STATE.IDLE, null), false, state);
        }
        for (const state of [MACHINE_STATE.IDLE, MACHINE_STATE.SLEEPING]) {
            assert.equal(isDrinkRequestLocked(state, null, MACHINE_STATE.IDLE, 'descale'), false, state);
        }
    });

    test('a refused load and the result of a press hide the line about the upload', () => {
        const profileUpload = 'The line';
        assert.equal(noticeFor({ profileUpload }), NOTICE.PROFILE_UPLOAD);
        assert.equal(noticeFor({ profileUpload, refusal: true }), NOTICE.REFUSAL);
        assert.equal(noticeFor({ profileUpload, command: { alert: true } }), NOTICE.COMMAND);
        assert.equal(noticeFor({ profileUpload, command: {} }), NOTICE.COMMAND);
        assert.equal(noticeFor({ profileUpload, tare: {} }), NOTICE.TARE);
    });

    test('the line about a silent scale shows over a scale that connects, and lets the result of a press show', () => {
        const scaleSilent = true;
        assert.equal(noticeFor({ scaleSilent, connection: 'status', profileUpload: 'The line' }), NOTICE.SCALE_SILENT);
        assert.equal(noticeFor({ scaleSilent, command: { alert: true } }), NOTICE.COMMAND);
        assert.equal(noticeFor({ scaleSilent, command: {} }), NOTICE.COMMAND);
        assert.equal(noticeFor({ scaleSilent, tare: {} }), NOTICE.TARE);
        assert.equal(noticeFor({ scaleSilent, refusal: true }), NOTICE.REFUSAL);
        assert.equal(noticeFor({ scaleSilent, machine: NOTICE.PURGE_NEEDED }), NOTICE.PURGE_NEEDED);
    });

    test('the line about a silent scale wins over a tare that did not zero, and over no other tare alert', () => {
        const tare = (status) => ({ alert: true, status });
        assert.equal(noticeFor({ scaleSilent: true, tare: tare('unconfirmed') }), NOTICE.SCALE_SILENT);
        assert.equal(noticeFor({ scaleSilent: false, tare: tare('unconfirmed') }), NOTICE.TARE);
        assert.equal(noticeFor({ scaleSilent: true, tare: tare('refused') }), NOTICE.TARE);
        assert.equal(noticeFor({ scaleSilent: true, tare: tare('error') }), NOTICE.TARE);
    });

    test('a connection alert wins over both machine notices', () => {
        for (const machine of [NOTICE.FRONT_SWITCH, NOTICE.OUT_OF_WATER]) {
            assert.equal(noticeFor({ connection: 'alert', machine }), NOTICE.CONNECTION);
        }
    });

    test('the front switch wins over out of water, and both win over the rest', () => {
        const rest = { refusal: true, command: { alert: true }, tare: { alert: true }, connection: 'status' };
        assert.equal(noticeFor({ ...rest, machine: NOTICE.FRONT_SWITCH }), NOTICE.FRONT_SWITCH);
        assert.equal(noticeFor({ ...rest, machine: NOTICE.OUT_OF_WATER }), NOTICE.OUT_OF_WATER);
    });

    test('without a machine notice the earlier order holds', () => {
        assert.equal(noticeFor({ refusal: true, command: { alert: true } }), NOTICE.REFUSAL);
        assert.equal(noticeFor({ command: { alert: true }, tare: { alert: true } }), NOTICE.COMMAND);
        assert.equal(noticeFor({ tare: { alert: true }, connection: 'status' }), NOTICE.TARE);
        assert.equal(noticeFor({ connection: 'status', command: { alert: false } }), NOTICE.CONNECTION);
        assert.equal(noticeFor({ command: { alert: false }, tare: { alert: false } }), NOTICE.COMMAND);
        assert.equal(noticeFor({ tare: { alert: false } }), NOTICE.TARE);
        assert.equal(noticeFor({}), null);
        assert.equal(noticeFor(null), null);
    });
});

describe('the machine notices, frame by frame', () => {
    const feed = (raw, status = FEED_STATUS.LIVE) => ({
        status, value: readMachineSnapshot(raw), receivedAt: 1,
    });
    const frame = (state, substate) => ({
        timestamp: '2026-12-08T00:00:00.000Z', state: { state, substate },
    });
    const readingOf = (state) => {
        const snapshot = valueOf(state);
        const named = (value) => (typeof value === 'string' ? value : null);
        return {
            state: snapshot ? named(snapshot.state) : null,
            substate: snapshot ? named(snapshot.substate) : null,
            stale: freshnessOf(state) === READING_FRESHNESS.STALE,
        };
    };
    const showing = (state, connection = null) => noticeFor({
        connection, machine: machineNoticeFor(readingOf(state)),
    });
    const ALERT = 'alert';

    test('the front switch frame shows its notice, and the next frame hides it', () => {
        assert.equal(showing(feed(frame('idle', 'errorFrontSwitchOff'))), NOTICE.FRONT_SWITCH);
        assert.equal(showing(feed(frame('idle', 'idle'))), null);
        assert.equal(showing(feed(frame('schedIdle', 'errorFrontSwitchOff'))), NOTICE.FRONT_SWITCH);
        assert.equal(showing(feed(frame('heating', 'heatWaterTank'))), null);
    });

    test('the out of water frame shows its notice, and the next frame hides it', () => {
        assert.equal(showing(feed(frame('needsWater', 'idle'))), NOTICE.OUT_OF_WATER);
        assert.equal(showing(feed(frame('needsWater', 'refillStopped'))), NOTICE.OUT_OF_WATER);
        assert.equal(showing(feed(frame('idle', 'idle'))), null);
    });

    test('a connection alert hides both', () => {
        assert.equal(showing(feed(frame('idle', 'errorFrontSwitchOff')), ALERT), NOTICE.CONNECTION);
        assert.equal(showing(feed(frame('needsWater', 'idle')), ALERT), NOTICE.CONNECTION);
    });

    test('a stale feed shows neither, though it holds the last frame', () => {
        for (const status of [FEED_STATUS.STALE, FEED_STATUS.UNAVAILABLE]) {
            assert.equal(showing(feed(frame('idle', 'errorFrontSwitchOff'), status)), null, status);
            assert.equal(showing(feed(frame('needsWater', 'idle'), status)), null, status);
        }
    });

    test('a feed with no frame shows neither', () => {
        assert.equal(showing({ status: FEED_STATUS.NEVER, value: null, receivedAt: null }), null);
        assert.equal(showing(feed({ timestamp: '2026-12-08T00:00:00.000Z' })), null);
    });
});

describe('the Piston Purge prompt and the drink lock', () => {
    const purge = (needed, supported = true) => ({ supported, needed });

    test('the prompt shows only on a supported machine with the flag set', () => {
        assert.equal(isPistonPurgeNeeded(purge(true)), true);
        assert.equal(isPistonPurgeNeeded(purge(false)), false);
        assert.equal(isPistonPurgeNeeded(purge(true, false)), false);
        assert.equal(isPistonPurgeNeeded(purge(true, null)), false);
        assert.equal(isPistonPurgeNeeded(null), false);
        assert.equal(isPistonPurgeNeeded(undefined), false);
    });

    test('the prompt steps aside while the purge runs', () => {
        assert.equal(isPistonPurgeNeeded(purge(true), MACHINE_STATE.PISTON_PURGE), false);
        assert.equal(isPistonPurgeNeeded(purge(true), MACHINE_STATE.IDLE), true);
    });

    test('the prompt steps aside while a drink runs, and is back at rest', () => {
        for (const state of [MACHINE_STATE.ESPRESSO, MACHINE_STATE.STEAM, MACHINE_STATE.HOT_WATER, MACHINE_STATE.FLUSH]) {
            assert.equal(isPistonPurgeNeeded(purge(true), state), false, state);
        }
        assert.equal(isPistonPurgeNeeded(purge(true), MACHINE_STATE.IDLE), true);
        assert.equal(isPistonPurgeNeeded(purge(true), MACHINE_STATE.SCHED_IDLE), true);
    });

    test('the prompt words name the purge and where to run it', () => {
        const words = MACHINE_NOTICE_WORDS[NOTICE.PURGE_NEEDED];
        assert.equal(words.headline, 'The pump needs a Piston Purge');
        assert.equal(words.remedy, 'Run the Piston Purge in Settings, under Maintenance.');
        assert.equal(words.chipTone, 'attention');
    });

    test('an alert wins over the prompt, and the prompt wins over a status', () => {
        const machine = NOTICE.PURGE_NEEDED;
        assert.equal(noticeFor({ machine, refusal: true }), NOTICE.REFUSAL);
        assert.equal(noticeFor({ machine, command: { alert: true } }), NOTICE.COMMAND);
        assert.equal(noticeFor({ machine, tare: { alert: true } }), NOTICE.TARE);
        assert.equal(noticeFor({
            machine, connection: 'status', command: { alert: false }, tare: { alert: false },
        }), NOTICE.PURGE_NEEDED);
        assert.equal(noticeFor({ machine }), NOTICE.PURGE_NEEDED);
        assert.equal(noticeFor({ connection: 'alert', machine: NOTICE.PURGE_NEEDED }), NOTICE.CONNECTION);
    });

    test('the drinks lock while a purge runs, and the flag alone does not lock them', () => {
        assert.equal(drinkLock(purge(true), MACHINE_STATE.IDLE), null);
        assert.equal(drinkLock(purge(false), MACHINE_STATE.PISTON_PURGE), 'pistonPurgeRunning');
        assert.equal(drinkLock(purge(true), MACHINE_STATE.PISTON_PURGE), 'pistonPurgeRunning');
        assert.equal(drinkLock(purge(false), MACHINE_STATE.IDLE), null);
    });

    test('a drink key is locked only while a purge runs, and Stop and Sleep never are', () => {
        for (const state of [MACHINE_STATE.ESPRESSO, MACHINE_STATE.HOT_WATER, MACHINE_STATE.STEAM, MACHINE_STATE.FLUSH]) {
            assert.equal(isDrinkRequestLocked(state, purge(true), MACHINE_STATE.IDLE), false, state);
            assert.equal(isDrinkRequestLocked(state, purge(false), MACHINE_STATE.IDLE), false, state);
            assert.equal(isDrinkRequestLocked(state, purge(true), MACHINE_STATE.PISTON_PURGE), true, state);
            assert.equal(isDrinkRequestLocked(state, purge(true, false), MACHINE_STATE.IDLE), false, state);
            assert.equal(isDrinkRequestLocked(state, null, MACHINE_STATE.IDLE), false, state);
        }
        for (const state of [MACHINE_STATE.IDLE, MACHINE_STATE.SLEEPING]) {
            assert.equal(isDrinkRequestLocked(state, purge(true), MACHINE_STATE.IDLE), false, state);
            assert.equal(isDrinkRequestLocked(state, purge(true), MACHINE_STATE.PISTON_PURGE), false, state);
        }
    });

    test('an unsupported Bengle and a DE1 never lock the drinks', () => {
        assert.equal(drinkLock(purge(true, false), MACHINE_STATE.PISTON_PURGE), null);
        assert.equal(drinkLock(null, MACHINE_STATE.IDLE), null);
        assert.equal(drinkLock(null, MACHINE_STATE.ESPRESSO), null);
    });

    test('each lock has its reason in words', () => {
        assert.deepEqual({ ...DRINK_LOCK_WORDS }, {
            pistonPurgeRunning: 'Off while the Piston Purge runs.',
            descale: 'Off until the descale is finished.',
        });
    });
});

describe('the machine error banner', () => {
    const POWER_CYCLE = [
        'Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch.',
        'If it comes back, contact Decent support.',
    ];
    const REPORT = 'Report this error to Decent support.';
    const words = (banner) => banner.lines.map((line) => line.key ?? line.text);

    test('the error state shows the banner with any substate', () => {
        for (const substate of [...ERRORS, SWITCH_OFF, MACHINE_SUBSTATE.IDLE, null, 'somethingNew']) {
            assert.equal(isMachineError(reading(MACHINE_STATE.ERROR, substate)), true, String(substate));
        }
    });

    test('an error substate shows the banner in any other state, apart from the front switch and a refused descale', () => {
        for (const state of MACHINE_STATES) {
            for (const substate of ERRORS.filter((name) => name !== TOO_HOT)) {
                assert.equal(isMachineError(reading(state, substate)), true, `${state} ${substate}`);
            }
            if (state === MACHINE_STATE.ERROR) continue;
            assert.equal(isMachineError(reading(state, TOO_HOT)), false, state);
            assert.equal(isMachineError(reading(state, SWITCH_OFF)), false, state);
            assert.equal(isMachineError(reading(state, MACHINE_SUBSTATE.IDLE)), false, state);
        }
    });

    test('a stale feed and no reading show no banner', () => {
        assert.equal(isMachineError(reading(MACHINE_STATE.ERROR, MACHINE_SUBSTATE.ERROR_PUMP_FAULT, true)), false);
        assert.equal(isMachineError(reading(MACHINE_STATE.IDLE, MACHINE_SUBSTATE.ERROR_NO_AC, true)), false);
        assert.equal(isMachineError(reading(null, MACHINE_SUBSTATE.ERROR_NO_AC)), false);
        assert.equal(isMachineError(null), false);
    });

    test('a power cycle error names the code, then the meaning, the two restart lines and the report line', () => {
        const banner = machineErrorBanner(MACHINE_SUBSTATE.ERROR_PUMP_FAULT);
        assert.deepEqual(banner.headline, {
            key: 'Machine Error: {name} ({code})', params: { name: 'Error_PumpFault', code: 221 },
        });
        assert.equal(banner.code, 221);
        assert.deepEqual(words(banner), ['The pumps do not work. No drink can start.', ...POWER_CYCLE, REPORT]);
    });

    test('a pump that does not work shows the same banner when the machine is idle', () => {
        const idle = reading(MACHINE_STATE.IDLE, MACHINE_SUBSTATE.ERROR_PUMP_FAULT);
        assert.equal(isMachineError(idle), true);
        assert.deepEqual(words(machineErrorBanner(idle.substate, 'bengle')),
            ['The pumps do not work. No drink can start.', ...POWER_CYCLE, REPORT]);
    });

    test('a pump reset that did not complete names support one time', () => {
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_PUMP_ZERO, 'bengle')), [
            'The pump reset after a job did not complete.',
            'Put the machine to sleep and wake it. It then tries again. If this error comes back, contact Decent support.',
        ]);
    });

    test('an error with a first action and no restart shows the action and no restart line', () => {
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_BOOT_FILL)), [
            'The start-up water test found no pressure. There may be no water, or a leak.',
            'Check that the water tank is full, and look for leaks.',
            REPORT,
        ]);
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_DIP)), [
            'A switch setting inside the machine allows only a firmware update.',
            'Update the firmware, or ask Decent support to change the switch setting.',
            REPORT,
        ]);
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_NO_AC)), [
            'The heater has no power. The mains power is off or the power board does not answer.',
            'Check the mains power. The error clears by itself when the power is back.',
            REPORT,
        ]);
    });

    test('an error with no sender shows its meaning and the report line only', () => {
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_HI_CURRENT)),
            ['The current is too high.', REPORT]);
    });

    test('an unknown substate shows its name as it came, and no restart line', () => {
        const banner = machineErrorBanner('errorSomethingNew');
        assert.deepEqual(banner.headline, { key: 'Machine Error', params: undefined });
        assert.equal(banner.code, null);
        assert.deepEqual(banner.lines, [
            { id: 'substate', text: 'errorSomethingNew' },
            { id: 'meaning', key: 'The machine did not report a known cause.' },
            { id: 'report', key: REPORT },
        ]);
    });

    test('the idle substate and no substate in the error state show no name', () => {
        for (const substate of [MACHINE_SUBSTATE.IDLE, null, undefined, '']) {
            const banner = machineErrorBanner(substate);
            assert.deepEqual(banner.headline, { key: 'Machine Error', params: undefined });
            assert.deepEqual(words(banner), ['The machine did not report a known cause.', REPORT], String(substate));
        }
    });

    test('the front switch substate in the error state takes the front switch words', () => {
        const fs = MACHINE_NOTICE_WORDS[NOTICE.FRONT_SWITCH];
        const banner = machineErrorBanner(SWITCH_OFF);
        assert.deepEqual(banner.headline, { key: fs.headline, params: undefined });
        assert.deepEqual(words(banner), [fs.remedy, REPORT]);
    });

    test('the chip says Machine error with the error tone', () => {
        const words = MACHINE_NOTICE_WORDS[NOTICE.MACHINE_ERROR];
        assert.equal(words.status, 'Machine error');
        assert.equal(words.chipTone, 'error');
        assert.equal(words.bannerTone, null);
    });

    test('the banner wins over every other notice, and a connection alert wins over it', () => {
        const rest = { refusal: true, command: { alert: true }, tare: { alert: true }, connection: 'status' };
        assert.equal(noticeFor({ ...rest, machine: NOTICE.MACHINE_ERROR }), NOTICE.MACHINE_ERROR);
        assert.equal(noticeFor({ connection: 'alert', machine: NOTICE.MACHINE_ERROR }), NOTICE.CONNECTION);
    });

    test('the banner follows the substate it gets', () => {
        assert.equal(isMachineError(reading(MACHINE_STATE.ERROR, MACHINE_SUBSTATE.ERROR_PUMP_FAULT)), true);
        assert.equal(machineErrorBanner(MACHINE_SUBSTATE.ERROR_PUMP_FAULT).code, 221);
        assert.equal(machineErrorBanner(MACHINE_SUBSTATE.ERROR_PUMP_SILENT).code, 222);
        assert.equal(isMachineError(reading(MACHINE_STATE.IDLE)), false);
    });
});

describe('the machine error banner on each machine', () => {
    const REPORT = 'Report this error to Decent support.';
    const words = (banner) => banner.lines.map((line) => line.key ?? line.text);
    const SUBSTATES = [...ERRORS, SWITCH_OFF, MACHINE_SUBSTATE.IDLE, null, 'errorSomethingNew'];
    const DE1_ONLY = new Set([MACHINE_SUBSTATE.ERROR_NO_AC, MACHINE_SUBSTATE.ERROR_DIP]);

    test('on a DE1, no mains power is the front button, with no report and no restart line', () => {
        const banner = machineErrorBanner(MACHINE_SUBSTATE.ERROR_NO_AC, 'de1');
        assert.deepEqual(banner.headline, {
            key: 'Machine Error: {name} ({code})', params: { name: 'Error_NoAC', code: 217 },
        });
        assert.equal(banner.code, 217);
        assert.deepEqual(banner.lines, [
            { id: 'meaning', key: 'The front button is off.' },
            { id: 'action', key: 'Turn the front button on.' },
        ]);
    });

    test('on a DE1, the switch setting error holds the machine in the error state', () => {
        const banner = machineErrorBanner(MACHINE_SUBSTATE.ERROR_DIP, 'de1');
        assert.deepEqual(banner.headline, {
            key: 'Machine Error: {name} ({code})', params: { name: 'Error_DIP', code: 207 },
        });
        assert.deepEqual(words(banner), [
            'A switch setting inside the machine holds it in the error state.',
            'Update the firmware, or ask Decent support to change the switch setting.',
            REPORT,
        ]);
    });

    test('on a Bengle, the two errors keep the Bengle words', () => {
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_NO_AC, 'bengle')), [
            'The heater has no power. The mains power is off or the power board does not answer.',
            'Check the mains power. The error clears by itself when the power is back.',
            REPORT,
        ]);
        assert.deepEqual(words(machineErrorBanner(MACHINE_SUBSTATE.ERROR_DIP, 'bengle')), [
            'A switch setting inside the machine allows only a firmware update.',
            'Update the firmware, or ask Decent support to change the switch setting.',
            REPORT,
        ]);
    });

    test('with no known machine, the two errors keep the Bengle words', () => {
        for (const machineClass of [null, undefined, 'somethingNew']) {
            for (const substate of DE1_ONLY) {
                assert.deepEqual(machineErrorBanner(substate, machineClass),
                    machineErrorBanner(substate, 'bengle'), `${machineClass} ${substate}`);
            }
        }
    });

    test('a Bengle and a machine not known yet show the same banner for every substate', () => {
        for (const substate of SUBSTATES) {
            assert.deepEqual(machineErrorBanner(substate, 'bengle'), machineErrorBanner(substate),
                String(substate));
            assert.deepEqual(machineErrorBanner(substate, null), machineErrorBanner(substate),
                String(substate));
        }
    });

    test('on a DE1, every other substate shows the Bengle banner with the restart line of a DE1', () => {
        const RESTART = 'Turn the machine off and on again to clear it.';
        let restarts = 0;
        for (const substate of SUBSTATES) {
            if (DE1_ONLY.has(substate) || substate === 'errorLoCurrent') continue;
            const bengle = machineErrorBanner(substate, 'bengle');
            const lines = bengle.lines.map((line) => (line.id === 'power-cycle' ? { ...line, key: RESTART } : line));
            restarts += lines.filter((line) => line.key === RESTART).length;
            assert.deepEqual(machineErrorBanner(substate, 'de1'), { ...bengle, lines }, String(substate));
        }
        assert.equal(restarts, 10);
    });
});

describe('the group cleaning', () => {
    const at = (state, stale = false) => ({ state, substate: 'idle', stale });
    const dirty = { stage: 0, rinseNecessary: true };

    test('a run has its message, and cleaner in the group has one at rest', () => {
        assert.equal(groupCleaningNotice(true, at('cleaning'), null), NOTICE.CLEANING_RUNNING);
        assert.equal(groupCleaningNotice(true, at('idle'), dirty), NOTICE.RINSE_NEEDED);
        assert.equal(groupCleaningNotice(true, at('espresso'), dirty), null);
        assert.equal(groupCleaningNotice(true, at('idle'), { stage: 0, rinseNecessary: false }), null);
        assert.equal(groupCleaningNotice(true, at('idle'), null), null);
    });

    test('a machine without the capability has no message', () => {
        assert.equal(groupCleaningNotice(false, at('cleaning'), dirty), null);
        assert.equal(groupCleaningNotice(false, at('idle'), dirty), null);
    });
});
