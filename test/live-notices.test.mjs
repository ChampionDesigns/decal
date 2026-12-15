import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    NOTICE, NOTICE_ORDER, MACHINE_NOTICE_WORDS,
    isFrontSwitchOff, isOutOfWater, isPistonPurgeNeeded, drinkLock, DRINK_LOCK_WORDS, noticeFor,
    isDrinkRequestLocked,
} from '../src/screens/live-notices.js';
import {
    MACHINE_STATE, MACHINE_STATES, MACHINE_SUBSTATE, MACHINE_SUBSTATES,
} from '../src/data/machine-state.js';
import { readMachineSnapshot } from '../src/data/rea-address.js';
import { FEED_STATUS, valueOf } from '../src/stores/feed-store.js';
import { READING_FRESHNESS, freshnessOf } from '../src/lib/feed-freshness.js';

const SWITCH_OFF = MACHINE_SUBSTATE.ERROR_FRONT_SWITCH_OFF;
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
            NOTICE.CONNECTION, NOTICE.FRONT_SWITCH, NOTICE.OUT_OF_WATER, NOTICE.PURGE_NEEDED, NOTICE.REFUSAL,
            NOTICE.COMMAND, NOTICE.TARE, NOTICE.CONNECTION, NOTICE.COMMAND, NOTICE.TARE,
        ]);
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

    test('the prompt words name the purge and where to run it', () => {
        const words = MACHINE_NOTICE_WORDS[NOTICE.PURGE_NEEDED];
        assert.equal(words.headline, 'The pump needs a Piston Purge before the next drink');
        assert.match(words.remedy, /Settings/);
        assert.match(words.remedy, /Maintenance/);
        assert.equal(words.chipTone, 'attention');
    });

    test('the prompt sits after the water notice and before a refusal', () => {
        assert.equal(noticeFor({ machine: NOTICE.PURGE_NEEDED, refusal: true }), NOTICE.PURGE_NEEDED);
        assert.equal(noticeFor({ connection: 'alert', machine: NOTICE.PURGE_NEEDED }), NOTICE.CONNECTION);
    });

    test('the drinks lock while the flag is set and while a purge runs', () => {
        assert.equal(drinkLock(purge(true), MACHINE_STATE.IDLE), 'pistonPurgeNeeded');
        assert.equal(drinkLock(purge(false), MACHINE_STATE.PISTON_PURGE), 'pistonPurgeRunning');
        assert.equal(drinkLock(purge(true), MACHINE_STATE.PISTON_PURGE), 'pistonPurgeRunning');
        assert.equal(drinkLock(purge(false), MACHINE_STATE.IDLE), null);
    });

    test('a drink key is locked with the drink buttons, and Stop and Sleep are not', () => {
        for (const state of [MACHINE_STATE.ESPRESSO, MACHINE_STATE.HOT_WATER, MACHINE_STATE.STEAM, MACHINE_STATE.FLUSH]) {
            assert.equal(isDrinkRequestLocked(state, purge(true), MACHINE_STATE.IDLE), true, state);
            assert.equal(isDrinkRequestLocked(state, purge(false), MACHINE_STATE.IDLE), false, state);
            assert.equal(isDrinkRequestLocked(state, purge(true, false), MACHINE_STATE.IDLE), false, state);
            assert.equal(isDrinkRequestLocked(state, null, MACHINE_STATE.IDLE), false, state);
        }
        assert.equal(isDrinkRequestLocked(MACHINE_STATE.ESPRESSO, purge(false), MACHINE_STATE.PISTON_PURGE), true);
        assert.equal(isDrinkRequestLocked(MACHINE_STATE.IDLE, purge(true), MACHINE_STATE.IDLE), false);
        assert.equal(isDrinkRequestLocked(MACHINE_STATE.SLEEPING, purge(true), MACHINE_STATE.IDLE), false);
    });

    test('an unsupported Bengle and a DE1 never lock the drinks', () => {
        assert.equal(drinkLock(purge(true, false), MACHINE_STATE.IDLE), null);
        assert.equal(drinkLock(null, MACHINE_STATE.IDLE), null);
        assert.equal(drinkLock(null, MACHINE_STATE.ESPRESSO), null);
    });

    test('each lock has its reason in words', () => {
        assert.match(DRINK_LOCK_WORDS.pistonPurgeNeeded, /Piston Purge/);
        assert.match(DRINK_LOCK_WORDS.pistonPurgeRunning, /Piston Purge/);
    });
});
