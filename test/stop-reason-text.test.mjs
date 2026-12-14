import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { STOP_REASON, shotStopReason, shotStopText } from '../src/lib/stop-reason.js';

const PROFILE = { title: 'Gentle', target_weight: 36, steps: [{ seconds: 10 }, { seconds: 30 }] };
const shotOf = (stopReason, workflow = { profile: PROFILE }) => ({ id: 's1', stopReason, workflow });

function derivationOf({ seconds = 26, weight = 35.5, volume = 40, scale = true, source = 'observed' } = {}) {
    return {
        ok: true,
        availability: { scale },
        scalars: { durationSeconds: seconds, yield: weight, yieldSource: source },
        phases: { total: { volume } },
    };
}

const WORDS = Object.freeze({
    [STOP_REASON.TARGET_WEIGHT]: 'Stopped at target weight',
    [STOP_REASON.TARGET_VOLUME]: 'Stopped at target volume',
    [STOP_REASON.PROFILE_ENDED]: 'Profile ended',
    appStop: 'Stopped by hand',
    apiStop: 'Stopped by hand',
    error: 'Stopped by a machine error',
});

describe('the words for each reason come from shotStopReason', () => {
    test('a stop at the target weight', () => {
        const shot = shotOf('targetWeight');
        assert.equal(shotStopReason('targetWeight'), STOP_REASON.TARGET_WEIGHT);
        assert.equal(shotStopText(shot, derivationOf(), 'de1'), 'Stopped at target weight');
    });

    test('a stop at the target volume', () => {
        assert.equal(shotStopText(shotOf('targetVolume'), derivationOf(), 'de1'), 'Stopped at target volume');
    });

    test('a stop from the app or from another client is a stop by hand', () => {
        assert.equal(shotStopText(shotOf('appStop'), derivationOf(), 'bengle'), 'Stopped by hand');
        assert.equal(shotStopText(shotOf('apiStop'), derivationOf(), 'de1'), 'Stopped by hand');
    });

    test('a stop by a machine error', () => {
        assert.equal(shotStopText(shotOf('error'), derivationOf(), 'de1'), 'Stopped by a machine error');
    });

    test('the machine ended a DE1 shot: the profile ended', () => {
        assert.equal(shotStopText(shotOf('machineEnded'), derivationOf(), 'de1'), 'Profile ended');
    });

    test('the machine ended a short Bengle shot at its yield: a stop at the target weight', () => {
        const derivation = derivationOf({ seconds: 26, weight: 35.5 });
        assert.equal(shotStopText(shotOf('machineEnded'), derivation, 'bengle'), 'Stopped at target weight');
    });

    test('the machine ended a short Bengle shot below its yield: the profile ended', () => {
        const derivation = derivationOf({ seconds: 26, weight: 20 });
        assert.equal(shotStopText(shotOf('machineEnded'), derivation, 'bengle'), 'Profile ended');
    });

    test('a Bengle shot that ran the length of its profile: the profile ended', () => {
        const derivation = derivationOf({ seconds: 39, weight: 36 });
        assert.equal(shotStopText(shotOf('machineEnded'), derivation, 'bengle'), 'Profile ended');
    });

    test('the target weight in the shot context wins over the profile one', () => {
        const workflow = { profile: PROFILE, context: { targetYield: 50 } };
        const derivation = derivationOf({ seconds: 26, weight: 35.5 });
        assert.equal(shotStopText(shotOf('machineEnded', workflow), derivation, 'bengle'), 'Profile ended');
    });

    test('every case gives the words of the reason that shotStopReason gives', () => {
        const cases = [];
        for (const reason of ['targetWeight', 'targetVolume', 'appStop', 'apiStop', 'error', 'machineEnded']) {
            for (const machine of ['de1', 'bengle']) {
                for (const weight of [20, 35.5]) {
                    for (const seconds of [26, 39]) cases.push({ reason, machine, weight, seconds });
                }
            }
        }
        for (const { reason, machine, weight, seconds } of cases) {
            const expected = shotStopReason(reason, {
                machineHasAutonomousSAW: machine === 'bengle',
                scaleConnected: true,
                weight,
                targetWeight: 36,
                volume: 40,
                targetVolume: 0,
                seconds,
                profileSeconds: 40,
            });
            assert.equal(
                shotStopText(shotOf(reason), derivationOf({ seconds, weight }), machine),
                WORDS[expected],
                `${reason} on ${machine}, ${weight} g in ${seconds} s`,
            );
        }
    });
});

describe('a shot with no reason shows nothing', () => {
    test('no reason on record, or an empty one', () => {
        for (const reason of [null, undefined, '']) {
            assert.equal(shotStopText(shotOf(reason), derivationOf(), 'de1'), null);
        }
        assert.equal(shotStopText({ id: 's1' }, derivationOf(), 'de1'), null);
    });

    test('no shot at all', () => {
        assert.equal(shotStopText(null, null, 'de1'), null);
        assert.equal(shotStopText(undefined, undefined, null), null);
    });

    test('a reason this build does not know', () => {
        for (const reason of ['profileSkip', 'stoppingBackstop', 'aNewReason']) {
            assert.equal(shotStopText(shotOf(reason), derivationOf(), 'de1'), null, reason);
        }
    });

    test('the machine ended the shot but the machine class is not known yet', () => {
        assert.equal(shotStopText(shotOf('machineEnded'), derivationOf(), null), null);
    });

    test('a Bengle shot with a weight target but no weight reading yet', () => {
        assert.equal(shotStopText(shotOf('machineEnded'), null, 'bengle'), null);
    });

    test('a typed drink weight is not a scale reading', () => {
        const derivation = derivationOf({ seconds: 26, weight: 35.5, source: 'annotation' });
        assert.equal(shotStopText(shotOf('machineEnded'), derivation, 'bengle'), null);
    });
});
