import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { MISSED_SHOT_INTERVAL_MS, createAppBoot } from '../src/lib/app-boot.js';
import { visibilityResume } from '../src/lib/page-resume.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';
import { steppedClocks } from './harness/stepped-clocks.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };

const shotRow = (id, timestamp) => ({
    id, timestamp, workflow: { profile: { title: id } }, annotations: {},
});

function serverHolding(shots) {
    const state = { shots: shots.slice(), pageReads: 0, latestReads: 0, down: false };
    const answer = (status, body) => ({
        ok: status >= 200 && status < 300,
        status,
        headers: { get: () => null },
        text: async () => JSON.stringify(body),
    });
    const impl = async (url) => {
        const at = new URL(url, 'http://127.0.0.1:8080');
        if (state.down) throw new TypeError('Failed to fetch');
        if (at.pathname === '/api/v1/shots') {
            state.pageReads += 1;
            return answer(200, { items: state.shots, total: state.shots.length, limit: 25, offset: 0 });
        }
        if (at.pathname === '/api/v1/shots/latest') {
            state.latestReads += 1;
            return answer(200, state.shots.length ? state.shots[0] : null);
        }
        const one = /^\/api\/v1\/shots\/(.+)$/.exec(at.pathname);
        if (one) {
            const held = state.shots.find((shot) => shot.id === decodeURIComponent(one[1]));
            return held ? answer(200, { ...held, measurements: [] }) : answer(404, { error: 'Shot not found' });
        }
        return answer(503, { error: 'no recording' });
    };
    impl.state = state;
    return impl;
}

function socketFactory() {
    const sockets = [];
    const factory = (url) => {
        const listeners = new Map();
        const socket = {
            url,
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, new Set());
                listeners.get(type).add(fn);
            },
            removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
            close() {},
            send() {},
            emit(type, event = {}) { for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, ...event }); },
        };
        sockets.push(socket);
        return socket;
    };
    factory.latest = (path) => [...sockets].reverse().find((s) => String(s.url).endsWith(path)) ?? null;
    return factory;
}

async function settle(times = 12) {
    for (let i = 0; i < times; i += 1) await Promise.resolve();
    await new Promise((done) => { setImmediate(done); });
    for (let i = 0; i < times; i += 1) await Promise.resolve();
}

const devicesFrame = (id) => JSON.stringify({
    devices: [{ id, name: 'a machine', type: 'machine', state: 'connected' }],
    scanning: false,
    connectionStatus: { phase: 'ready', foundMachines: [], foundScales: [], pendingAmbiguity: null },
});

const shotStateFrame = (state, shotId) => JSON.stringify({
    event: 'state',
    timestamp: '2026-09-09T08:00:00.000Z',
    shotId,
    state,
    machineState: state === 'idle' ? 'idle' : 'espresso',
    machineSubstate: state === 'idle' ? 'ready' : 'pouring',
    profileFrame: 1,
    scaleConnected: false,
    scaleLost: false,
    machineHasAutonomousSAW: false,
    decision: null,
});

async function harness(shots, { wait = async () => {}, realClocks = false } = {}) {
    const fetchImpl = serverHolding(shots);
    const createSocket = socketFactory();
    let now = 1_000_000;
    let resume = null;
    const boot = createAppBoot({
        fetch: fetchImpl,
        createSocket,
        location: LOCATION,
        importModule: async () => ({}),
        wait,
        ...(realClocks ? null : { clock: () => now, elapsed: () => now }),
        onResume: (fn) => { resume = fn; return () => { resume = null; }; },
    });
    await boot.start();
    const devices = () => createSocket.latest(WS_CHANNELS.devices.path);
    devices().emit('open');
    devices().emit('message', { data: devicesFrame('m-1') });
    await settle();
    return {
        boot,
        server: fetchImpl.state,
        held: () => boot.shotHistory.get().items.map((shot) => shot.id),
        later(ms) { now += ms; },
        async relink() {
            devices().emit('close');
            devices().emit('open');
            devices().emit('message', { data: devicesFrame('m-1') });
            await settle();
        },
        async resume() {
            assert.ok(resume, 'the boot did not ask to hear about a resume');
            resume();
            await settle();
        },
        shotState(state, id) {
            const socket = createSocket.latest(WS_CHANNELS.shotState.path);
            socket.emit('open');
            socket.emit('message', { data: shotStateFrame(state, id) });
        },
        shotStateLost() {
            createSocket.latest(WS_CHANNELS.shotState.path).emit('close');
        },
        hasResumeWatch: () => resume !== null,
    };
}

const OLD = shotRow('shot-old', '2026-09-09T07:00:00.000Z');
const MISSED = shotRow('shot-missed', '2026-09-09T08:00:00.000Z');

describe('a shot that finished while the skin was away reaches the list', () => {
    test('after the link comes back, a newer shot on the server is read into the list', async () => {
        const h = await harness([OLD]);
        assert.deepEqual(h.held(), ['shot-old']);

        h.server.shots = [MISSED, OLD];
        await h.relink();

        assert.equal(h.server.latestReads, 1, 'the newest shot was not asked for after the relink');
        assert.deepEqual(h.held(), ['shot-missed', 'shot-old'], 'the missed shot is not in the list');
        assert.ok(h.boot.shotHistory.recordOf('shot-missed'), 'its record was not read for the band');
        h.boot.destroy();
    });

    test('when the page comes back into view, a newer shot is read into the list', async () => {
        const h = await harness([OLD]);
        h.server.shots = [MISSED, OLD];
        await h.resume();
        assert.deepEqual(h.held(), ['shot-missed', 'shot-old']);
        h.boot.destroy();
    });

    test('the list is not read again when the newest shot is the one it holds', async () => {
        const h = await harness([OLD]);
        const before = h.server.pageReads;
        await h.resume();
        assert.equal(h.server.latestReads, 1);
        assert.equal(h.server.pageReads, before, 'a probe that found nothing new re-read the list');
        h.boot.destroy();
    });

    test('a shot that is pouring owns its own refresh, so the probe leaves the list alone', async () => {
        const h = await harness([OLD]);
        h.shotState('pouring', 'shot-live');
        h.server.shots = [MISSED, OLD];
        const before = h.server.pageReads;
        await h.resume();
        assert.equal(h.server.pageReads, before);
        h.boot.destroy();
    });

    test('a pour seen before the link dropped does not hold back the probe after it', async () => {
        const h = await harness([OLD]);
        h.shotState('pouring', 'shot-missed');
        h.shotStateLost();
        h.server.shots = [MISSED, OLD];
        await h.relink();
        assert.deepEqual(h.held(), ['shot-missed', 'shot-old'], 'a stale pour value skipped the probe');
        h.boot.destroy();
    });

    test('a probe that got no answer does not hold back the next one', async () => {
        const h = await harness([OLD]);
        h.server.down = true;
        await h.resume();
        h.later(1000);
        h.server.down = false;
        h.server.shots = [MISSED, OLD];
        await h.resume();
        assert.deepEqual(h.held(), ['shot-missed', 'shot-old'], 'the failed probe spent the interval');
        h.boot.destroy();
    });

    test('while a finished shot is being collected, the probe leaves the list to that read', async () => {
        let release = null;
        const gate = new Promise((done) => { release = done; });
        const h = await harness([OLD], { wait: () => gate });
        h.shotState('finished', 'shot-missed');
        await settle();
        const before = h.server.pageReads;
        h.server.shots = [MISSED, OLD];
        await h.resume();
        assert.equal(h.server.pageReads, before, 'the probe read the list beside the collector');
        release();
        await settle();
        assert.deepEqual(h.held(), ['shot-missed', 'shot-old']);
        h.boot.destroy();
    });

    test('a burst of resumes costs one probe in the interval, and a later one probes again', async () => {
        const h = await harness([OLD]);
        await h.resume();
        await h.resume();
        await h.relink();
        assert.equal(h.server.latestReads, 1, 'probes were not held to one per interval');
        h.later(MISSED_SHOT_INTERVAL_MS);
        await h.resume();
        assert.equal(h.server.latestReads, 2);
        h.boot.destroy();
    });

    test('a wall clock that steps back does not hold back the probe after the interval', async () => {
        const clocks = steppedClocks();
        let h = null;
        try {
            h = await harness([OLD], { realClocks: true });
            await h.resume();
            assert.equal(h.server.latestReads, 1);
            clocks.advance(MISSED_SHOT_INTERVAL_MS);
            clocks.stepWall(-3000);
            await h.resume();
            assert.equal(h.server.latestReads, 2, 'the probe was held back by a wall clock step');
        } finally {
            h?.boot.destroy();
            clocks.restore();
        }
    });

    test('a list read that failed is read again once the newest shot answers', async () => {
        const h = await harness([]);
        h.server.down = true;
        await h.boot.shotHistory.readPage({ limit: 25, offset: 0 });
        assert.equal(h.boot.shotHistory.get().status, 'failed');
        h.server.down = false;
        h.server.shots = [MISSED];
        await h.resume();
        assert.deepEqual(h.held(), ['shot-missed']);
        h.boot.destroy();
    });

    test('an app with no shot at all answers null, and nothing is read', async () => {
        const h = await harness([]);
        const before = h.server.pageReads;
        await h.resume();
        assert.equal(h.server.latestReads, 1);
        assert.equal(h.server.pageReads, before);
        h.boot.destroy();
    });

    test('the resume watch ends with the boot', async () => {
        const h = await harness([OLD]);
        assert.equal(h.hasResumeWatch(), true);
        h.boot.destroy();
        assert.equal(h.hasResumeWatch(), false);
    });
});

describe('the page visibility is the resume signal', () => {
    test('only a change to visible resumes, and the watch can be removed', () => {
        const listeners = new Set();
        const doc = {
            visibilityState: 'hidden',
            addEventListener(type, fn) { if (type === 'visibilitychange') listeners.add(fn); },
            removeEventListener(type, fn) { if (type === 'visibilitychange') listeners.delete(fn); },
        };
        let resumed = 0;
        const off = visibilityResume({ document: doc })(() => { resumed += 1; });
        for (const fn of listeners) fn();
        assert.equal(resumed, 0, 'a change to hidden resumed');
        doc.visibilityState = 'visible';
        for (const fn of listeners) fn();
        assert.equal(resumed, 1);
        off();
        assert.equal(listeners.size, 0);
    });

    test('a window with no document gives no watch', () => {
        assert.equal(visibilityResume({}), null);
    });
});
