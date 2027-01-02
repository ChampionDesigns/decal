import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { STOP_REASON, STOP_HIT_SHARE, STOP_TIME_SHARE, shotStopReason } from '../src/lib/stop-reason.js';

const FULL = { seconds: 38, profileSeconds: 40 };
const SHORT = { seconds: 26, profileSeconds: 40 };

describe('a shot that ran the length of its profile was ended by the profile', () => {
    test('a yield close to the target does not make a full-length shot a weight stop', () => {
        const facts = { ...FULL, scaleConnected: true, weight: 35.2, targetWeight: 36 };
        assert.equal(shotStopReason(null, facts), STOP_REASON.PROFILE_ENDED);
    });

    test('the time share is 95 percent of the profile seconds', () => {
        assert.equal(STOP_TIME_SHARE, 0.95);
        const base = { profileSeconds: 40, scaleConnected: true, weight: 36, targetWeight: 36 };
        assert.equal(shotStopReason(null, { ...base, seconds: 38 }), STOP_REASON.PROFILE_ENDED);
        assert.equal(shotStopReason(null, { ...base, seconds: 37.9 }), STOP_REASON.TARGET_WEIGHT);
    });

    test('a profile with no seconds never claims the time', () => {
        const facts = { seconds: 90, profileSeconds: 0, scaleConnected: true, weight: 36, targetWeight: 36 };
        assert.equal(shotStopReason(null, facts), STOP_REASON.TARGET_WEIGHT);
    });
});

describe('a shot with no reason on record is read from its numbers', () => {
    test('a short shot that reached its yield on a scale is a weight stop', () => {
        assert.equal(STOP_HIT_SHARE, 0.93);
        const facts = { ...SHORT, scaleConnected: true, weight: 33.5, targetWeight: 36 };
        assert.equal(shotStopReason(null, facts), STOP_REASON.TARGET_WEIGHT);
        assert.equal(shotStopReason(undefined, { ...facts, weight: 33.4 }), STOP_REASON.UNKNOWN);
    });

    test('with no scale, the weight never decides', () => {
        const facts = { ...SHORT, scaleConnected: false, weight: 36, targetWeight: 36 };
        assert.equal(shotStopReason(null, facts), STOP_REASON.UNKNOWN);
    });

    test('the volume decides when no weight target could explain the stop', () => {
        const noScale = { ...SHORT, scaleConnected: false, volume: 40, targetVolume: 42 };
        assert.equal(shotStopReason(null, noScale), STOP_REASON.TARGET_VOLUME);
        const scaleNoWeightTarget = { ...noScale, scaleConnected: true, targetWeight: 0, weight: 20 };
        assert.equal(shotStopReason(null, scaleNoWeightTarget), STOP_REASON.TARGET_VOLUME);
    });

    test('a volume match is not the reason when a weight target on a scale could explain it', () => {
        const facts = { ...SHORT, scaleConnected: true, weight: 20, targetWeight: 36, volume: 42, targetVolume: 42 };
        assert.equal(shotStopReason(null, facts), STOP_REASON.UNKNOWN);
    });

    test('an empty reason is the same as none, and no facts at all is unknown', () => {
        assert.equal(shotStopReason('', {}), STOP_REASON.UNKNOWN);
        assert.equal(shotStopReason(null), STOP_REASON.UNKNOWN);
    });

    test('numbers that are not numbers decide nothing', () => {
        const facts = { seconds: '38', profileSeconds: 40, scaleConnected: true, weight: Number.NaN, targetWeight: 36 };
        assert.equal(shotStopReason(null, facts), STOP_REASON.UNKNOWN);
    });
});

describe('the machine ended the pour: the same end gives the same reason on each machine', () => {
    test('a full-length shot is the profile on both machines, even with the yield reached', () => {
        const facts = { ...FULL, scaleConnected: true, weight: 36, targetWeight: 36 };
        assert.equal(shotStopReason('machineEnded', { ...facts, machineHasAutonomousSAW: true }), STOP_REASON.PROFILE_ENDED);
        assert.equal(shotStopReason('machineEnded', { ...facts, machineHasAutonomousSAW: false }), STOP_REASON.PROFILE_ENDED);
    });

    test('a short shot that reached its yield is a weight stop where the machine stops at weight', () => {
        const facts = { ...SHORT, scaleConnected: true, weight: 35, targetWeight: 36, machineHasAutonomousSAW: true };
        assert.equal(shotStopReason('machineEnded', facts), STOP_REASON.TARGET_WEIGHT);
    });

    test('the coffee that still runs counts: the weight one second later must reach the whole target', () => {
        const facts = { ...SHORT, scaleConnected: true, targetWeight: 36, machineHasAutonomousSAW: true, weight: 33.25 };
        assert.equal(shotStopReason('machineEnded', { ...facts, weightFlow: 2.75 }), STOP_REASON.TARGET_WEIGHT);
        assert.equal(shotStopReason('machineEnded', { ...facts, weightFlow: 2.7 }), STOP_REASON.UNKNOWN);
        assert.equal(shotStopReason('machineEnded', facts), STOP_REASON.UNKNOWN);
    });

    test('the same weight stop from the app reads the same as the one from the machine', () => {
        const machine = shotStopReason('machineEnded', {
            ...SHORT, scaleConnected: true, weight: 35, targetWeight: 36, machineHasAutonomousSAW: true,
        });
        const app = shotStopReason('targetWeight', { ...SHORT, scaleConnected: true, weight: 35, targetWeight: 36 });
        assert.equal(machine, app);
    });

    test('a short shot below its yield has an unknown reason only where the machine stops at weight', () => {
        const facts = { ...SHORT, scaleConnected: true, weight: 20, targetWeight: 36 };
        assert.equal(shotStopReason('machineEnded', { ...facts, machineHasAutonomousSAW: true }), STOP_REASON.UNKNOWN);
        assert.equal(shotStopReason('machineEnded', { ...facts, machineHasAutonomousSAW: false }), STOP_REASON.PROFILE_ENDED);
    });

    test('where the machine stops at weight, a missing weight leaves the reason unknown', () => {
        const facts = { ...SHORT, scaleConnected: true, weight: null, targetWeight: 36, machineHasAutonomousSAW: true };
        assert.equal(shotStopReason('machineEnded', facts), STOP_REASON.UNKNOWN);
    });

    test('with no weight target, a short shot was ended by the profile also where the machine stops at weight', () => {
        const facts = { ...SHORT, scaleConnected: true, weight: 20, targetWeight: 0, machineHasAutonomousSAW: true };
        assert.equal(shotStopReason('machineEnded', facts), STOP_REASON.PROFILE_ENDED);
    });

    test('a machine that does not stop at weight never reports a weight stop for its own end', () => {
        const facts = { ...SHORT, scaleConnected: true, weight: 36, targetWeight: 36, machineHasAutonomousSAW: false };
        assert.equal(shotStopReason('machineEnded', facts), STOP_REASON.PROFILE_ENDED);
    });
});

describe('every other recorded reason passes through', () => {
    test('the reasons on record keep their word, and a new word is kept, not guessed at', () => {
        for (const reason of ['targetWeight', 'targetVolume', 'apiStop', 'appStop', 'error', 'aNewReason']) {
            assert.equal(shotStopReason(reason, FULL), reason);
        }
    });
});
