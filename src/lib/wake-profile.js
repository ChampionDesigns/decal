/**
 * The profile the machine loads when it wakes: which edge counts as a wake, whether the
 * load still applies, and which page of several does it.
 */

import { MACHINE_STATE, isMachineState } from '../data/machine-state.js';
import {
    PROFILE_VISIBILITY,
    profileRecordIdOf,
    profileTitleOf,
    profileVisibilityOf,
} from '../data/rea-profile.js';

/** How many times one wake tries the load before it gives up and says so. */
export const WAKE_LOAD_ATTEMPTS = 3;

/** The wait before each retry, in milliseconds. One entry per retry. */
export const WAKE_RETRY_DELAYS_MS = Object.freeze([2000, 5000]);

/** How long a wake waits for the machine to come to rest before it drops the load. */
export const WAKE_SETTLE_LIMIT_MS = 120000;

/** How long a page waits after it claims a wake before it reads the claim back. */
export const WAKE_CLAIM_SETTLE_MS = 1500;

/** A claim older than this belongs to an earlier wake. */
export const WAKE_CLAIM_FRESH_MS = 60000;

export const WAKE_EDGE = Object.freeze({ SLEEP: 'sleep', WAKE: 'wake' });

/** States in which a profile write is safe: the machine is awake and doing nothing. */
const AT_REST = new Set([
    MACHINE_STATE.IDLE,
    MACHINE_STATE.SCHED_IDLE,
    MACHINE_STATE.HEATING,
    MACHINE_STATE.PREHEATING,
]);

/** States on the way to rest. The wake waits through them. */
const ON_THE_WAY = new Set([
    MACHINE_STATE.BOOTING,
    MACHINE_STATE.BUSY,
    MACHINE_STATE.NEEDS_WATER,
]);

export const WAKE_READINESS = Object.freeze({
    READY: 'ready',
    WAIT: 'wait',
    ASLEEP: 'asleep',
    IN_USE: 'inUse',
});

/** What a wake that is waiting to load does with this state. */
export function wakeReadiness(state) {
    if (state === MACHINE_STATE.SLEEPING) return WAKE_READINESS.ASLEEP;
    if (AT_REST.has(state)) return WAKE_READINESS.READY;
    if (ON_THE_WAY.has(state) || !isMachineState(state) || state === MACHINE_STATE.ERROR) {
        return WAKE_READINESS.WAIT;
    }
    return WAKE_READINESS.IN_USE;
}

/**
 * The settled state a frame carries, or null. An error frame or a frame with no state is
 * a lost link, not a state, so a wake seen through a disconnect still counts.
 */
export function settledState(state) {
    if (!isMachineState(state) || state === MACHINE_STATE.ERROR) return null;
    return state;
}

/** The edge between the last settled state and this one: sleep, wake or null. */
export function sleepEdge(lastSettled, state) {
    const now = settledState(state);
    if (now === null) return null;
    if (now === MACHINE_STATE.SLEEPING) return lastSettled === MACHINE_STATE.SLEEPING ? null : WAKE_EDGE.SLEEP;
    return lastSettled === MACHINE_STATE.SLEEPING ? WAKE_EDGE.WAKE : null;
}

const sortKeys = (_key, value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((k) => [k, value[k]]));
};

/**
 * What tells one profile from another in the workflow. The yield and the step
 * temperatures are dial-in values, so a change of them is not a change of profile. A
 * zero limiter and no limiter are the same.
 */
function profileIdentity(profile) {
    if (!profile || typeof profile !== 'object') return null;
    const steps = Array.isArray(profile.steps)
        ? profile.steps.map((step) => {
            if (!step || typeof step !== 'object') return step;
            const { temperature: _temperature, limiter, ...rest } = step;
            const value = limiter && typeof limiter === 'object' ? Number(limiter.value) : 0;
            return { ...rest, limiter: value !== 0 && Number.isFinite(value) ? limiter : null };
        })
        : null;
    return JSON.stringify({
        title: typeof profile.title === 'string' ? profile.title : null,
        tank_temperature: profile.tank_temperature ?? null,
        steps,
    }, sortKeys);
}

/** The mark a sleep leaves: the identity of the profile the workflow held. */
export function sleepMarkOf(workflow) {
    return profileIdentity(workflow && typeof workflow === 'object' ? workflow.profile : null);
}

/**
 * Whether the wake load still applies. It does not when the workflow holds a profile
 * other than the one it held at sleep: someone chose that profile while the machine
 * slept. With no mark or no readable workflow there is nothing to compare, so it applies.
 */
export function shouldApplyWakeProfile(mark, workflow) {
    if (!mark) return true;
    const live = sleepMarkOf(workflow);
    if (!live) return true;
    return live === mark;
}

export const WAKE_CHOICE = Object.freeze({
    OFF: 'off',
    READY: 'ready',
    MISSING: 'missing',
    UNKNOWN: 'unknown',
});

/**
 * The chosen record and what can be done with it. A record that is hidden or deleted is
 * missing: loading it would bring back content the user retired.
 */
export function wakeChoice(chosenId, records, { listed = true } = {}) {
    if (typeof chosenId !== 'string' || chosenId === '') return Object.freeze({ status: WAKE_CHOICE.OFF, record: null });
    if (!listed) return Object.freeze({ status: WAKE_CHOICE.UNKNOWN, record: null });
    const record = Array.isArray(records)
        ? records.find((r) => profileRecordIdOf(r) === chosenId) ?? null
        : null;
    const visibility = profileVisibilityOf(record);
    if (!record || (visibility !== null && visibility !== PROFILE_VISIBILITY.VISIBLE)) {
        return Object.freeze({ status: WAKE_CHOICE.MISSING, record: null });
    }
    return Object.freeze({ status: WAKE_CHOICE.READY, record });
}

/** The records to offer, sorted by the title shown. */
export function wakeProfileOptions(listable, titleOf = (record) => profileTitleOf(record) ?? '') {
    if (!Array.isArray(listable)) return [];
    return listable
        .filter((record) => profileRecordIdOf(record) !== null)
        .map((record) => Object.freeze({ value: profileRecordIdOf(record), label: String(titleOf(record) || profileRecordIdOf(record)) }))
        .sort((a, b) => a.label.localeCompare(b.label));
}

/** Whether the workflow now holds the record that was loaded. */
export function workflowHoldsRecord(workflow, record) {
    const want = profileTitleOf(record);
    const held = workflow && typeof workflow === 'object' && workflow.profile
        && typeof workflow.profile.title === 'string' ? workflow.profile.title : null;
    return want !== null && held !== null && want === held;
}

/** The claim one page writes before it loads a wake profile. */
export function wakeClaim(page, at) {
    return Object.freeze({ page, at });
}

/**
 * Whether this page may load. A fresh claim by another page wins; an absent, stale or
 * unreadable claim leaves the load to this page.
 */
export function claimIsMine(claim, page, now) {
    if (!claim || typeof claim !== 'object' || typeof claim.page !== 'string') return true;
    if (!Number.isFinite(claim.at) || now - claim.at > WAKE_CLAIM_FRESH_MS) return true;
    return claim.page === page;
}

/** The wait before the retry that follows attempt number `attempt` (1-based). */
export function retryDelayAfter(attempt) {
    const index = Math.min(Math.max(attempt - 1, 0), WAKE_RETRY_DELAYS_MS.length - 1);
    return WAKE_RETRY_DELAYS_MS[index];
}
