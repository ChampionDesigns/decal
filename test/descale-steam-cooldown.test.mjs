import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    COOLDOWN,
    STEAM_COOLDOWN_TIMEOUT_MS,
    createSteamCooldown,
} from '../src/lib/descale-steam-cooldown.js';
import { steppedClocks } from './harness/stepped-clocks.js';

function heaterAt(on, { offFails = false } = {}) {
    const calls = [];
    let isOn = on;
    return {
        calls,
        get on() { return isOn; },
        async turnOffIfOn() {
            calls.push('read');
            if (!isOn) return 'already off';
            calls.push('off');
            if (offFails) return 'failed';
            isOn = false;
            return 'off';
        },
        async turnOn() {
            calls.push('on');
            isOn = true;
            return true;
        },
    };
}

function clock(clocks = null) {
    let time = 1000;
    const timers = new Set();
    return {
        now: () => time,
        setTimer(fn, ms) {
            const timer = { fn, at: time + ms };
            timers.add(timer);
            return timer;
        },
        clearTimer(timer) { timers.delete(timer); },
        async advance(ms) {
            time += ms;
            clocks?.advance(ms);
            for (const timer of [...timers]) {
                if (timer.at <= time) {
                    timers.delete(timer);
                    timer.fn();
                }
            }
            await flush();
        },
        pending: () => timers.size,
    };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness({ on = true, celsius = 90, offFails = false, clocks = null } = {}) {
    const heater = heaterAt(on, { offFails });
    const time = clock(clocks);
    const state = { celsius };
    const changes = [];
    const cooldown = createSteamCooldown({
        heater,
        reading: () => state.celsius,
        onChange: () => changes.push(cooldown.phase),
        ...(clocks ? null : { now: time.now }),
        setTimer: time.setTimer,
        clearTimer: time.clearTimer,
    });
    const offWrites = () => heater.calls.filter((call) => call === 'off').length;
    const onWrites = () => heater.calls.filter((call) => call === 'on').length;
    return { heater, time, state, changes, cooldown, offWrites, onWrites };
}

describe('the steam heater cools down before descaling', () => {
    test('the wait ends after 20 minutes', () => {
        assert.equal(STEAM_COOLDOWN_TIMEOUT_MS, 20 * 60 * 1000);
    });

    test('a hot heater is turned off once and the wait ends when it reads 60 °C', async () => {
        const h = harness({ celsius: 140 });
        const outcome = h.cooldown.start();
        await flush();
        assert.equal(h.cooldown.phase, COOLDOWN.COOLING);
        assert.equal(h.offWrites(), 1);
        h.state.celsius = 75;
        h.cooldown.check();
        await h.time.advance(1000);
        assert.equal(h.cooldown.phase, COOLDOWN.COOLING, 'still above the limit');
        h.state.celsius = 60;
        h.cooldown.check();
        assert.equal(await outcome, COOLDOWN.COOL);
        assert.equal(h.offWrites(), 1, 'exactly one off write');
        assert.equal(h.onWrites(), 0, 'the heater stays off for the cycle');
        assert.equal(h.cooldown.turnedOff, true);
        assert.equal(h.time.pending(), 0, 'no timer is left after the wait');
    });

    test('the deadline is checked on the timer, with no new reading', async () => {
        const h = harness({ celsius: 140 });
        const outcome = h.cooldown.start();
        await flush();
        await h.time.advance(1000);
        h.state.celsius = 59;
        await h.time.advance(1000);
        assert.equal(await outcome, COOLDOWN.COOL, 'the timer sees a reading that arrived without a check');
    });

    test('a heater already at the limit is still turned off, and the wait ends at once', async () => {
        const h = harness({ celsius: 45 });
        assert.equal(await h.cooldown.start(), COOLDOWN.COOL);
        assert.equal(h.offWrites(), 1);
        assert.equal(h.cooldown.turnedOff, true);
    });

    test('a missing reading waits like a hot one', async () => {
        for (const missing of [null, undefined, NaN, '45']) {
            const h = harness({ celsius: missing });
            const outcome = h.cooldown.start();
            await flush();
            await h.time.advance(5 * 60 * 1000);
            assert.equal(h.cooldown.phase, COOLDOWN.COOLING, `${String(missing)} is not cool`);
            h.state.celsius = 50;
            h.cooldown.check();
            assert.equal(await outcome, COOLDOWN.COOL);
        }
    });

    test('20 minutes without 60 °C ends the wait and turns the heater back on', async () => {
        const h = harness({ celsius: 90 });
        const outcome = h.cooldown.start();
        await flush();
        await h.time.advance(STEAM_COOLDOWN_TIMEOUT_MS - 1000);
        assert.equal(h.cooldown.phase, COOLDOWN.COOLING);
        await h.time.advance(2000);
        assert.equal(await outcome, COOLDOWN.TIMEOUT);
        assert.equal(h.cooldown.phase, COOLDOWN.TIMEOUT);
        assert.equal(h.onWrites(), 1);
        assert.equal(h.heater.on, true);
        assert.equal(h.time.pending(), 0);
    });

    test('a wall clock that steps back does not stretch the 20 minute wait', async () => {
        const clocks = steppedClocks();
        try {
            const h = harness({ celsius: 90, clocks });
            const outcome = h.cooldown.start();
            await flush();
            await h.time.advance(STEAM_COOLDOWN_TIMEOUT_MS - 1000);
            assert.equal(h.cooldown.phase, COOLDOWN.COOLING);
            clocks.stepWall(-3000);
            await h.time.advance(2000);
            assert.equal(h.cooldown.phase, COOLDOWN.TIMEOUT);
            assert.equal(await outcome, COOLDOWN.TIMEOUT);
            assert.equal(h.onWrites(), 1);
        } finally {
            clocks.restore();
        }
    });

    test('20 minutes with no reading ends the wait the same way', async () => {
        const h = harness({ celsius: null });
        const outcome = h.cooldown.start();
        await flush();
        await h.time.advance(STEAM_COOLDOWN_TIMEOUT_MS + 1000);
        assert.equal(await outcome, COOLDOWN.TIMEOUT);
        assert.equal(h.onWrites(), 1);
    });

    test('Stop during the wait turns the heater back on and ends the wait', async () => {
        const h = harness({ celsius: 120 });
        const outcome = h.cooldown.start();
        await flush();
        h.cooldown.cancel();
        assert.equal(await outcome, COOLDOWN.CANCELLED);
        assert.equal(h.cooldown.phase, COOLDOWN.IDLE);
        assert.equal(h.onWrites(), 1);
        assert.equal(h.time.pending(), 0);
        h.state.celsius = 40;
        h.cooldown.check();
        assert.equal(h.onWrites(), 1);
    });

    test('Stop while the off write is in flight still turns the heater back on', async () => {
        const h = harness({ celsius: 120 });
        const outcome = h.cooldown.start();
        h.cooldown.cancel();
        assert.equal(await outcome, COOLDOWN.CANCELLED);
        assert.equal(h.offWrites(), 1);
        assert.equal(h.onWrites(), 1);
        assert.equal(h.heater.on, true);
    });

    test('restore turns the heater on once, however often it is asked', async () => {
        const h = harness({ celsius: 30 });
        assert.equal(await h.cooldown.start(), COOLDOWN.COOL);
        h.cooldown.restore();
        h.cooldown.restore();
        h.cooldown.cancel();
        await flush();
        assert.equal(h.onWrites(), 1);
        assert.equal(h.cooldown.turnedOff, false);
    });

    describe('a heater the user had off stays off', () => {
        for (const [label, finish] of [
            ['when the cycle ends', async (h) => { await h.cooldown.start(); h.cooldown.restore(); }],
            ['on Stop', async (h) => { const run = h.cooldown.start(); await flush(); h.cooldown.cancel(); await run; }],
            ['when the wait times out', async (h) => {
                h.state.celsius = 90;
                const run = h.cooldown.start();
                await flush();
                await h.time.advance(STEAM_COOLDOWN_TIMEOUT_MS + 1000);
                await run;
            }],
        ]) {
            test(label, async () => {
                const h = harness({ on: false, celsius: 30 });
                await finish(h);
                assert.equal(h.offWrites(), 0, 'no off write for a heater that is off');
                assert.equal(h.onWrites(), 0, 'and no on write after');
                assert.equal(h.heater.on, false);
            });
        }
    });

    test('an off write the machine refuses ends the run with nothing to restore', async () => {
        const h = harness({ celsius: 120, offFails: true });
        assert.equal(await h.cooldown.start(), COOLDOWN.FAILED);
        assert.equal(h.cooldown.turnedOff, false);
        h.cooldown.restore();
        assert.equal(h.onWrites(), 0);
    });

    test('no heater door waits for the reading and writes nothing', async () => {
        const time = clock();
        const state = { celsius: 90 };
        const cooldown = createSteamCooldown({
            heater: null, reading: () => state.celsius,
            now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer,
        });
        const outcome = cooldown.start();
        await flush();
        assert.equal(cooldown.phase, COOLDOWN.COOLING);
        state.celsius = 55;
        cooldown.check();
        assert.equal(await outcome, COOLDOWN.COOL);
        assert.equal(cooldown.turnedOff, false);
    });

    test('a second start during the wait joins the first', async () => {
        const h = harness({ celsius: 90 });
        const first = h.cooldown.start();
        const second = h.cooldown.start();
        await flush();
        h.state.celsius = 50;
        h.cooldown.check();
        assert.equal(await first, COOLDOWN.COOL);
        assert.equal(await second, COOLDOWN.COOL);
        assert.equal(h.offWrites(), 1);
    });

    test('a new start after a finished run starts a new run', async () => {
        const h = harness({ celsius: 30 });
        assert.equal(await h.cooldown.start(), COOLDOWN.COOL);
        h.cooldown.restore();
        await flush();
        assert.equal(await h.cooldown.start(), COOLDOWN.COOL);
        assert.equal(h.offWrites(), 2);
        assert.equal(h.onWrites(), 1);
    });

    test('every change of phase is announced', async () => {
        const h = harness({ celsius: 90 });
        const outcome = h.cooldown.start();
        await flush();
        h.state.celsius = 50;
        h.cooldown.check();
        await outcome;
        assert.deepEqual([...new Set(h.changes)], [COOLDOWN.COOLING, COOLDOWN.COOL]);
    });

    test('with no heater door, a new start reads the steam heater again', async () => {
        const time = clock();
        const state = { celsius: 40 };
        const cooldown = createSteamCooldown({
            heater: null, reading: () => state.celsius,
            now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer,
        });
        assert.equal(await cooldown.start(), COOLDOWN.COOL);
        state.celsius = 150;
        const again = cooldown.start();
        await flush();
        assert.equal(cooldown.phase, COOLDOWN.COOLING, 'a hot heater waits on the second start too');
        state.celsius = 50;
        cooldown.check();
        assert.equal(await again, COOLDOWN.COOL);
    });

    test('Start, Stop and Start again during the off write make one off write', async () => {
        const calls = [];
        let isOn = true;
        let release;
        const gate = new Promise((resolve) => { release = resolve; });
        const heater = {
            async turnOffIfOn() {
                calls.push('read');
                if (!isOn) return 'already off';
                calls.push('off');
                await gate;
                isOn = false;
                return 'off';
            },
            async turnOn() {
                calls.push('on');
                isOn = true;
                return true;
            },
        };
        const time = clock();
        const cooldown = createSteamCooldown({
            heater, reading: () => 90,
            now: time.now, setTimer: time.setTimer, clearTimer: time.clearTimer,
        });
        const first = cooldown.start();
        await flush();
        cooldown.cancel();
        const second = cooldown.start();
        await flush();
        release();
        assert.equal(await first, COOLDOWN.CANCELLED);
        await flush();
        assert.equal(cooldown.phase, COOLDOWN.COOLING);
        assert.deepEqual(calls.filter((call) => call !== 'read'), ['off'], 'the new run takes over the heater it found off');
        assert.equal(isOn, false);
        assert.equal(cooldown.turnedOff, true);
        cooldown.cancel();
        assert.equal(await second, COOLDOWN.CANCELLED);
        await flush();
        assert.deepEqual(calls.filter((call) => call !== 'read'), ['off', 'on']);
        assert.equal(isOn, true);
    });

    for (const [label, refuse] of [
        ['refuses', async () => false],
        ['throws', async () => { throw new Error('no machine'); }],
    ]) {
        test(`an on write that ${label} leaves the heater marked off, and the next restore tries again`, async () => {
            const h = harness({ celsius: 30 });
            const turnOn = h.heater.turnOn;
            h.heater.turnOn = async () => {
                h.heater.calls.push('on');
                return refuse();
            };
            assert.equal(await h.cooldown.start(), COOLDOWN.COOL);
            h.cooldown.restore();
            await flush();
            assert.equal(h.cooldown.turnedOff, true);
            h.heater.turnOn = turnOn;
            h.cooldown.restore();
            await flush();
            assert.equal(h.cooldown.turnedOff, false);
            assert.equal(h.heater.on, true);
            assert.equal(h.onWrites(), 2);
        });
    }
});
