/**
 * A calibration command is not done when the reply arrives. The machine starts a step
 * on its next pass, so the store reads again until the step changes, for a bounded time.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createCalibrationStore, CAL_STEP, CAL_REFUSAL } from '../src/stores/calibration-store.js';
import { createReaTransport } from '../src/data/rea-transport.js';
import { steppedClocks } from './harness/stepped-clocks.js';

const BASE = 'http://machine.local:8080/api/v1';

const state = (step, secondsRemaining = 0, extra = {}) => ({
    step,
    detectedCell: 'none',
    subState: 'settling',
    secondsRemaining,
    status: 'none',
    ...extra,
});

const reply = (payload, status = 200) => ({
    status,
    ok: status < 400,
    headers: { get: () => null },
    text: async () => JSON.stringify(payload),
});

function harness({ put, reads, hold = null, clocks = null }) {
    const calls = [];
    const served = [...reads];
    let last = served[0];
    const fetchImpl = async (url, init = {}) => {
        const method = init.method ?? 'GET';
        calls.push({ method, url, sent: init.body ? JSON.parse(init.body) : null });
        if (method === 'PUT') {
            const [payload, status] = put(JSON.parse(init.body));
            return reply(payload, status);
        }
        if (served.length > 0) last = served.shift();
        const answer = last;
        if (hold) await hold.promise;
        return reply(answer);
    };
    const transport = createReaTransport({ fetch: fetchImpl, baseUrl: BASE, timeoutMs: 0 });

    let pending = null;
    let clock = 0;
    const setTimer = (fn, ms) => { pending = { fn, ms }; return 1; };
    const clearTimer = () => { pending = null; };
    const store = createCalibrationStore({
        transport, pollMs: 1000, confirmMs: 500, confirmLimitMs: 3000,
        setTimer, clearTimer, ...(clocks ? null : { now: () => clock }),
    });
    const settle = async () => { for (let i = 0; i < 12; i += 1) await Promise.resolve(); };
    return {
        store,
        calls,
        settle,
        reads: () => calls.filter((c) => c.method === 'GET').length,
        pending: () => pending,
        advance: (ms) => { clock += ms; },
        async tick() {
            const due = pending;
            assert.ok(due, 'no read was scheduled');
            pending = null;
            clock += due.ms;
            clocks?.advance(due.ms);
            due.fn();
            await settle();
            return due.ms;
        },
    };
}

const rejected = (st, reason) => [{ status: 'rejected', ...(reason ? { reason } : {}), state: st }, 409];
const accepted = (st) => [{ status: 'accepted', state: st }, 202];

describe('a command is followed by reads until the step changes', () => {
    test('a 409 with the old state is read again, and the step that follows is shown', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE)),
            reads: [state(CAL_STEP.IDLE), state(CAL_STEP.ZEROING, 15)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();

        assert.equal(h.store.get().command.phase, 'waiting', 'the store waits for the machine');
        assert.equal(h.pending().ms, 500, 'the next read is soon, not the 1 s poll');

        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.ZEROING, 'the zero the machine did start is on screen');
        assert.equal(h.store.get().command.phase, 'started');
        assert.equal(h.store.get().refusal, null, 'a refusal the machine took back is not shown');
        assert.equal(h.pending().ms, 1000, 'and from there on the normal poll runs');
    });

    test('a step that never changes stops the reads at the bound and says so', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE)),
            reads: [state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();

        let waited = 0;
        while (h.pending()) waited += await h.tick();
        assert.ok(waited <= 3000, `the store read for ${waited} ms`);
        assert.equal(h.reads(), 1 + 6, 'six reads in three seconds, then none');
        assert.equal(h.store.get().command.phase, 'notStarted');
        assert.equal(h.store.get().refusal, CAL_REFUSAL.NOT_STARTED);
    });

    test('a 202 whose state is unchanged is read again too', async () => {
        const h = harness({
            put: () => accepted(state(CAL_STEP.COMPLETE)),
            reads: [state(CAL_STEP.COMPLETE), state(CAL_STEP.COMPLETE), state(CAL_STEP.CAL_LATCH, 15)],
        });
        await h.store.read();
        await h.store.latch(200);
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');

        await h.tick();
        assert.equal(h.store.get().command.phase, 'waiting');
        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.CAL_LATCH);
        assert.equal(h.store.get().command.phase, 'started');
    });

    test('a 202 with the new step needs no read', async () => {
        const h = harness({
            put: () => accepted(state(CAL_STEP.ZEROING, 15)),
            reads: [state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'started');
        assert.equal(h.pending().ms, 1000);
    });

    test('Stop is followed the same way while the machine works', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.ZEROING, 9)),
            reads: [state(CAL_STEP.ZEROING, 10), state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        await h.store.abort();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');
        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.IDLE);
        assert.equal(h.store.get().command.phase, 'started');
        assert.equal(h.pending(), null, 'a resting machine is not polled');
    });

    test('Stop on a resting machine waits for nothing', async () => {
        const h = harness({
            put: () => accepted(state(CAL_STEP.IDLE)),
            reads: [state(CAL_STEP.COMPLETE, 0, { status: 'incomplete', detectedCell: 'a' })],
        });
        await h.store.read();
        await h.store.abort();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'sent');
        assert.equal(h.pending(), null);
    });

    test('a 409 with no state and no reason is read again', async () => {
        const h = harness({
            put: () => [{ status: 'rejected' }, 409],
            reads: [state(CAL_STEP.IDLE), state(CAL_STEP.ZEROING, 15)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');
        await h.tick();
        assert.equal(h.store.get().command.phase, 'started');
    });

    test('a 409 notStarted from a newer app is read again as well', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE), 'notStarted'),
            reads: [state(CAL_STEP.IDLE), state(CAL_STEP.ZEROING, 15)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');
        await h.tick();
        assert.equal(h.store.get().command.phase, 'started');
    });

    test('a 409 notReady is a refusal before the write, and nothing is read again', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE), 'notReady'),
            reads: [state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        const outcome = await h.store.zero();
        await h.settle();
        assert.equal(outcome.reason, 'notReady');
        assert.equal(h.store.get().command.phase, 'refused');
        assert.equal(h.store.get().refusal, CAL_REFUSAL.NOT_READY);
        assert.equal(h.pending(), null);
        assert.equal(h.reads(), 1);
    });

    test('every command has a number, so a view can tell what came after it', async () => {
        const h = harness({
            put: () => accepted(state(CAL_STEP.ZEROING, 15)),
            reads: [state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        assert.equal(h.store.get().command, null);
        await h.store.zero();
        const first = h.store.get().command.seq;
        await h.store.abort();
        assert.equal(h.store.get().command.seq, first + 1);
        assert.equal(h.store.get().command.name, 'abort');
    });

    test('a read sent before the command does not end the wait', async () => {
        let release;
        const hold = { promise: new Promise((r) => { release = r; }) };
        const h = harness({
            put: () => [{ status: 'rejected' }, 409],
            reads: [state(CAL_STEP.IDLE), state(CAL_STEP.ZEROING, 15)],
            hold,
        });
        const early = h.store.read();
        await h.settle();
        await h.store.zero();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');
        release();
        await early;
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting', 'the old read is not the answer');
        assert.equal(h.pending()?.ms, 500, 'the store still reads again soon');
        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.ZEROING);
        assert.equal(h.store.get().command.phase, 'started');
    });

    test('Stop on a machine in error waits until the step changes', async () => {
        const h = harness({
            put: () => accepted(state(CAL_STEP.ERROR)),
            reads: [state(CAL_STEP.ERROR), state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        await h.store.abort();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');
        assert.equal(h.pending()?.ms, 500);
        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.IDLE);
        assert.equal(h.store.get().command.phase, 'started');
        assert.equal(h.pending(), null);
    });

    test('a 409 whose state already shows the zero counts as a start', async () => {
        const busy = 'machine busy or shot in progress';
        const h = harness({
            put: () => rejected(state(CAL_STEP.ZEROING, 15), busy),
            reads: [state(CAL_STEP.IDLE), state(CAL_STEP.ZEROING, 14), state(CAL_STEP.COMPLETE)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'started', 'the step in the reply moved from idle');
        assert.equal(h.store.get().refusal, null, 'a zero that runs is not shown as refused');
        assert.equal(h.store.get().reason, null);
        assert.equal(h.pending()?.ms, 1000, 'the normal poll follows the zero');
        await h.tick();
        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.COMPLETE);
        assert.equal(h.store.get().command.phase, 'started', 'and the zero stays counted when it ends');
        assert.equal(h.store.get().refusal, null);
    });

    test('a 409 whose state already shows the latch counts as a start', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.CAL_LATCH, 15), 'machine busy or shot in progress'),
            reads: [state(CAL_STEP.COMPLETE)],
        });
        await h.store.read();
        await h.store.latch(500);
        await h.settle();
        assert.equal(h.store.get().command.phase, 'started');
        assert.equal(h.store.get().refusal, null);
    });

    test('a 409 to Stop whose state already shows idle is a stop', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE), 'machine busy or shot in progress'),
            reads: [state(CAL_STEP.ZEROING, 10), state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        await h.store.abort();
        await h.settle();
        assert.equal(h.store.state().step, CAL_STEP.IDLE);
        assert.equal(h.store.get().command.phase, 'started');
        assert.equal(h.store.get().refusal, null, 'a machine that stopped is not shown as refused');
        assert.equal(h.store.get().reason, null);
        assert.equal(h.pending(), null, 'a resting machine is not polled');
    });

    test('a 409 whose state is an error is a refusal until a read shows the error again', async () => {
        const failed = state(CAL_STEP.ERROR, 0, { status: 'noZero' });
        const h = harness({
            put: () => rejected(failed, 'machine busy or shot in progress'),
            reads: [state(CAL_STEP.IDLE), failed, failed],
        });
        await h.store.read();
        await h.store.latch(500);
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting', 'the reply alone is not a start');
        assert.equal(h.store.get().refusal, CAL_REFUSAL.REJECTED);
        assert.equal(h.store.get().reason, 'machine busy or shot in progress');
        await h.tick();
        assert.equal(h.store.state().step, CAL_STEP.ERROR);
        assert.equal(h.store.get().command.phase, 'started', 'a read after the command shows the machine acted');
        assert.equal(h.store.get().refusal, null);
    });

    for (const [name, put] of [
        ['a 202', () => accepted(state(CAL_STEP.ZEROING, 15))],
        ['a 409', () => rejected(state(CAL_STEP.ZEROING, 15), 'machine busy or shot in progress')],
    ]) {
        test(`${name} that starts the step never shows the start beside the state before it`, async () => {
            const h = harness({
                put,
                reads: [state(CAL_STEP.COMPLETE, 0, { status: 'ok', detectedCell: 'b' })],
            });
            await h.store.read();
            const seen = [];
            h.store.subscribe((snapshot) => {
                seen.push(`${snapshot.command?.phase}/${snapshot.state?.step}`);
            });
            await h.store.zero();
            await h.settle();
            assert.equal(h.store.get().command.phase, 'started');
            assert.ok(!seen.includes('started/complete'), seen.join(' '));
        });
    }

    test('a 409 with a state and no earlier read is read again from that state', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE), 'machine busy or shot in progress'),
            reads: [state(CAL_STEP.ZEROING, 15)],
        });
        await h.store.zero();
        await h.settle();
        assert.equal(h.store.get().command.phase, 'waiting');
        await h.tick();
        assert.equal(h.store.get().command.phase, 'started');
    });

    test('forget ends the wait', async () => {
        const h = harness({
            put: () => rejected(state(CAL_STEP.IDLE)),
            reads: [state(CAL_STEP.IDLE)],
        });
        await h.store.read();
        await h.store.zero();
        await h.settle();
        h.store.forget();
        assert.equal(h.pending(), null);
        assert.equal(h.store.get().command, null);
    });
});

describe('a step with no progress is named, and never stopped by the store', () => {
    test('the same countdown for 30 s marks the step as stalled', async () => {
        const stuck = state(CAL_STEP.CAL_LATCH, 7, { subState: 'averaging' });
        const h = harness({ put: () => accepted(stuck), reads: [stuck] });
        await h.store.read();
        assert.equal(h.store.get().stalled, false);

        let waited = 0;
        while (waited < 29000) waited += await h.tick();
        assert.equal(h.store.get().stalled, false, 'not before 30 s');
        while (waited < 31000) waited += await h.tick();
        assert.equal(h.store.get().stalled, true);
        assert.equal(h.calls.filter((c) => c.method === 'PUT').length, 0, 'no abort is sent');
        assert.ok(h.pending(), 'and the poll goes on');
    });

    test('a wall clock that steps back does not delay the stall mark', async () => {
        const clocks = steppedClocks();
        try {
            const stuck = state(CAL_STEP.CAL_LATCH, 7, { subState: 'averaging' });
            const h = harness({ put: () => accepted(stuck), reads: [stuck], clocks });
            await h.store.read();
            let waited = 0;
            while (waited < 29000) waited += await h.tick();
            assert.equal(h.store.get().stalled, false, 'not before 30 s');
            clocks.stepWall(-3000);
            while (waited < 31000) waited += await h.tick();
            assert.equal(h.store.get().stalled, true);
        } finally {
            clocks.restore();
        }
    });

    test('a countdown that moves is not stalled', async () => {
        const reads = [];
        for (let s = 40; s > 0; s -= 1) reads.push(state(CAL_STEP.ZEROING, s));
        const h = harness({ put: () => accepted(reads[0]), reads });
        await h.store.read();
        for (let i = 0; i < 35; i += 1) await h.tick();
        assert.equal(h.store.get().stalled, false);
    });
});
