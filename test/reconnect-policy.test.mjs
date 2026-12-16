import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    RECONNECT_CLASS,
    RECONNECT_POLICY,
    reconnectClassFor,
    reconnectDelay,
} from '../src/data/reconnect-policy.js';
import { reconnectingSocketFactory } from '../src/data/rea-sockets.js';
import { steppedClocks } from './harness/stepped-clocks.js';

const BASE = 'ws://machine.local:8080';

function fakeSocketClass(instances) {
    return class FakeSocket {
        constructor(url) {
            this.url = url;
            this.readyState = 0;
            instances.push(this);
        }

        send() {}

        close(code) {
            this.readyState = 3;
            if (this.onclose) this.onclose({ code: code ?? 1000, wasClean: true });
        }

        serverOpen() { this.readyState = 1; if (this.onopen) this.onopen({}); }

        serverDrop() { this.readyState = 3; if (this.onclose) this.onclose({ code: 1006, wasClean: false }); }
    };
}

function rig(t, path, { random = () => 0, clocks = null } = {}) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let clock = 0;
    const instances = [];
    const create = reconnectingSocketFactory({
        WebSocket: fakeSocketClass(instances),
        timeoutInterval: 1e9,
        ...(clocks ? null : { now: () => clock }),
        random,
    });
    const socket = create(`${BASE}${path}`);
    t.after(() => { try { socket.close(); } catch { /* closed */ } });
    const pass = (ms) => { clock += ms; clocks?.advance(ms); t.mock.timers.tick(ms); };
    const nextAttemptAfter = () => {
        const before = instances.length;
        let waited = 0;
        while (instances.length === before) {
            assert.ok(waited < 120000, 'no reconnect attempt in two minutes');
            pass(50);
            waited += 50;
        }
        return waited;
    };
    return { socket, instances, pass, nextAttemptAfter, latest: () => instances.at(-1) };
}

describe('each socket gets a class by the channel it carries', () => {
    test('the machine snapshot and the device list are critical', () => {
        assert.equal(reconnectClassFor(`${BASE}/ws/v1/machine/snapshot`), RECONNECT_CLASS.CRITICAL);
        assert.equal(reconnectClassFor(`${BASE}/ws/v1/devices`), RECONNECT_CLASS.CRITICAL);
    });

    test('the scale, shot settings, shot state, water and display feeds are standard', () => {
        for (const path of ['/ws/v1/scale/snapshot', '/ws/v1/machine/shotSettings', '/ws/v1/machine/shotState',
            '/ws/v1/machine/waterLevels', '/ws/v1/display']) {
            assert.equal(reconnectClassFor(`${BASE}${path}`), RECONNECT_CLASS.STANDARD, path);
        }
    });

    test('updates, sensors, plugins and paths it does not know are background', () => {
        for (const path of ['/ws/v1/update', '/ws/v1/sensors/s-1/snapshot', '/ws/v1/plugins/p/feed', '/ws/v1/other']) {
            assert.equal(reconnectClassFor(`${BASE}${path}`), RECONNECT_CLASS.BACKGROUND, path);
        }
        assert.equal(reconnectClassFor('not a url'), RECONNECT_CLASS.BACKGROUND);
    });

    test('a query string does not change the class', () => {
        assert.equal(reconnectClassFor(`${BASE}/ws/v1/devices?token=x`), RECONNECT_CLASS.CRITICAL);
    });
});

describe('the delay grows to a cap and jitter only shortens it', () => {
    const critical = RECONNECT_POLICY[RECONNECT_CLASS.CRITICAL];

    test('with no jitter drawn the delays are 2, 3, 4.5, 6.75 then 10 seconds', () => {
        const delays = [0, 1, 2, 3, 4, 5].map((failures) => reconnectDelay(critical, failures, () => 0));
        assert.deepEqual(delays, [2000, 3000, 4500, 6750, 10000, 10000]);
    });

    test('the most jitter takes thirty percent off, and never adds', () => {
        assert.equal(reconnectDelay(critical, 0, () => 1), 1400);
        for (let i = 0; i < 200; i += 1) {
            const delay = reconnectDelay(critical, 4, Math.random);
            assert.ok(delay >= 7000 && delay <= 10000, `delay ${delay} is out of range`);
        }
    });

    test('a bad draw counts as no jitter', () => {
        assert.equal(reconnectDelay(critical, 0, () => Number.NaN), 2000);
        assert.equal(reconnectDelay(critical, -3, () => 0), 2000);
    });
});

describe('a socket built by the factory follows its policy', () => {
    test('a critical socket retries after 2 s, and backs off on each failed attempt to 10 s', (t) => {
        const r = rig(t, '/ws/v1/machine/snapshot');
        r.latest().serverOpen();
        r.latest().serverDrop();
        const waits = [];
        for (let i = 0; i < 6; i += 1) {
            waits.push(r.nextAttemptAfter());
            r.latest().serverDrop();
        }
        assert.deepEqual(waits, [2000, 3000, 4500, 6750, 10000, 10000]);
    });

    test('a standard socket starts at 3 s and a background socket at 5 s', (t) => {
        const standard = rig(t, '/ws/v1/machine/shotState');
        standard.latest().serverDrop();
        assert.equal(standard.nextAttemptAfter(), 3000);
        standard.socket.close();
        t.mock.timers.reset();
        const background = rig(t, '/ws/v1/update');
        background.latest().serverDrop();
        assert.equal(background.nextAttemptAfter(), 5000);
    });

    test('a link that stayed open for the stable time starts the back-off again', (t) => {
        const r = rig(t, '/ws/v1/devices');
        r.latest().serverDrop();
        r.nextAttemptAfter();
        r.latest().serverDrop();
        r.nextAttemptAfter();
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 4500);
        r.latest().serverOpen();
        r.pass(RECONNECT_POLICY[RECONNECT_CLASS.CRITICAL].stableAfterMs);
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 2000);
    });

    test('a wall clock that steps back does not keep the back-off after a stable link', (t) => {
        const clocks = steppedClocks();
        t.after(() => clocks.restore());
        const r = rig(t, '/ws/v1/devices', { clocks });
        r.latest().serverDrop();
        r.nextAttemptAfter();
        r.latest().serverDrop();
        r.nextAttemptAfter();
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 4500);
        r.latest().serverOpen();
        r.pass(RECONNECT_POLICY[RECONNECT_CLASS.CRITICAL].stableAfterMs);
        clocks.stepWall(-3000);
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 2000);
    });

    test('a link that opens and drops at once does not start the back-off again', (t) => {
        const r = rig(t, '/ws/v1/devices');
        r.latest().serverDrop();
        r.nextAttemptAfter();
        r.latest().serverOpen();
        r.pass(100);
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 3000);
        r.latest().serverOpen();
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 4500);
    });

    test('the drawn jitter shortens the real wait', (t) => {
        const r = rig(t, '/ws/v1/machine/snapshot', { random: () => 1 });
        r.latest().serverDrop();
        assert.equal(r.nextAttemptAfter(), 1400);
    });

    test('a socket closed on purpose does not reconnect', (t) => {
        const r = rig(t, '/ws/v1/machine/snapshot');
        r.latest().serverOpen();
        r.socket.close();
        const count = r.instances.length;
        r.pass(60000);
        assert.equal(r.instances.length, count);
    });
});
