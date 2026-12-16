/**
 * Loads the chosen wake profile once when the machine wakes.
 */

import { ARM_STATUS } from './profile-arm-store.js';
import { LIBRARY_STATUS } from './profile-library-store.js';
import { FEED_STATUS } from './feed-store.js';
import { createStore } from './store.js';
import { SURFACE } from './settings-store.js';
import {
    WAKE_CHOICE,
    WAKE_CLAIM_SETTLE_MS,
    WAKE_EDGE,
    WAKE_LOAD_ATTEMPTS,
    WAKE_READINESS,
    WAKE_SETTLE_LIMIT_MS,
    claimIsMine,
    retryDelayAfter,
    settledState,
    shouldApplyWakeProfile,
    sleepEdge,
    sleepMarkOf,
    wakeChoice,
    wakeClaim,
    wakeReadiness,
    workflowHoldsRecord,
} from '../lib/wake-profile.js';
import { profileTitleOf } from '../data/rea-profile.js';

export const WAKE_PROFILE_KEY = 'wakeProfileId';
export const WAKE_CLAIM_KEY = 'wakeProfileClaim';
export const WAKE_MARK_KEY = 'wakeSleepMark';

export const WAKE_STATUS = Object.freeze({
    IDLE: 'idle',
    WAITING: 'waiting',
    LOADING: 'loading',
    LOADED: 'loaded',
    UNDELIVERED: 'undelivered',
    SKIPPED: 'skipped',
    MISSING: 'missing',
    FAILED: 'failed',
});

export const WAKE_SKIP = Object.freeze({
    CHOSEN_WHILE_ASLEEP: 'chosenWhileAsleep',
    OTHER_PAGE: 'otherPage',
    IN_USE: 'inUse',
    ASLEEP: 'asleep',
    NEVER_AT_REST: 'neverAtRest',
    NOT_OFFERED: 'notOffered',
    TURNED_OFF: 'turnedOff',
});

const EMPTY_STATE = Object.freeze({
    status: WAKE_STATUS.IDLE,
    profileId: null,
    title: null,
    attempts: 0,
    reason: null,
    reached: false,
    at: null,
});

function newPageId() {
    const random = globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function'
        ? globalThis.crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    return `page-${random}`;
}

/**
 * @param {object} deps
 * @param {{subscribe: Function}} deps.machine   the machine snapshot feed
 * @param {object} deps.settings                 the settings store
 * @param {object} deps.storage                  the storage router
 * @param {object} deps.library                  the profile library store
 * @param {object} deps.workflow                 the workflow store
 * @param {Function} deps.later               schedules a call after a delay and returns its cancel
 */
export function createWakeProfileStore({
    machine,
    settings,
    storage,
    library,
    workflow,
    logger = null,
    now = () => Date.now(),
    later,
    pageId = newPageId(),
} = {}) {
    for (const [name, dep] of Object.entries({ machine, settings, storage, library, workflow, later })) {
        if (!dep) throw new Error(`createWakeProfileStore: ${name} must be injected`);
    }
    const log = logger && logger.scope ? logger.scope('wakeProfile') : logger;
    const say = (level, message) => { if (log && log[level]) log[level](message); };
    const store = createStore({ ...EMPTY_STATE }, { label: 'wakeProfile', logger: log });
    const publish = (fields) => store.set(Object.freeze({ ...EMPTY_STATE, ...fields, at: now() }));

    let lastSettled = null;
    let replaced = false;
    let current = null;
    let generation = 0;
    let mark;
    let stopped = false;
    let unwatch = null;
    const restWaiters = new Set();
    const timers = new Set();

    const wait = (ms) => new Promise((resolve) => {
        let cancel = null;
        const done = () => { timers.delete(cancel); resolve(); };
        cancel = later(done, ms);
        timers.add(cancel);
    });

    function waitForRest(limitMs) {
        const readiness = wakeReadiness(current);
        if (readiness !== WAKE_READINESS.WAIT) return Promise.resolve(readiness);
        return new Promise((resolve) => {
            let cancel = null;
            const waiter = (answer) => {
                restWaiters.delete(waiter);
                if (cancel) { timers.delete(cancel); cancel(); }
                resolve(answer);
            };
            restWaiters.add(waiter);
            cancel = later(() => waiter(null), limitMs);
            timers.add(cancel);
        });
    }

    function wakeWaiters() {
        const readiness = wakeReadiness(current);
        if (readiness === WAKE_READINESS.WAIT) return;
        for (const waiter of [...restWaiters]) waiter(readiness);
    }

    async function readMark() {
        try {
            const stored = await storage.get(WAKE_MARK_KEY);
            return typeof stored === 'string' && stored !== '' ? stored : null;
        } catch {
            return null;
        }
    }

    async function writeMark(value) {
        try {
            await storage.set(WAKE_MARK_KEY, value || null);
        } catch {
            say('warn', 'the sleep mark could not be stored');
        }
    }

    async function onSleep(firstFrame) {
        const token = ++generation;
        if (store.get().status === WAKE_STATUS.WAITING || store.get().status === WAKE_STATUS.LOADING) {
            publish({ ...store.get(), status: WAKE_STATUS.SKIPPED, reason: WAKE_SKIP.ASLEEP });
        }
        if (firstFrame) {
            const kept = await readMark();
            if (token !== generation) return;
            if (kept) {
                mark = kept;
                say('info', 'the page started with the machine asleep; the stored sleep mark is kept');
                return;
            }
        }
        let held = null;
        try {
            const state = await workflow.refresh();
            held = state && state.workflow ? state.workflow : null;
        } catch {
            held = null;
        }
        if (token !== generation) return;
        mark = sleepMarkOf(held);
        if (firstFrame) {
            say('info', 'no page stored a sleep mark; this page takes the workflow it finds and stores nothing');
            return;
        }
        await writeMark(mark);
    }

    async function onWake() {
        const token = ++generation;
        const taken = mark !== undefined ? mark : await readMark();
        if (token !== generation || stopped) return;
        mark = undefined;
        try {
            await runWake(token, taken ?? null);
        } finally {
            if (live(token)) await writeMark(null);
        }
    }

    const live = (token) => token === generation && !stopped;

    async function chosenId() {
        let answer = null;
        try {
            answer = await settings.load(WAKE_PROFILE_KEY);
        } catch {
            answer = null;
        }
        const value = answer && answer.value !== undefined ? answer.value : settings.value(WAKE_PROFILE_KEY);
        return typeof value === 'string' && value !== '' ? value : null;
    }

    function offered() {
        const verdict = typeof settings.gate === 'function' ? settings.gate(WAKE_PROFILE_KEY) : null;
        return verdict !== null && verdict.surface === SURFACE.SHOWN;
    }

    async function libraryRecords() {
        const held = library.get();
        if (held && held.status === LIBRARY_STATUS.READY) return held;
        try {
            await library.load();
        } catch {
            return null;
        }
        const after = library.get();
        return after && after.status === LIBRARY_STATUS.READY ? after : null;
    }

    async function claimed(token) {
        const before = await storage.get(WAKE_CLAIM_KEY);
        if (!live(token)) return false;
        if (!claimIsMine(before, pageId, now())) return false;
        const stored = await storage.set(WAKE_CLAIM_KEY, wakeClaim(pageId, now()));
        if (!stored) {
            say('warn', 'the wake claim could not be written; this page loads alone');
            return true;
        }
        await wait(WAKE_CLAIM_SETTLE_MS);
        if (!live(token)) return false;
        const claim = await storage.get(WAKE_CLAIM_KEY);
        return claimIsMine(claim, pageId, now());
    }

    function loadedOk(result, record) {
        if (!result || result.status !== ARM_STATUS.ARMED) return false;
        const state = workflow.get();
        if (!state || state.writeError) return false;
        return workflowHoldsRecord(state.workflow, record);
    }

    function workflowTook(result, record) {
        if (!result || result.status !== ARM_STATUS.FAILED) return false;
        const state = workflow.get();
        if (!state || state.writeError) return false;
        return workflowHoldsRecord(state.workflow, record);
    }

    async function runWake(token, taken) {
        const profileId = await chosenId();
        if (!live(token)) return;
        if (profileId === null) {
            say('info', 'the machine woke; no wake profile is set');
            publish({ status: WAKE_STATUS.IDLE });
            return;
        }
        if (!offered()) {
            say('info', 'the machine woke; it does not offer wake settings, so no wake profile is loaded');
            publish({ status: WAKE_STATUS.SKIPPED, profileId, reason: WAKE_SKIP.NOT_OFFERED });
            return;
        }
        publish({ status: WAKE_STATUS.WAITING, profileId });

        const rest = await waitForRest(WAKE_SETTLE_LIMIT_MS);
        if (!live(token)) return;
        if (rest !== WAKE_READINESS.READY) {
            const reason = rest === WAKE_READINESS.IN_USE ? WAKE_SKIP.IN_USE
                : rest === WAKE_READINESS.ASLEEP ? WAKE_SKIP.ASLEEP : WAKE_SKIP.NEVER_AT_REST;
            say('info', `the wake profile is not loaded: ${reason}`);
            publish({ status: WAKE_STATUS.SKIPPED, profileId, reason });
            return;
        }

        if (!(await claimed(token))) {
            if (!live(token)) return;
            say('info', 'another page loads the wake profile');
            publish({ status: WAKE_STATUS.SKIPPED, profileId, reason: WAKE_SKIP.OTHER_PAGE });
            return;
        }
        if (!live(token)) return;
        await loadClaimed(token, profileId, taken);
    }

    async function loadClaimed(token, firstId, taken) {
        let profileId = firstId;
        let title = null;
        let reached = false;
        for (let attempt = 1; attempt <= WAKE_LOAD_ATTEMPTS; attempt += 1) {
            const ready = await waitForRest(WAKE_SETTLE_LIMIT_MS);
            if (!live(token)) return;
            if (ready !== WAKE_READINESS.READY) {
                publish({ status: WAKE_STATUS.SKIPPED, profileId, title,
                    reason: ready === WAKE_READINESS.IN_USE ? WAKE_SKIP.IN_USE : WAKE_SKIP.ASLEEP });
                return;
            }

            const still = await chosenId();
            if (!live(token)) return;
            if (still === null || !offered()) {
                say('info', 'the wake profile was turned off before it loaded');
                publish({ status: WAKE_STATUS.SKIPPED, profileId, title, reason: WAKE_SKIP.TURNED_OFF });
                return;
            }
            if (still !== profileId) {
                profileId = still;
                title = null;
            }

            const listed = await libraryRecords();
            if (!live(token)) return;
            const choice = wakeChoice(profileId, listed ? listed.records : null, { listed: listed !== null });
            if (choice.status === WAKE_CHOICE.MISSING) {
                say('warn', `the wake profile ${profileId} is not in the library; nothing is loaded`);
                publish({ status: WAKE_STATUS.MISSING, profileId });
                return;
            }
            const record = choice.record;
            if (record) title = profileTitleOf(record);

            if (record && attempt === 1) {
                let held = null;
                try {
                    const state = await workflow.refresh();
                    held = state && state.workflow ? state.workflow : null;
                } catch {
                    held = null;
                }
                if (!live(token)) return;
                if (!shouldApplyWakeProfile(taken, held)) {
                    say('info', 'a profile was chosen while the machine slept; it is kept');
                    publish({ status: WAKE_STATUS.SKIPPED, profileId, title, reason: WAKE_SKIP.CHOSEN_WHILE_ASLEEP });
                    return;
                }
            }

            let result = null;
            if (record) {
                publish({ status: WAKE_STATUS.LOADING, profileId, title, attempts: attempt });
                try {
                    result = await library.arm(profileId);
                } catch (error) {
                    say('warn', `the wake load threw: ${error && error.message}`);
                    result = null;
                }
                if (!live(token)) return;
                if (loadedOk(result, record)) {
                    say('info', `the wake profile ${profileId} is loaded`);
                    publish({ status: WAKE_STATUS.LOADED, profileId, title, attempts: attempt });
                    return;
                }
                if (result && result.status === ARM_STATUS.REFUSED) {
                    say('warn', `the machine refused the wake profile ${profileId}`);
                    publish({ status: WAKE_STATUS.FAILED, profileId, title, attempts: attempt, reached });
                    return;
                }
                if (workflowTook(result, record)) {
                    say('warn', `the workflow holds the wake profile ${profileId}, but the machine was not sent it`);
                    publish({ status: WAKE_STATUS.UNDELIVERED, profileId, title, attempts: attempt });
                    return;
                }
                if (result && result.status === ARM_STATUS.ARMED) reached = true;
            }
            say('warn', `the wake load failed (attempt ${attempt} of ${WAKE_LOAD_ATTEMPTS})`);
            if (attempt < WAKE_LOAD_ATTEMPTS) {
                await wait(retryDelayAfter(attempt));
                if (!live(token)) return;
            }
        }
        publish({ status: WAKE_STATUS.FAILED, profileId, title, attempts: WAKE_LOAD_ATTEMPTS, reached });
    }

    function linkLost(state) {
        if (!state || typeof state !== 'object') return false;
        return state.sourceOpen === false || state.staleLatched === true
            || state.status === FEED_STATUS.UNAVAILABLE;
    }

    function onFrame(state) {
        if (stopped) return;
        if (linkLost(state)) {
            lastSettled = null;
            return;
        }
        const value = state && state.value && typeof state.value === 'object' ? state.value.state : undefined;
        const edge = sleepEdge(lastSettled, value);
        const firstFrame = lastSettled === null && !replaced;
        const settled = settledState(value);
        if (settled !== null) {
            replaced = false;
            lastSettled = settled;
            current = settled;
        }
        if (edge === WAKE_EDGE.SLEEP) {
            onSleep(firstFrame).catch((error) => say('warn', `the sleep mark threw: ${error && error.message}`));
        } else if (edge === WAKE_EDGE.WAKE) {
            onWake().catch((error) => say('warn', `the wake load threw: ${error && error.message}`));
        }
        wakeWaiters();
    }

    return {
        subscribe(listener) { return store.subscribe(listener); },
        get() { return store.get(); },

        /** The failure to show, or null. */
        failure() {
            const state = store.get();
            return state.status === WAKE_STATUS.FAILED ? state : null;
        },

        start() {
            if (unwatch || stopped) return;
            unwatch = machine.subscribe(onFrame);
        },

        forget() {
            if (stopped) return;
            generation += 1;
            lastSettled = null;
            replaced = true;
            current = null;
            mark = undefined;
            for (const cancel of timers) cancel();
            timers.clear();
            for (const waiter of [...restWaiters]) waiter(null);
            publish({ status: WAKE_STATUS.IDLE });
        },

        clearFailure() {
            if (store.get().status !== WAKE_STATUS.FAILED) return;
            publish({ status: WAKE_STATUS.IDLE });
        },

        stop() {
            stopped = true;
            generation += 1;
            if (unwatch) unwatch();
            unwatch = null;
            for (const cancel of timers) cancel();
            timers.clear();
            for (const waiter of [...restWaiters]) waiter(null);
            store.destroy();
        },
    };
}
