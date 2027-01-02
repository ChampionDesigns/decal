import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    PURGE_SEQUENCE, PURGE_STEPS, REFUSAL, OUTCOME,
    nextStep, stepFraction, isPurgeNeeded, refusalReason, purgeOutcome,
    resultLabel, causeLabel, REFUSAL_WORDS,
} from '../src/lib/piston-purge.js';
import { MACHINE_STATE, MACHINE_SUBSTATE as S, isMachineSubstate } from '../src/data/machine-state.js';

const ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 9, 10, 11, 6, 7, 8, 12, 13];
const BY_CODE = {
    1: S.PISTON_PURGE_CHECK, 2: S.PISTON_PURGE_OPEN, 3: S.PISTON_PURGE_FILL, 4: S.PISTON_PURGE_FAST,
    5: S.PISTON_PURGE_BOTTOM, 6: S.PISTON_PURGE_RETRACT_M1, 7: S.PISTON_PURGE_WALK_M1,
    8: S.PISTON_PURGE_SEAT_M1, 9: S.PISTON_PURGE_RETRACT_M2, 10: S.PISTON_PURGE_WALK_M2,
    11: S.PISTON_PURGE_SEAT_M2, 12: S.PISTON_PURGE_RETRACT_SLOW, 13: S.PISTON_PURGE_FLUSH,
    14: S.PISTON_PURGE_DONE,
};

describe('the step list', () => {
    test('it is the 19 steps of the full purge, in the firmware order', () => {
        assert.equal(PURGE_STEPS, 19);
        assert.deepEqual([...PURGE_SEQUENCE], ORDER.map((code) => BY_CODE[code]));
        for (const name of PURGE_SEQUENCE) assert.ok(isMachineSubstate(name), name);
    });

    test('progress follows the position in the list, not the substate number', () => {
        let step = -1;
        const seen = [];
        for (const code of ORDER) {
            step = nextStep(step, BY_CODE[code]);
            seen.push(step);
        }
        assert.deepEqual(seen, ORDER.map((_, i) => i));
        assert.equal(nextStep(step, BY_CODE[14]), PURGE_STEPS);
    });

    test('a repeated frame of the same substate holds the step', () => {
        const step = nextStep(nextStep(-1, BY_CODE[1]), BY_CODE[1]);
        assert.equal(step, 0);
    });

    test('the second walk of M2 does not go back to the first', () => {
        let step = -1;
        for (const code of ORDER.slice(0, 12)) step = nextStep(step, BY_CODE[code]);
        assert.equal(step, 11);
        assert.equal(nextStep(step, BY_CODE[10]), 12);
    });

    test('a substate that is not a purge step holds the step', () => {
        assert.equal(nextStep(4, S.IDLE), 4);
        assert.equal(nextStep(4, null), 4);
    });

    test('the fraction runs from 0 to 1', () => {
        assert.equal(stepFraction(-1), 0);
        assert.equal(stepFraction(0), 1 / 19);
        assert.equal(stepFraction(18), 1);
        assert.equal(stepFraction(PURGE_STEPS), 1);
    });
});

describe('the purge-needed check', () => {
    test('the flag in the status says a purge is needed', () => {
        assert.equal(isPurgeNeeded({ purgeRequired: true }), true);
        assert.equal(isPurgeNeeded({ purgeRequired: false }), false);
    });

    test('the Idle substate pumpPurgeNeeded says it too', () => {
        assert.equal(isPurgeNeeded(null, S.PUMP_PURGE_NEEDED), true);
        assert.equal(isPurgeNeeded(null, S.IDLE), false);
        assert.equal(isPurgeNeeded(null), false);
    });
});

describe('the refusal reason', () => {
    const idle = { state: MACHINE_STATE.IDLE, substate: S.IDLE };
    test('the front switch', () => {
        assert.equal(refusalReason({ state: MACHINE_STATE.IDLE, substate: S.ERROR_FRONT_SWITCH_OFF }, idle),
            REFUSAL.FRONT_SWITCH);
    });
    test('a pump maintenance hold', () => {
        assert.equal(refusalReason({ state: MACHINE_STATE.BUSY, substate: S.PUMP_ZEROING }, idle),
            REFUSAL.MAINTENANCE);
    });
    test('a pump with no measured range', () => {
        assert.equal(refusalReason(idle, { state: MACHINE_STATE.IDLE, substate: S.ERROR_PUMP_NEEDS_CALIBRATION }),
            REFUSAL.NEEDS_SETUP);
    });
    test('a machine that is not idle', () => {
        assert.equal(refusalReason({ state: MACHINE_STATE.SLEEPING, substate: S.IDLE }, null), REFUSAL.NOT_IDLE);
    });
    test('an empty water tank', () => {
        const empty = { state: MACHINE_STATE.NEEDS_WATER, substate: S.IDLE };
        for (const reason of [refusalReason(empty, null), refusalReason(idle, empty)]) {
            assert.equal(REFUSAL_WORDS[reason], 'Fill the water tank first.');
        }
    });
    test('no reason in the status', () => {
        assert.equal(refusalReason(idle, idle), REFUSAL.UNKNOWN);
        assert.equal(refusalReason(null, null), REFUSAL.UNKNOWN);
    });
    test('every reason has words', () => {
        for (const reason of Object.values(REFUSAL)) assert.equal(typeof REFUSAL_WORDS[reason], 'string');
    });
});

describe('the result', () => {
    test('done with the flag clear is a success', () => {
        assert.deepEqual({ ...purgeOutcome({ lastResult: 'done', purgeRequired: false }) },
            { kind: OUTCOME.SUCCESS, result: 'done' });
    });
    test('done with the flag still set is not a success', () => {
        assert.equal(purgeOutcome({ lastResult: 'done', purgeRequired: true }).kind, OUTCOME.RESULT);
    });
    test('needsSetup and oldFirmware say call service', () => {
        assert.equal(purgeOutcome({ lastResult: 'needsSetup', purgeRequired: true }).kind, OUTCOME.SERVICE);
        assert.equal(purgeOutcome({ lastResult: 'oldFirmware', purgeRequired: true }).kind, OUTCOME.SERVICE);
    });
    test('stopped is a result with its name', () => {
        const outcome = purgeOutcome({ lastResult: 'stopped', purgeRequired: true });
        assert.equal(outcome.kind, OUTCOME.RESULT);
        assert.equal(resultLabel(outcome.result), 'Stopped');
    });
    test('none is no result', () => {
        assert.equal(purgeOutcome({ lastResult: 'none', purgeRequired: true }), null);
        assert.equal(purgeOutcome(null), null);
    });
    test('an unknown code has no label, so the screen shows its own name', () => {
        assert.equal(resultLabel('unknown (99)'), null);
    });
    test('every named result of the contract has a label', () => {
        for (const name of ['done', 'timeLimit', 'stopped', 'interrupted', 'needsSetup', 'notReady',
            'oldFirmware', 'stepFailed', 'overPressure', 'outletBlocked', 'sensorFault', 'lowWater',
            'pumpFault']) {
            assert.equal(typeof resultLabel(name), 'string', name);
        }
    });
});

describe('the cause', () => {
    test('transport, service and readError have words', () => {
        assert.match(causeLabel('transport'), /Transport Mode/);
        assert.match(causeLabel('service'), /service/);
        assert.match(causeLabel('readError'), /could not read/);
    });
    test('none and an unknown cause have none', () => {
        assert.equal(causeLabel('none'), null);
        assert.equal(causeLabel('unknown (9)'), null);
        assert.equal(causeLabel('toString'), null);
    });
});
