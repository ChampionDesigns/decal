import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { WEATHER_MAX_ATTEMPTS, createWeatherStore } from '../src/stores/weather-store.js';
import { WEATHER_STATE, weatherState } from '../src/lib/weather-model.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';
import { WS_SIGNAL } from '../src/data/rea-sockets.js';
import { steppedClocks } from './harness/stepped-clocks.js';

const MINUTE = 60000;

function fakeSockets() {
    const opened = [];
    let listener = null;
    let released = 0;
    const signals = new Set();
    return {
        opened,
        released: () => released,
        signalListeners: () => signals.size,
        send: (frame) => { if (listener) listener(frame); },
        reopen: () => { for (const fn of [...signals]) fn({ kind: WS_SIGNAL.OPEN, url: 'ws://test' }); },
        channel(spec) {
            opened.push(spec);
            return {
                subscribe(fn) {
                    listener = fn;
                    return () => { released += 1; listener = null; };
                },
                onSignal(fn) {
                    signals.add(fn);
                    return () => { signals.delete(fn); };
                },
            };
        },
    };
}

function fakeClock(clocks = null) {
    let at = 0;
    let seq = 0;
    const pending = new Map();
    return {
        now: () => at,
        setTimer(fn, ms) { seq += 1; pending.set(seq, { fn, due: at + ms }); return seq; },
        clearTimer(id) { pending.delete(id); },
        pending: () => pending.size,
        advance(ms) {
            at += ms;
            clocks?.advance(ms);
            for (const [id, t] of [...pending].sort((a, b) => a[1].due - b[1].due)) {
                if (t.due <= at) { pending.delete(id); t.fn(); }
            }
        },
    };
}

const reading = (patch = {}) => ({
    ok: true, place: 'Brunswick, Victoria, Australia', ageMinutes: 0,
    isDay: true, code: 2, temperature: 21.4, units: 'metric', periods: [],
    ...patch,
});

function rig({ clocks = null } = {}) {
    const sockets = fakeSockets();
    const clock = fakeClock(clocks);
    const store = createWeatherStore({
        sockets, ...(clocks ? null : { now: clock.now }), setTimer: clock.setTimer, clearTimer: clock.clearTimer,
    });
    return { sockets, clock, store };
}

describe('the weather store opens the plugin endpoint', () => {
    test('one channel, on the plugin endpoint row, giving up after three failed opens', () => {
        const { sockets, store } = rig();
        store.attach();
        assert.equal(sockets.opened.length, 1);
        const [spec] = sockets.opened;
        assert.equal(spec.path, '/ws/v1/plugins/weather.reaplugin/weather');
        assert.equal(spec.channel, WS_CHANNELS.pluginEndpoint);
        assert.equal(spec.maxAttempts, 3);
        assert.equal(WEATHER_MAX_ATTEMPTS, 3);
    });

    test('a second attach opens nothing more', () => {
        const { sockets, store } = rig();
        store.attach();
        store.attach();
        assert.equal(sockets.opened.length, 1);
    });

    test('without a socket layer it holds nothing and does not throw', () => {
        const store = createWeatherStore();
        store.attach();
        assert.equal(store.get(), null);
    });

    test('detach lets the channel go, once', () => {
        const { sockets, store } = rig();
        store.attach();
        store.detach();
        store.detach();
        assert.equal(sockets.released(), 1);
    });
});

describe('the weather store holds the last frame', () => {
    test('a frame is held as it came', () => {
        const { sockets, store } = rig();
        store.attach();
        const frame = reading({ temperature: 9 });
        sockets.send(frame);
        assert.deepEqual(store.get(), frame);
    });

    test('a frame that is not an object is dropped, and the last good one stays', () => {
        const { sockets, store } = rig();
        store.attach();
        sockets.send(reading({ temperature: 9 }));
        sockets.send('not a frame');
        sockets.send(null);
        assert.equal(store.get().temperature, 9);
    });

    test('a failed read replaces a good one', () => {
        const { sockets, store } = rig();
        store.attach();
        sockets.send(reading());
        sockets.send({ ok: false, reason: 'no_location' });
        assert.equal(weatherState(store.get()), WEATHER_STATE.PROMPT);
    });
});

describe('a reading still ages when its frames stop', () => {
    test('two hours after the fetch with no new frame, the reading is hidden', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 100 }));
        clock.advance(20 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.READING, 'at 120 minutes it still shows');
        clock.advance(1 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
        assert.equal(store.get().ageMinutes, 121, 'the age it carries is its true age');
        assert.equal(store.get().temperature, 21.4, 'the rest of the reading is kept for the modal');
    });

    test('a newer frame starts the count again', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 100 }));
        clock.advance(15 * MINUTE);
        sockets.send(reading({ ageMinutes: 0 }));
        clock.advance(30 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.READING);
        assert.equal(store.get().ageMinutes, 0);
        assert.equal(clock.pending(), 1, 'one count runs, not one per frame');
    });

    test('a reading with no stated age counts from when it arrived', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: null }));
        clock.advance(121 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
    });

    test('a failed read starts no count', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send({ ok: false, reason: 'no_location' });
        assert.equal(clock.pending(), 0);
    });

    test('a reading held across a detach still ages after the next attach', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 100 }));
        store.detach();
        clock.advance(10 * MINUTE);
        store.attach();
        assert.equal(weatherState(store.get()), WEATHER_STATE.READING);
        clock.advance(11 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
        assert.equal(store.get().ageMinutes, 121);
    });

    test('detach stops the count', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading());
        store.detach();
        assert.equal(clock.pending(), 0);
    });
});

describe('a replayed payload after a connect is not a new reading', () => {
    test('a reconnect that sends the last payload again does not make the reading younger', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        store.detach();
        clock.advance(25 * MINUTE);
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        assert.equal(store.get().ageMinutes, 35);
        clock.advance(86 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN, 'the two-hour rule counts from the first arrival');
        assert.equal(store.get().ageMinutes, 121);
    });

    test('a wall clock that steps back does not make a replayed reading younger', () => {
        const clocks = steppedClocks();
        try {
            const { sockets, clock, store } = rig({ clocks });
            store.attach();
            sockets.send(reading({ ageMinutes: 10 }));
            store.detach();
            clock.advance(25 * MINUTE);
            clocks.stepWall(-3000);
            store.attach();
            sockets.send(reading({ ageMinutes: 10 }));
            assert.equal(store.get().ageMinutes, 35);
        } finally {
            clocks.restore();
        }
    });

    test('a replay that states an older age than the held reading keeps the older age', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 4 }));
        clock.advance(3 * MINUTE);
        sockets.reopen();
        sockets.send(reading({ ageMinutes: 9 }));
        assert.equal(store.get().ageMinutes, 9);
    });

    test('a replay of a reading that was already hidden stays hidden', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 100 }));
        clock.advance(30 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
        sockets.reopen();
        sockets.send(reading({ ageMinutes: 100 }));
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
        assert.equal(store.get().ageMinutes, 130);
    });

    test('a replay of a reading with no stated age keeps the count from its first arrival', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: null }));
        clock.advance(100 * MINUTE);
        sockets.reopen();
        sockets.send(reading({ ageMinutes: null }));
        clock.advance(21 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
    });

    test('the beat of the same reading keeps its own stated age', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 0 }));
        for (let i = 1; i <= 6; i += 1) {
            clock.advance(MINUTE / 2);
            sockets.send(reading({ ageMinutes: Math.round(i / 2) }));
            assert.equal(store.get().ageMinutes, Math.round(i / 2));
        }
        assert.equal(clock.pending(), 1);
    });

    test('a real new reading after the replay still makes the age smaller', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        store.detach();
        clock.advance(25 * MINUTE);
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        clock.advance(1 * MINUTE);
        sockets.send(reading({ ageMinutes: 0, temperature: 23.1, observedAt: '2026-01-02T10:45' }));
        assert.equal(store.get().ageMinutes, 0);
        assert.equal(store.get().temperature, 23.1);
        clock.advance(120 * MINUTE);
        assert.equal(weatherState(store.get()), WEATHER_STATE.READING);
    });

    test('a different reading is taken at its stated age even when it states an older age', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 2 }));
        clock.advance(1 * MINUTE);
        sockets.send(reading({ ageMinutes: 40, temperature: 15 }));
        assert.equal(store.get().ageMinutes, 40);
    });

    test('a socket that opens again without a detach does not make the reading younger', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        clock.advance(25 * MINUTE);
        sockets.reopen();
        sockets.send(reading({ ageMinutes: 10 }));
        assert.equal(store.get().ageMinutes, 35);
    });

    test('a failed read replayed after a connect does not hide the age of the reading before it', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        clock.advance(5 * MINUTE);
        sockets.reopen();
        sockets.send({ ok: false, reason: 'offline' });
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
        clock.advance(5 * MINUTE);
        sockets.send(reading({ ageMinutes: 0 }));
        assert.equal(store.get().ageMinutes, 0, 'only the first frame after a connect is the replay');
    });

    test('the same reading with a lower age and no connect between is a new fetch', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        clock.advance(25 * MINUTE);
        sockets.send(reading({ ageMinutes: 0 }));
        assert.equal(store.get().ageMinutes, 0);
    });

    test('a replay of a beat that the store missed is taken at its stated age', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        store.detach();
        clock.advance(2.4 * MINUTE);
        store.attach();
        sockets.send(reading({ ageMinutes: 12 }));
        assert.equal(store.get().ageMinutes, 12);
    });

    test('a new fetch with the same fields as the first frame after a reconnect is taken as new', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        clock.advance(25 * MINUTE);
        sockets.reopen();
        sockets.send(reading({ ageMinutes: 0 }));
        assert.equal(store.get().ageMinutes, 0);
    });

    test('a socket that reopens often with the same payload with no age still hides it after two hours', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: null }));
        for (let i = 0; i < 150; i += 1) {
            clock.advance(50 * 1000);
            sockets.reopen();
            sockets.send(reading({ ageMinutes: null }));
        }
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
    });

    test('a socket that reopens often with the same payload with an age still hides it after two hours', () => {
        const { sockets, clock, store } = rig();
        store.attach();
        sockets.send(reading({ ageMinutes: 10 }));
        for (let i = 0; i < 140; i += 1) {
            clock.advance(50 * 1000);
            sockets.reopen();
            sockets.send(reading({ ageMinutes: 10 }));
        }
        assert.equal(weatherState(store.get()), WEATHER_STATE.HIDDEN);
        assert.equal(store.get().ageMinutes, 126);
    });

    test('detach lets the signal listener go', () => {
        const { sockets, store } = rig();
        store.attach();
        assert.equal(sockets.signalListeners(), 1);
        store.detach();
        assert.equal(sockets.signalListeners(), 0);
    });
});
