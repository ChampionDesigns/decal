import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { deriveFromRecord } from '../src/lib/shot-derivation.js';
import { STOP_REASON, shotStopReason, shotStopText } from '../src/lib/stop-reason.js';

const PROFILE = { title: 'Gentle', target_weight: 36, steps: [{ seconds: 10 }, { seconds: 30 }] };
const shotOf = (stopReason, workflow = { profile: PROFILE }) => ({ id: 's1', stopReason, workflow });
const MACHINE = Object.freeze({
    de1: Object.freeze({ provenanceStatus: 'captured', model: 'DE1Pro' }),
    bengle: Object.freeze({ provenanceStatus: 'captured', model: 'Bengle' }),
});
const madeOn = (machineClass, stopReason, workflow = { profile: PROFILE }) =>
    shotOf(stopReason, { ...workflow, machine: MACHINE[machineClass] });

function derivationOf({ seconds = 26, weight = 35.5, volume = 40, scale = true, source = 'observed' } = {}) {
    return {
        ok: true,
        availability: { scale },
        scalars: { durationSeconds: seconds, yield: weight, yieldSource: source },
        settledScale: source === 'observed' ? { weight, weightFlow: null } : null,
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
        assert.equal(shotStopText(madeOn('de1', 'machineEnded'), derivationOf(), 'de1'), 'Profile ended');
    });

    test('the machine ended a short Bengle shot at its yield: a stop at the target weight', () => {
        const derivation = derivationOf({ seconds: 26, weight: 35.5 });
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded'), derivation, 'bengle'), 'Stopped at target weight');
    });

    test('the machine ended a short Bengle shot below its yield: no line', () => {
        const derivation = derivationOf({ seconds: 26, weight: 20 });
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded'), derivation, 'bengle'), null);
    });

    test('a Bengle shot that ran the length of its profile: the profile ended', () => {
        const derivation = derivationOf({ seconds: 39, weight: 36 });
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded'), derivation, 'bengle'), 'Profile ended');
    });

    test('the target weight in the shot context wins over the profile one', () => {
        const workflow = { profile: PROFILE, context: { targetYield: 50 } };
        const derivation = derivationOf({ seconds: 26, weight: 35.5 });
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded', workflow), derivation, 'bengle'), null);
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
                shotStopText(madeOn(machine, reason), derivationOf({ seconds, weight }), machine),
                WORDS[expected] ?? null,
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
        assert.equal(shotStopText(madeOn('de1', 'machineEnded'), derivationOf(), null), null);
    });

    test('a Bengle shot with a weight target but no weight reading yet', () => {
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded'), null, 'bengle'), null);
    });

    test('a typed drink weight is not a scale reading', () => {
        const derivation = derivationOf({ seconds: 26, weight: 35.5, source: 'annotation' });
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded'), derivation, 'bengle'), null);
    });
});

describe('a saved Bengle record that the machine ended before the end of the profile time', () => {
    function record({ weights, flow = 4.32, seconds = 16, workflow, annotations = {} }) {
        return {
            ...madeOn('bengle', 'machineEnded', workflow),
            annotations: { actualDoseWeight: 18, ...annotations },
            measurements: weights.map((weight, index) => ({
                machine: {
                    timestamp: new Date(Date.UTC(2026, 8, 9, 8, 0, (index * seconds) / (weights.length - 1))).toISOString(),
                    state: { state: 'espresso', substate: 'pouring' },
                    flow: 4, pressure: 6, profileFrame: 1,
                },
                scale: { weight, weightFlow: weight === null ? null : flow },
                volume: 0,
            })),
        };
    }
    const textOf = (shot) => shotStopText(shot, deriveFromRecord(shot), 'bengle');
    const AT_WEIGHT = [0, 8, 16, 24, 33.375];

    test('a normal shot with its end weight on record stopped at the target weight', () => {
        assert.equal(textOf(record({ weights: AT_WEIGHT, annotations: { actualYield: 35.2 } })), 'Stopped at target weight');
    });

    test('a changed end weight does not change the reason', () => {
        for (const actualYield of [12, 60]) {
            const shot = record({ weights: AT_WEIGHT, annotations: { actualYield } });
            assert.equal(textOf(shot), 'Stopped at target weight', `${actualYield} g`);
        }
        const short = record({ weights: [0, 5, 10, 15, 20], flow: 2, annotations: { actualYield: 36 } });
        assert.equal(textOf(short), null);
    });

    test('a shot that ends in its first step, far below its weight, shows nothing', () => {
        const profile = { title: 'Three steps', target_weight: 50, steps: [{ seconds: 20 }, { seconds: 40 }, { seconds: 30 }] };
        const shot = record({
            weights: [0, 2, 7, 14, 21.44], flow: 9.6, seconds: 3.3, workflow: { profile }, annotations: { actualYield: 29.6 },
        });
        assert.equal(textOf(shot), null);
    });

    test('a shot with no weight above zero shows nothing', () => {
        assert.equal(textOf(record({ weights: [0, 0, 0, 0, 0], flow: 0 })), null);
        assert.equal(textOf(record({ weights: [0, 0, null, null, null], flow: 0 })), null);
        assert.equal(textOf(record({ weights: [null, null, null, null, null] })), null);
    });
});

describe('a machine end shows a line only when the record names the machine that made it', () => {
    const atWeight = () => derivationOf({ seconds: 26, weight: 35.5 });
    const shotWith = (machine, extra = {}) => ({ ...shotOf('machineEnded', { profile: PROFILE, machine }), ...extra });

    test('a DE1 shot read while a Bengle is connected shows nothing', () => {
        assert.equal(shotStopText(madeOn('de1', 'machineEnded'), atWeight(), 'bengle'), null);
    });

    test('a Bengle shot read while a DE1 is connected shows nothing', () => {
        const shot = shotWith({ provenanceStatus: 'captured', de1Emulation: true }, { de1Emulation: true });
        assert.equal(shotStopText(shot, atWeight(), 'de1'), null);
        assert.equal(shotStopText(madeOn('bengle', 'machineEnded'), atWeight(), 'de1'), null);
    });

    test('each Bengle mark on the record names a Bengle', () => {
        const marks = [
            shotWith({ provenanceStatus: 'captured', model: 'Bengle' }),
            shotWith({ provenanceStatus: 'captured', de1Emulation: true }),
            shotWith({ provenanceStatus: 'captured' }, { de1Emulation: true }),
            shotWith({ provenanceStatus: 'captured', nativeShaping: { source: 'profile' } }),
        ];
        for (const shot of marks) {
            assert.equal(shotStopText(shot, atWeight(), 'bengle'), 'Stopped at target weight', JSON.stringify(shot));
        }
    });

    test('a report under the new shot key names a Bengle', () => {
        const shot = shotWith({ provenanceStatus: 'captured', stepShaper: { source: 'profile' } });
        assert.equal(shotStopText(shot, atWeight(), 'bengle'), 'Stopped at target weight');
    });

    test('each DE1 model name names a DE1', () => {
        for (const model of ['DE1', 'DE1Plus', 'DE1Pro', 'DE1XL', 'DE1Cafe', 'DE1XXL', 'DE1XXXL']) {
            const shot = shotWith({ provenanceStatus: 'captured', model });
            assert.equal(shotStopText(shot, atWeight(), 'de1'), 'Profile ended', model);
        }
    });

    test('a record with no machine evidence shows nothing', () => {
        const records = [
            shotOf('machineEnded'),
            shotWith({ provenanceStatus: 'unavailable' }),
            shotWith({ provenanceStatus: 'captured', model: 'Unknown' }),
            shotWith(null),
        ];
        for (const shot of records) {
            for (const machine of ['de1', 'bengle']) {
                assert.equal(shotStopText(shot, atWeight(), machine), null, `${JSON.stringify(shot)} on ${machine}`);
            }
        }
    });

    test('a record whose own marks disagree shows nothing', () => {
        const shot = shotWith({ provenanceStatus: 'captured', model: 'DE1Pro', de1Emulation: true });
        for (const machine of ['de1', 'bengle']) assert.equal(shotStopText(shot, atWeight(), machine), null, machine);
    });

    test('a reason that does not need the machine still shows on any record', () => {
        assert.equal(shotStopText(shotOf('appStop'), derivationOf(), 'bengle'), 'Stopped by hand');
        assert.equal(shotStopText(madeOn('de1', 'targetWeight'), derivationOf(), 'bengle'), 'Stopped at target weight');
    });
});
