import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    WAKE_CHOICE,
    WAKE_CLAIM_FRESH_MS,
    WAKE_CLAIM_SETTLE_MS,
    WAKE_EDGE,
    WAKE_LOAD_ATTEMPTS,
    WAKE_READINESS,
    WAKE_RETRY_DELAYS_MS,
    WAKE_SETTLE_LIMIT_MS,
    claimIsMine,
    shouldApplyWakeProfile,
    sleepEdge,
    sleepMarkOf,
    wakeChoice,
    wakeProfileOptions,
    wakeReadiness,
    workflowHoldsRecord,
} from '../src/lib/wake-profile.js';
import {
    WAKE_CLAIM_KEY,
    WAKE_MARK_KEY,
    WAKE_PROFILE_KEY,
    WAKE_SKIP,
    WAKE_STATUS,
    createWakeProfileStore,
} from '../src/stores/wake-profile-store.js';
import { createProfileLibraryStore } from '../src/stores/profile-library-store.js';
import { createProfileArmStore } from '../src/stores/profile-arm-store.js';
import { createWorkflowStore } from '../src/stores/workflow-store.js';
import { createSettingsStore } from '../src/stores/settings-store.js';
import { createStorageRouter } from '../src/lib/storage-router.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS, STORAGE_ROUTES, SCOPES } from '../src/lib/storage-routes.js';
import { CAPABILITY } from '../src/stores/capabilities-store.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const FIXTURE = JSON.parse(readFileSync(
    path.join(REPO, 'tools/rea-fixtures/api__v1__profiles~includeHidden=true.json'), 'utf8',
));
const WORKFLOW = JSON.parse(readFileSync(
    path.join(REPO, 'tools/rea-fixtures/api__v1__workflow.json'), 'utf8',
));

const LISTABLE = FIXTURE.filter((r) => r.visibility !== 'hidden' && r.visibility !== 'deleted');
const HIDDEN = FIXTURE.find((r) => r.visibility === 'hidden');
const titled = LISTABLE.filter((r) => typeof r.profile?.title === 'string' && r.profile.title !== WORKFLOW.profile.title);
const WAKE = Object.freeze({
    ...titled[0],
    metadata: { ...(titled[0].metadata ?? {}), targetDoseWeight: 19.5, targetYield: 41, grinderSetting: '7' },
});
const OTHER = titled[1];

const a = { title: 'Alpha', target_weight: 36, tank_temperature: 0, steps: [{ name: 'fill', temperature: 90, limiter: null }] };
const b = { title: 'Beta', target_weight: 40, tank_temperature: 0, steps: [{ name: 'bloom', temperature: 92, limiter: null }] };

describe('the wake rules', () => {
    test('a sleep and a wake are edges between settled states', () => {
        assert.equal(sleepEdge('idle', 'sleeping'), WAKE_EDGE.SLEEP);
        assert.equal(sleepEdge('sleeping', 'sleeping'), null);
        assert.equal(sleepEdge('sleeping', 'idle'), WAKE_EDGE.WAKE);
        assert.equal(sleepEdge('sleeping', 'booting'), WAKE_EDGE.WAKE);
        assert.equal(sleepEdge(null, 'sleeping'), WAKE_EDGE.SLEEP);
        assert.equal(sleepEdge(null, 'idle'), null);
    });

    test('an error frame or a frame with no state is not an edge', () => {
        assert.equal(sleepEdge('sleeping', 'error'), null);
        assert.equal(sleepEdge('sleeping', undefined), null);
        assert.equal(sleepEdge('sleeping', 'notAState'), null);
        assert.equal(sleepEdge('idle', 'error'), null);
    });

    test('the profile identity ignores the yield and the step temperatures', () => {
        assert.equal(sleepMarkOf({ profile: { ...a, target_weight: 50 } }), sleepMarkOf({ profile: a }));
        assert.equal(sleepMarkOf({ profile: { ...a, steps: [{ ...a.steps[0], temperature: 70 }] } }), sleepMarkOf({ profile: a }));
        assert.notEqual(sleepMarkOf({ profile: a }), sleepMarkOf({ profile: b }));
        assert.equal(sleepMarkOf({ profile: null }), null);
    });

    test('a zero limiter and no limiter are the same profile', () => {
        const zero = { ...a, steps: [{ ...a.steps[0], limiter: { value: 0, range: 0.6 } }] };
        assert.equal(sleepMarkOf({ profile: zero }), sleepMarkOf({ profile: a }));
        const real = { ...a, steps: [{ ...a.steps[0], limiter: { value: 6, range: 3 } }] };
        assert.notEqual(sleepMarkOf({ profile: real }), sleepMarkOf({ profile: a }));
    });

    test('the load applies only when the workflow holds the profile it held at sleep', () => {
        const mark = sleepMarkOf({ profile: a });
        assert.equal(shouldApplyWakeProfile(mark, { profile: a }), true);
        assert.equal(shouldApplyWakeProfile(mark, { profile: { ...a, target_weight: 44 } }), true);
        assert.equal(shouldApplyWakeProfile(mark, { profile: b }), false);
    });

    test('with no mark or no readable workflow the load applies', () => {
        assert.equal(shouldApplyWakeProfile(null, { profile: b }), true);
        assert.equal(shouldApplyWakeProfile(sleepMarkOf({ profile: a }), null), true);
        assert.equal(sleepMarkOf(null), null);
    });

    test('the choice is off, ready, missing or unknown', () => {
        assert.equal(wakeChoice(null, FIXTURE).status, WAKE_CHOICE.OFF);
        assert.equal(wakeChoice('', FIXTURE).status, WAKE_CHOICE.OFF);
        assert.equal(wakeChoice(WAKE.id, FIXTURE).status, WAKE_CHOICE.READY);
        assert.equal(wakeChoice('profile:gone', FIXTURE).status, WAKE_CHOICE.MISSING);
        assert.equal(wakeChoice(HIDDEN.id, FIXTURE).status, WAKE_CHOICE.MISSING);
        assert.equal(wakeChoice(WAKE.id, [{ ...WAKE, visibility: 'deleted' }]).status, WAKE_CHOICE.MISSING);
        assert.equal(wakeChoice(WAKE.id, null, { listed: false }).status, WAKE_CHOICE.UNKNOWN);
    });

    test('a load waits through booting, stops for use, and starts at rest', () => {
        assert.equal(wakeReadiness('idle'), WAKE_READINESS.READY);
        assert.equal(wakeReadiness('schedIdle'), WAKE_READINESS.READY);
        assert.equal(wakeReadiness('heating'), WAKE_READINESS.READY);
        assert.equal(wakeReadiness('booting'), WAKE_READINESS.WAIT);
        assert.equal(wakeReadiness(null), WAKE_READINESS.WAIT);
        assert.equal(wakeReadiness('espresso'), WAKE_READINESS.IN_USE);
        assert.equal(wakeReadiness('steam'), WAKE_READINESS.IN_USE);
        assert.equal(wakeReadiness('descaling'), WAKE_READINESS.IN_USE);
        assert.equal(wakeReadiness('sleeping'), WAKE_READINESS.ASLEEP);
    });

    test('a fresh claim by another page wins; an old or absent one does not', () => {
        assert.equal(claimIsMine(undefined, 'p1', 1000), true);
        assert.equal(claimIsMine({ page: 'p1', at: 900 }, 'p1', 1000), true);
        assert.equal(claimIsMine({ page: 'p2', at: 900 }, 'p1', 1000), false);
        assert.equal(claimIsMine({ page: 'p2', at: 0 }, 'p1', WAKE_CLAIM_FRESH_MS + 1), true);
    });

    test('the options are the listable records, sorted by title', () => {
        const options = wakeProfileOptions(LISTABLE);
        assert.equal(options.length, LISTABLE.length);
        const labels = options.map((o) => o.label);
        assert.deepEqual(labels, [...labels].sort((x, y) => x.localeCompare(y)));
        assert.deepEqual(wakeProfileOptions(null), []);
    });

    test('the workflow holds a record when its title is the record title', () => {
        assert.equal(workflowHoldsRecord({ profile: { title: WAKE.profile.title } }, WAKE), true);
        assert.equal(workflowHoldsRecord({ profile: { title: 'Else' } }, WAKE), false);
        assert.equal(workflowHoldsRecord(null, WAKE), false);
    });

    test('the choice, the claim and the sleep mark are machine-scoped', () => {
        for (const key of [WAKE_PROFILE_KEY, WAKE_CLAIM_KEY, WAKE_MARK_KEY]) {
            assert.equal(STORAGE_ROUTES[key].layer, LAYERS.kv, key);
            assert.equal(STORAGE_ROUTES[key].scope, SCOPES.machine, key);
        }
    });
});

/** Virtual time. `advance` runs each due timer and lets the promises behind it settle. */
function fakeClock() {
    let at = 1_000_000;
    let seq = 0;
    const timers = new Map();
    const flush = async () => {
        for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve));
    };
    return {
        now: () => at,
        later(fn, ms) {
            const id = ++seq;
            timers.set(id, { due: at + ms, fn });
            return () => timers.delete(id);
        },
        pending: () => timers.size,
        flush,
        async advance(ms) {
            const end = at + ms;
            await flush();
            for (;;) {
                const next = [...timers.entries()].filter(([, t]) => t.due <= end)
                    .sort((x, y) => x[1].due - y[1].due)[0];
                if (!next) break;
                timers.delete(next[0]);
                at = next[1].due;
                next[1].fn();
                await flush();
            }
            at = end;
            await flush();
        },
    };
}

/** One Decaid: the records, the workflow, the KV store, and every write it was sent. */
function fakeDecaid({ records = FIXTURE.map((r) => (r.id === WAKE.id ? WAKE : r)), armAnswer = null } = {}) {
    const server = {
        records,
        workflow: structuredClone(WORKFLOW),
        kv: createMemoryBackend(),
        writes: [],
        armAnswer,
    };
    server.transport = () => ({
        request: async (p, options = {}) => {
            const method = options.method ?? 'GET';
            if (method === 'GET' && p === '/profiles') return ok(server.records);
            if (method === 'GET' && p === '/workflow') return ok(structuredClone(server.workflow));
            if (method === 'POST' && p === '/machine/profile') {
                server.writes.push({ route: 'postMachineProfile', body: options.body });
                const scripted = typeof server.armAnswer === 'function' ? server.armAnswer() : server.armAnswer;
                if (scripted) return scripted;
                return ok(null);
            }
            if (method === 'PUT' && p === '/workflow') {
                server.writes.push({ route: 'putWorkflow', body: options.body });
                const body = options.body ?? {};
                server.workflow = {
                    ...server.workflow,
                    ...(body.profile ? { profile: body.profile } : null),
                    context: { ...server.workflow.context, ...(body.context ?? {}) },
                };
                return ok(structuredClone(server.workflow));
            }
            return { ok: false, kind: 'http', status: 404, message: `no route ${method} ${p}`, problem: null };
        },
    });
    server.loads = () => server.writes.filter((w) => w.route === 'putWorkflow').length;
    return server;
}

const ok = (data) => ({ ok: true, status: 200, data, notModified: false });

function machineFeed() {
    const listeners = new Set();
    let last = null;
    return {
        subscribe(listener) {
            listeners.add(listener);
            if (last) listener(last);
            return () => listeners.delete(listener);
        },
        emit(state) {
            last = { status: 'live', value: { state } };
            for (const listener of listeners) listener(last);
        },
        lost() {
            last = { status: 'stale', value: undefined };
            for (const listener of listeners) listener(last);
        },
        closed() {
            last = { ...last, status: 'stale', staleLatched: true, sourceOpen: false };
            for (const listener of listeners) listener(last);
        },
        unavailable() {
            last = { ...last, status: 'unavailable', sourceOpen: false };
            for (const listener of listeners) listener(last);
        },
    };
}

/** One page of Decal on the shared Decaid: its own stores, the shared KV. */
function page(server, clock, { feed = machineFeed(), session = createMemoryBackend(), id = 'page-a', offers = { wakeSchedule: true } } = {}) {
    const transport = server.transport();
    const storage = createStorageRouter({
        backends: {
            [LAYERS.kv]: server.kv,
            [LAYERS.kvNumpad]: createMemoryBackend(),
            [LAYERS.local]: createMemoryBackend(),
            [LAYERS.session]: session,
        },
    });
    const workflow = createWorkflowStore({ transport });
    const arm = createProfileArmStore({ transport });
    const library = createProfileLibraryStore({ transport, storage, arm, workflow });
    const capabilities = {
        capability: (name) => (offers[name] ? CAPABILITY.PRESENT : CAPABILITY.ABSENT),
    };
    const settings = createSettingsStore({ storage, capabilities });
    const wake = createWakeProfileStore({
        machine: feed, settings, storage, library, workflow, now: clock.now, later: clock.later, pageId: id,
    });
    wake.start();
    return { feed, storage, workflow, arm, library, settings, wake, session, offers };
}

async function choose(p, id) {
    const stored = await p.settings.set(WAKE_PROFILE_KEY, id);
    assert.equal(stored.ok, true);
}

/** Awake, then asleep, with the sleep mark taken. */
async function asleep(p, clock) {
    p.feed.emit('idle');
    p.feed.emit('sleeping');
    await clock.flush();
}

const WAKE_SETTLED_MS = WAKE_CLAIM_SETTLE_MS + 10;

describe('loading the wake profile', () => {
    test('off by default: a wake writes nothing', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        assert.equal(p.settings.value(WAKE_PROFILE_KEY), undefined);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().status, WAKE_STATUS.IDLE);
    });

    test('a wake loads the chosen profile once, with its saved numbers', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);

        const routes = server.writes.map((w) => w.route);
        assert.deepEqual(routes, ['postMachineProfile', 'putWorkflow']);
        const put = server.writes[1].body;
        assert.equal(put.profile.title, WAKE.profile.title);
        assert.deepEqual(put.context, { targetDoseWeight: 19.5, targetYield: 41, grinderSetting: '7' });
        assert.equal(put.profile.target_weight, 41);
        assert.equal(p.wake.get().status, WAKE_STATUS.LOADED);
        assert.equal(p.wake.get().attempts, 1);

        p.feed.emit('heating');
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(server.loads(), 1, 'more frames of the same wake load nothing more');
    });

    test('a profile chosen while the machine slept is kept', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().status, WAKE_STATUS.SKIPPED);
        assert.equal(p.wake.get().reason, WAKE_SKIP.CHOSEN_WHILE_ASLEEP);
    });

    test('a yield or brew temperature changed while asleep is not a new profile', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        const profile = structuredClone(server.workflow.profile);
        profile.target_weight = 44;
        profile.steps = profile.steps.map((step) => ({ ...step, temperature: step.temperature + 2 }));
        server.workflow = { ...server.workflow, profile };
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1);
    });

    test('a failed load is tried again, at most three times, then a note is due', async () => {
        const clock = fakeClock();
        const server = fakeDecaid({ armAnswer: { ok: false, kind: 'http', status: 500, message: 'boom', problem: null } });
        server.transport = ((make) => () => {
            const inner = make();
            return {
                request: async (p, options = {}) => {
                    if ((options.method ?? 'GET') === 'PUT' && p === '/workflow') {
                        server.writes.push({ route: 'putWorkflow', body: options.body });
                        return { ok: false, kind: 'http', status: 500, message: 'boom', problem: null };
                    }
                    return inner.request(p, options);
                },
            };
        })(server.transport);
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1);
        assert.equal(p.wake.get().status, WAKE_STATUS.LOADING);

        await clock.advance(WAKE_RETRY_DELAYS_MS[0]);
        assert.equal(server.loads(), 2);
        await clock.advance(WAKE_RETRY_DELAYS_MS[1]);
        assert.equal(server.loads(), WAKE_LOAD_ATTEMPTS);
        assert.equal(p.wake.get().status, WAKE_STATUS.FAILED);
        assert.equal(p.wake.failure().title, WAKE.profile.title);

        await clock.advance(10 * 60 * 1000);
        assert.equal(server.loads(), WAKE_LOAD_ATTEMPTS, 'no retry after the last attempt');
        assert.equal(clock.pending(), 0, 'no timer is left behind');

        p.wake.clearFailure();
        assert.equal(p.wake.failure(), null);
    });

    test('a load that fails and then works ends loaded', async () => {
        const clock = fakeClock();
        let left = 1;
        const server = fakeDecaid({
            armAnswer: () => (left-- > 0 ? { ok: false, kind: 'timeout', status: null, message: 'slow', problem: null } : null),
        });
        server.transport = ((make) => () => {
            const inner = make();
            let failPut = true;
            return {
                request: async (p, options = {}) => {
                    if ((options.method ?? 'GET') === 'PUT' && p === '/workflow' && failPut) {
                        failPut = false;
                        server.writes.push({ route: 'putWorkflow', body: options.body });
                        return { ok: false, kind: 'timeout', status: null, message: 'slow', problem: null };
                    }
                    return inner.request(p, options);
                },
            };
        })(server.transport);
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS + WAKE_RETRY_DELAYS_MS[0]);
        assert.equal(p.wake.get().status, WAKE_STATUS.LOADED);
        assert.equal(p.wake.get().attempts, 2);
        assert.equal(server.workflow.profile.title, WAKE.profile.title);
    });

    test('a refused profile is not tried again', async () => {
        const clock = fakeClock();
        const server = fakeDecaid({
            armAnswer: { ok: false, kind: 'http', status: 400, message: 'no', problem: { error: 'Unsupported profile', message: 'no' } },
        });
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(server.writes.filter((w) => w.route === 'postMachineProfile').length, 1);
        assert.equal(p.wake.get().status, WAKE_STATUS.FAILED);
    });

    test('a missing or retired profile is not loaded, and the state says missing', async () => {
        for (const id of ['profile:gone', HIDDEN.id]) {
            const clock = fakeClock();
            const server = fakeDecaid();
            const p = page(server, clock);
            await choose(p, id);
            await asleep(p, clock);
            p.feed.emit('idle');
            await clock.advance(WAKE_SETTLE_LIMIT_MS);
            assert.deepEqual(server.writes, [], id);
            assert.equal(p.wake.get().status, WAKE_STATUS.MISSING, id);
        }
    });

    test('a wake waits through booting and loads at rest', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('booting');
        await clock.advance(30000);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().status, WAKE_STATUS.WAITING);
        p.feed.emit('heating');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1);
    });

    test('a wake profile turned off while the machine boots is not loaded', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('booting');
        await clock.advance(30000);
        const removed = await p.settings.remove(WAKE_PROFILE_KEY);
        assert.equal(removed.ok, true);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().reason, WAKE_SKIP.TURNED_OFF);
    });

    test('a wake profile changed while the machine boots loads the new choice', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        const other = server.records.find((r) => r.visibility === 'visible' && r.id !== WAKE.id
            && r.profile.title !== WAKE.profile.title && r.profile.title !== WORKFLOW.profile.title);
        assert.ok(other, 'the fixture has a second visible profile');
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('booting');
        await clock.advance(30000);
        await choose(p, other.id);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(server.loads(), 1);
        assert.equal(server.workflow.profile.title, other.profile.title);
        assert.equal(p.wake.get().profileId, other.id);
    });

    test('a machine that does not offer wake settings loads no stored wake profile', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.offers.wakeSchedule = false;
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().reason, WAKE_SKIP.NOT_OFFERED);
    });

    test('a wake straight into use loads nothing', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('booting');
        p.feed.emit('espresso');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().reason, WAKE_SKIP.IN_USE);
    });

    test('a machine that goes back to sleep before the load gets none', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.flush();
        p.feed.emit('sleeping');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
    });

    test('a machine that never comes to rest gets no load', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('booting');
        await clock.advance(WAKE_SETTLE_LIMIT_MS + 1);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().reason, WAKE_SKIP.NEVER_AT_REST);
    });

    test('a wake seen across frames with no state still loads', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.lost();
        p.feed.emit('error');
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1);
    });

    for (const how of ['closed', 'unavailable']) {
        test(`a link that comes back ${how} with the machine at rest loads nothing`, async () => {
            const clock = fakeClock();
            const server = fakeDecaid();
            const p = page(server, clock);
            await choose(p, WAKE.id);
            await asleep(p, clock);
            p.feed[how]();
            await clock.flush();
            p.feed.emit('idle');
            await clock.advance(WAKE_SETTLE_LIMIT_MS);
            assert.deepEqual(server.writes, []);
            assert.equal(p.wake.get().status, WAKE_STATUS.IDLE);
        });
    }

    test('a link that comes back with the machine asleep still loads on the next wake', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.closed();
        await clock.flush();
        p.feed.emit('sleeping');
        await clock.flush();
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1);
        assert.equal(p.wake.get().status, WAKE_STATUS.LOADED);
    });

    test('a machine change makes the next frame no wake', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.wake.forget();
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().status, WAKE_STATUS.IDLE);
    });

    test('a machine change does not reuse the sleep mark of the machine before it', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        const before = await p.storage.get(WAKE_MARK_KEY);
        assert.notEqual(before ?? null, null);
        p.wake.forget();

        server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
        p.feed.emit('sleeping');
        await clock.flush();
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1, 'the next machine is judged by its own workflow');
    });

    test('a machine change sends nothing to the store until the next machine sleeps', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        const before = await p.storage.get(WAKE_MARK_KEY);
        p.wake.forget();
        await clock.flush();
        assert.equal(await p.storage.get(WAKE_MARK_KEY), before);
        p.feed.emit('idle');
        await clock.flush();
        assert.equal(await p.storage.get(WAKE_MARK_KEY), before);
    });

    test('a machine change stops a wake load that waits for rest', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('heating');
        await clock.flush();
        assert.equal(p.wake.get().status, WAKE_STATUS.WAITING);
        p.wake.forget();
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(p.wake.get().status, WAKE_STATUS.IDLE);
        assert.equal(clock.pending(), 0);
    });

    test('a page started while the machine sleeps keeps the mark from before its reload', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const session = createMemoryBackend();
        const first = page(server, clock, { session });
        await choose(first, WAKE.id);
        await asleep(first, clock);
        first.wake.stop();

        server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
        const again = page(server, clock, { session });
        again.feed.emit('sleeping');
        await clock.flush();
        again.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, [], 'the profile chosen before the reload is kept');
        assert.equal(again.wake.get().reason, WAKE_SKIP.CHOSEN_WHILE_ASLEEP);
    });

    test('a stopped store loads nothing', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.flush();
        p.wake.stop();
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(clock.pending(), 0);
    });
});

describe('the sleep mark across pages', () => {
    test('a page opened during sleep keeps a profile chosen after another page saw the sleep', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const first = page(server, clock, { id: 'page-a' });
        await choose(first, WAKE.id);
        await asleep(first, clock);
        server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
        first.wake.stop();

        const later = page(server, clock, { id: 'page-b' });
        later.feed.emit('sleeping');
        await clock.flush();
        later.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, []);
        assert.equal(later.wake.get().status, WAKE_STATUS.SKIPPED);
        assert.equal(later.wake.get().reason, WAKE_SKIP.CHOSEN_WHILE_ASLEEP);
    });

    for (const order of ['the page that saw the sleep wakes first', 'the page opened during sleep wakes first']) {
        test(`two pages keep a profile chosen during sleep, when ${order}`, async () => {
            const clock = fakeClock();
            const server = fakeDecaid();
            const saw = page(server, clock, { id: 'page-a' });
            await choose(saw, WAKE.id);
            await asleep(saw, clock);
            server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
            const opened = page(server, clock, { id: 'page-b' });
            opened.feed.emit('sleeping');
            await clock.flush();

            const [first, second] = order.startsWith('the page that saw') ? [saw, opened] : [opened, saw];
            first.feed.emit('idle');
            await clock.flush();
            second.feed.emit('idle');
            await clock.advance(WAKE_SETTLE_LIMIT_MS);

            assert.deepEqual(server.writes, []);
            assert.equal(server.workflow.profile.title, OTHER.profile.title);
            const reasons = [saw, opened].map((p) => p.wake.get().reason);
            for (const p of [saw, opened]) assert.equal(p.wake.get().status, WAKE_STATUS.SKIPPED);
            assert.ok(reasons.includes(WAKE_SKIP.CHOSEN_WHILE_ASLEEP), reasons.join(', '));
            for (const reason of reasons) {
                assert.ok([WAKE_SKIP.CHOSEN_WHILE_ASLEEP, WAKE_SKIP.OTHER_PAGE].includes(reason), reason);
            }
        });
    }

    test('a page opened during sleep with no stored mark does not store one', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        p.feed.emit('sleeping');
        await clock.advance(1000);
        assert.equal(await server.kv.get(WAKE_MARK_KEY), undefined);
    });

    test('the page that sees the sleep stores the mark, and the wake decision clears it', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        assert.equal(await server.kv.get(WAKE_MARK_KEY), sleepMarkOf(WORKFLOW));
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        assert.equal(server.loads(), 1);
        assert.equal(await server.kv.get(WAKE_MARK_KEY), undefined);
    });

    for (const how of ['no wake profile is set', 'the machine wakes straight into use']) {
        test(`a wake that loads nothing because ${how} still clears the stored mark`, async () => {
            const clock = fakeClock();
            const server = fakeDecaid();
            const first = page(server, clock, { id: 'page-a' });
            if (how.startsWith('no wake')) {
                await asleep(first, clock);
                first.feed.emit('idle');
            } else {
                await choose(first, WAKE.id);
                await asleep(first, clock);
                first.feed.emit('espresso');
            }
            await clock.advance(WAKE_SETTLE_LIMIT_MS);
            assert.deepEqual(server.writes, []);
            assert.equal(await server.kv.get(WAKE_MARK_KEY), undefined);
            first.wake.stop();

            server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
            const later = page(server, clock, { id: 'page-b' });
            await choose(later, WAKE.id);
            later.feed.emit('sleeping');
            await clock.flush();
            later.feed.emit('idle');
            await clock.advance(WAKE_SETTLE_LIMIT_MS);
            assert.equal(server.loads(), 1, 'a mark from an earlier sleep does not stop this load');
            assert.equal(later.wake.get().status, WAKE_STATUS.LOADED);
        });
    }

    test('a sleep during a slow mark read at wake keeps the new mark', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const shared = server.kv;
        let hold = null;
        let failMark = false;
        server.kv = {
            ...shared,
            get(key) {
                if (key === WAKE_MARK_KEY && failMark) throw new Error('link lost');
                if (key === WAKE_MARK_KEY && hold) return hold.then(() => shared.get(key));
                return shared.get(key);
            },
            set: (key, value) => shared.set(key, value),
            remove: (key) => shared.remove(key),
        };
        let release = null;
        hold = new Promise((resolve) => { release = resolve; });
        const p = page(server, clock);
        await choose(p, WAKE.id);
        p.feed.emit('sleeping');
        await clock.flush();
        p.feed.emit('idle');
        await clock.flush();
        p.feed.emit('sleeping');
        await clock.flush();
        hold = null;
        release();
        await clock.advance(1000);

        server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
        failMark = true;
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes, [], 'the mark taken at the second sleep still decides');
        assert.equal(p.wake.get().reason, WAKE_SKIP.CHOSEN_WHILE_ASLEEP);
    });

    test('a sleep while the wake waits on the claim read keeps the new mark', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const shared = server.kv;
        let hold = null;
        server.kv = {
            ...shared,
            get(key) {
                if (key === WAKE_CLAIM_KEY && hold) return hold.then(() => shared.get(key));
                return shared.get(key);
            },
            set: (key, value) => shared.set(key, value),
            remove: (key) => shared.remove(key),
        };
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        let release = null;
        hold = new Promise((resolve) => { release = resolve; });
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLED_MS);
        p.feed.emit('sleeping');
        await clock.advance(1000);
        assert.equal(await shared.get(WAKE_MARK_KEY), sleepMarkOf(WORKFLOW));
        hold = null;
        release();
        await clock.advance(1000);
        assert.equal(await shared.get(WAKE_MARK_KEY), sleepMarkOf(WORKFLOW), 'the old wake does not clear the new mark');
        assert.equal(server.loads(), 0);
    });

    for (const [order, kept] of [['the page opened first', true], ['the page opened later', false]]) {
        test(`with no page that saw the sleep, a choice made during sleep is ${kept ? 'kept' : 'replaced'} when ${order} wins the wake claim`, async () => {
            const clock = fakeClock();
            const server = fakeDecaid();
            const early = page(server, clock, { id: 'page-a' });
            await choose(early, WAKE.id);
            early.feed.emit('sleeping');
            await clock.flush();
            server.workflow = { ...server.workflow, profile: structuredClone(OTHER.profile) };
            const late = page(server, clock, { id: 'page-b' });
            late.feed.emit('sleeping');
            await clock.flush();

            const [first, second] = kept ? [early, late] : [late, early];
            first.feed.emit('idle');
            await clock.flush();
            second.feed.emit('idle');
            await clock.advance(WAKE_SETTLE_LIMIT_MS);

            assert.equal(first.wake.get().status, kept ? WAKE_STATUS.SKIPPED : WAKE_STATUS.LOADED);
            assert.equal(second.wake.get().status, WAKE_STATUS.SKIPPED);
            assert.equal(second.wake.get().reason, WAKE_SKIP.OTHER_PAGE);
            if (kept) {
                assert.equal(first.wake.get().reason, WAKE_SKIP.CHOSEN_WHILE_ASLEEP);
                assert.deepEqual(server.writes, []);
                assert.equal(server.workflow.profile.title, OTHER.profile.title);
            } else {
                assert.equal(server.loads(), 1);
                assert.equal(server.workflow.profile.title, WAKE.profile.title);
            }
        });
    }
});

describe('a wake load that half fails', () => {
    test('a workflow that took the profile ends the load, and the machine is left to the undelivered note', async () => {
        const clock = fakeClock();
        const server = fakeDecaid({ armAnswer: { ok: false, kind: 'http', status: 500, message: 'boom', problem: null } });
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes.map((w) => w.route), ['postMachineProfile', 'putWorkflow']);
        assert.equal(server.workflow.profile.title, WAKE.profile.title);
        assert.equal(p.wake.get().status, WAKE_STATUS.UNDELIVERED);
        assert.equal(p.wake.failure(), null, 'no wake note hides the undelivered note');
        assert.equal(p.arm.get().status, 'failed', 'the arm store holds the failed send for the Live note');
    });

    test('a profile that reached the machine but not the workflow is tried again, and the note says so', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const before = server.workflow.profile.title;
        server.transport = ((make) => () => {
            const inner = make();
            return {
                request: async (q, options = {}) => {
                    if ((options.method ?? 'GET') === 'PUT' && q === '/workflow') {
                        server.writes.push({ route: 'putWorkflow', body: options.body });
                        return { ok: false, kind: 'http', status: 500, message: 'boom', problem: null };
                    }
                    return inner.request(q, options);
                },
            };
        })(server.transport);
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.deepEqual(server.writes.map((w) => w.route), [
            'postMachineProfile', 'putWorkflow',
            'postMachineProfile', 'putWorkflow',
            'postMachineProfile', 'putWorkflow',
        ]);
        assert.equal(server.workflow.profile.title, before);
        assert.equal(p.wake.get().status, WAKE_STATUS.FAILED);
        assert.equal(p.wake.failure().reached, true);
    });

    test('a load that reached nothing says the machine keeps its profile', async () => {
        const clock = fakeClock();
        const server = fakeDecaid({ armAnswer: { ok: false, kind: 'http', status: 500, message: 'boom', problem: null } });
        server.transport = ((make) => () => {
            const inner = make();
            return {
                request: async (q, options = {}) => {
                    if ((options.method ?? 'GET') === 'PUT' && q === '/workflow') {
                        server.writes.push({ route: 'putWorkflow', body: options.body });
                        return { ok: false, kind: 'http', status: 500, message: 'boom', problem: null };
                    }
                    return inner.request(q, options);
                },
            };
        })(server.transport);
        const p = page(server, clock);
        await choose(p, WAKE.id);
        await asleep(p, clock);
        p.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(p.wake.get().status, WAKE_STATUS.FAILED);
        assert.equal(p.wake.failure().reached, false);
    });
});

describe('two pages on one machine', () => {
    test('both see the wake, and the profile is loaded once', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const one = page(server, clock, { id: 'page-1' });
        const two = page(server, clock, { id: 'page-2' });
        await choose(one, WAKE.id);
        await asleep(one, clock);
        await asleep(two, clock);
        one.feed.emit('idle');
        two.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(server.loads(), 1);
        const statuses = [one.wake.get(), two.wake.get()].map((s) => `${s.status}:${s.reason}`).sort();
        assert.deepEqual(statuses, ['loaded:null', `skipped:${WAKE_SKIP.OTHER_PAGE}`]);
    });

    test('a page that sees the wake while the other page still loads leaves the load to it', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        server.armAnswer = () => new Promise((resolve) => { clock.later(() => resolve(ok(null)), 5000); });
        const one = page(server, clock, { id: 'page-1' });
        const two = page(server, clock, { id: 'page-2' });
        await choose(one, WAKE.id);
        await asleep(one, clock);
        await asleep(two, clock);
        one.feed.emit('idle');
        await clock.advance(WAKE_CLAIM_SETTLE_MS + 500);
        two.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(server.loads(), 1);
        assert.equal(one.wake.get().status, WAKE_STATUS.LOADED);
        assert.equal(two.wake.get().reason, WAKE_SKIP.OTHER_PAGE);
    });

    test('a page that sees the wake late finds the profile loaded and keeps it', async () => {
        const clock = fakeClock();
        const server = fakeDecaid();
        const one = page(server, clock, { id: 'page-1' });
        const two = page(server, clock, { id: 'page-2' });
        await choose(one, WAKE.id);
        await asleep(one, clock);
        await asleep(two, clock);
        one.feed.emit('idle');
        await clock.advance(WAKE_CLAIM_FRESH_MS + 1000);
        assert.equal(server.loads(), 1);
        two.feed.emit('idle');
        await clock.advance(WAKE_SETTLE_LIMIT_MS);
        assert.equal(server.loads(), 1);
        assert.equal(two.wake.get().reason, WAKE_SKIP.CHOSEN_WHILE_ASLEEP);
    });
});
