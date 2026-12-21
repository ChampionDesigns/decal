/**
 * The one draft the editor is working on, and whether it has unsaved changes.
 */

import { callRoute } from '../data/rea-routes.js';
import {
    profileCreateBody, profileUpdateBody, profileRefusal, profileMetadataOf,
    profileRecordIdOf, profileVisibilityOf, isDefaultProfile, PROFILE_VISIBILITY,
} from '../data/rea-profile.js';
import { saveReportFrom, saveFailureFrom, changeCountOf, headerCommitFor } from '../lib/editor-commit.js';
import { lineageFactsOf, versionNoteFacts, SAVE_INTENT } from '../lib/profile-lineage.js';
import { createStore } from './store.js';

/** Where the editor's copy of the record got to. */
export const EDITOR_LOAD_STATUS = Object.freeze({
    IDLE: 'idle',
    LOADING: 'loading',
    READY: 'ready',
    /** 404 — `_handleGetById` could not find the id. Distinct from a fault. */
    MISSING: 'missing',
    FAILED: 'failed',
});

/** Where the last save got to. */
export const SAVE_STATUS = Object.freeze({
    IDLE: 'idle',
    SAVING: 'saving',
    /** The server answered with a record. What it MEANS is in `report`, from the server. */
    SAVED: 'saved',
    /** A typed 400. `refusal` carries ReaPrime's own {kind, error, message}. */
    REFUSED: 'refused',
    /** Anything else. Never a refusal. */
    FAILED: 'failed',
    MATCHED: 'matched',
});

export const UNTITLED_REFUSAL = Object.freeze({
    kind: 'untitled',
    error: 'A profile needs a name.',
    message: '',
});

function hasNoName(profile) {
    if (!profile || typeof profile !== 'object') return false;
    return typeof profile.title !== 'string' || profile.title.trim() === '';
}

export const VISIBILITY_WRITE = Object.freeze({
    /** Nothing has been written this session — the RECORD is what the switch reads. */
    IDLE: 'idle',
    WRITING: 'writing',
    /** `value` is the visibility the SERVER answered with, not the one that was asked for. */
    DONE: 'done',
    FAILED: 'failed',
});

/** No visibility write has happened. `value: null` means "ask the record". */
const NO_VISIBILITY_WRITE = Object.freeze({
    status: VISIBILITY_WRITE.IDLE,
    /** The last SERVER-CONFIRMED visibility from this session. Never a prediction. */
    value: null,
    /** What is in flight, while one is. Null otherwise. */
    wanted: null,
    /** `profileRefusal()`'s reading of a typed 400, worded by nobody in this layer. */
    refusal: null,
    /** Anything else, verbatim. */
    error: null,
    at: null,
});

/** The metadata a new version carries forward from the record it was edited from. */
export const REMEMBERED_METADATA_KEYS = Object.freeze([
    'targetDoseWeight', 'targetYield', 'grinderSetting',
]);

function sameWeight(a, b) {
    const left = Number(a);
    const right = Number(b);
    if (Number.isFinite(left) && Number.isFinite(right)) return left === right;
    return a === b;
}

function carriedMetadata(before, profile) {
    const held = profileMetadataOf(before);
    if (!held) return null;
    const served = before && typeof before === 'object' ? before.profile ?? null : null;
    const weightEdited = Boolean(served) && Boolean(profile) && typeof profile === 'object'
        && !sameWeight(served.target_weight, profile.target_weight);
    const carried = {};
    for (const key of REMEMBERED_METADATA_KEYS) {
        if (!Object.hasOwn(held, key)) continue;
        if (key === 'targetYield' && weightEdited) continue;
        carried[key] = held[key];
    }
    return Object.keys(carried).length > 0 ? carried : null;
}

const SAVE_STARTED = Object.freeze({
    save: SAVE_STATUS.SAVING, refusal: null, error: null, savedHidden: false, hidRecordId: null,
    match: null,
});

const NOOP_LOGGER = Object.freeze({
    debug() {}, info() {}, warn() {}, error() {}, scope() { return NOOP_LOGGER; },
});

const EMPTY_STATE = Object.freeze({
    load: EDITOR_LOAD_STATUS.IDLE,
    /** The ProfileRecord the editor is editing, as the server last served it. */
    record: null,
    /** `record.profile` — the baseline every dirty-state answer is measured against. */
    baseline: null,
    /** The lineage facts off the current record. Consumed, never computed. */
    lineage: lineageFactsOf(null),
    save: SAVE_STATUS.IDLE,
    /** `saveReportFrom()` — what the server said, or the absence of it. */
    report: null,
    /** `profileRefusal()`'s reading of a typed 400. Worded by nobody in this layer. */
    refusal: null,
    /** A non-400 fault, verbatim. */
    error: null,
    /** The last version answer, so a surface reads one object. */
    version: null,
    savedHidden: false,
    hidRecordId: null,
    match: null,
    /** The library-visibility write. Reset with the record — see `seat`. */
    visibility: NO_VISIBILITY_WRITE,
    at: null,
});

const DRAFT_TEXT_KEYS = Object.freeze(['title', 'notes', 'author']);

function sameDraftText(record, sentProfile) {
    const held = record && record.profile && typeof record.profile === 'object' ? record.profile : {};
    return DRAFT_TEXT_KEYS.every((key) => (held[key] ?? '') === (sentProfile[key] ?? ''));
}

const OWN_ANSWER = Object.freeze({ other: null, failed: null });

export function createProfileEditorStore({
    transport, logger = null, now = () => Date.now(), readOutcome = undefined,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createProfileEditorStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger && logger.scope ? logger.scope('editor') : (logger || NOOP_LOGGER);
    const store = createStore({ ...EMPTY_STATE }, { label: 'profileEditor', logger: log });
    const patch = (fields) => store.set({ ...store.get(), ...fields });

    const outcomeReader = typeof readOutcome === 'function' ? { readOutcome } : {};

    function seat(record) {
        return patch({
            load: EDITOR_LOAD_STATUS.READY,
            record,
            baseline: record && typeof record === 'object' ? record.profile ?? null : null,
            lineage: lineageFactsOf(record),
            visibility: NO_VISIBILITY_WRITE,
            at: now(),
        });
    }

    function refuseUntitled() {
        log.info('profile save refused before sending: the profile has no name');
        patch({ ...SAVE_STARTED, at: now() });
        return patch({
            save: SAVE_STATUS.REFUSED,
            report: null,
            refusal: UNTITLED_REFUSAL,
            error: null,
            at: now(),
        });
    }

    /** One place that turns a transport failure into published state. */
    function publishFailure(result, route) {
        const refusal = profileRefusal(result);
        if (refusal) {
            // A refusal is the server working correctly, so it is info, never error.
            log.info(`profile save refused: ${refusal.error}`);
            return patch({
                save: SAVE_STATUS.REFUSED,
                report: saveFailureFrom(result, { route, refusal }),
                refusal,
                error: null,
                at: now(),
            });
        }
        log.warn(`profile save failed on ${route}: ${result && result.message}`);
        return patch({
            save: SAVE_STATUS.FAILED,
            report: saveFailureFrom(result, { route }),
            refusal: null,
            error: result ?? null,
            at: now(),
        });
    }

    async function answerOwner(result, before, sentProfile) {
        const saved = result && typeof result.data === 'object' ? result.data : null;
        const savedId = profileRecordIdOf(saved);
        if (!saved || !savedId || !sentProfile) return OWN_ANSWER;
        const beforeId = profileRecordIdOf(before);
        if (savedId === beforeId) return OWN_ANSWER;
        const created = sameDraftText(saved, sentProfile) && lineageFactsOf(saved).parentId === beforeId
            && (beforeId !== null || profileVisibilityOf(saved) === PROFILE_VISIBILITY.VISIBLE);
        if (created) return OWN_ANSWER;
        if (!beforeId || isDefaultProfile(saved) || isDefaultProfile(before)) return { other: saved, failed: null };
        if (lineageFactsOf(saved).parentId === beforeId || lineageFactsOf(before).parentId === savedId) {
            return OWN_ANSWER;
        }
        const lineage = await callRoute(transport, 'getProfilesByIdLineage', { params: { id: beforeId } });
        if (!lineage.ok) return { other: null, failed: lineage };
        const family = new Map((Array.isArray(lineage.data) ? lineage.data : [])
            .map((record) => [profileRecordIdOf(record), record]));
        if (family.has(savedId)) return OWN_ANSWER;
        const parent = family.get(lineageFactsOf(saved).parentId) ?? null;
        const hiddenSibling = parent !== null && !isDefaultProfile(parent)
            && profileVisibilityOf(saved) !== PROFILE_VISIBILITY.VISIBLE;
        return hiddenSibling ? OWN_ANSWER : { other: saved, failed: null };
    }

    function publishMatched(other) {
        const title = other.profile && typeof other.profile.title === 'string' ? other.profile.title : '';
        log.info(`the save matched ${profileRecordIdOf(other)}, outside the edited lineage; nothing was written`);
        return patch({
            save: SAVE_STATUS.MATCHED,
            report: null,
            refusal: null,
            error: null,
            version: null,
            match: Object.freeze({
                id: profileRecordIdOf(other),
                title,
                visible: profileVisibilityOf(other) === PROFILE_VISIBILITY.VISIBLE,
            }),
            at: now(),
        });
    }

    async function withDraftText(result, sentProfile) {
        const saved = result && typeof result.data === 'object' ? result.data : null;
        const savedId = profileRecordIdOf(saved);
        if (!saved || !savedId || isDefaultProfile(saved) || !sentProfile) return result;
        if (sameDraftText(saved, sentProfile)) return result;
        const put = await callRoute(transport, 'putProfilesById', {
            params: { id: savedId },
            body: profileUpdateBody({ profile: sentProfile }),
        });
        if (!put.ok) return put;
        return { ...result, data: put.data && typeof put.data === 'object' ? put.data : saved };
    }

    async function settleToOneRow(result, before) {
        const saved = result && typeof result.data === 'object' ? result.data : null;
        const savedId = profileRecordIdOf(saved);
        const beforeId = profileRecordIdOf(before);
        if (!saved || !savedId || !beforeId || savedId === beforeId) return result;

        let latest = saved;

        if (profileVisibilityOf(saved) !== PROFILE_VISIBILITY.VISIBLE) {
            const shown = await setVisibility(savedId, PROFILE_VISIBILITY.VISIBLE);
            if (shown) latest = shown;
            else {
                /* THE UN-HIDE FAILED, SO THE HIDE MUST NOT RUN. Hiding the parent now
                 * would leave the profile with no visible row. Two rows is the old
                 * behaviour; none is a disappearance. */
                log.warn(`the saved version ${savedId} could not be made visible — `
                    + `leaving ${beforeId} on the list so the profile still has a row`);
                return { ...result, data: latest, savedHidden: true };
            }
        }

        if (isDefaultProfile(before)) {
            log.info(`${beforeId} is a bundled profile — kept on the list; `
                + `${savedId} is a new profile derived from it, not a version that replaces it`);
            return { ...result, data: latest };
        }

        const hidden = await setVisibility(beforeId, PROFILE_VISIBILITY.HIDDEN);
        if (!hidden) {
            log.warn(`the superseded version ${beforeId} could not be hidden — `
                + 'the save stands and the library will show both rows until it is retried');
        }
        return { ...result, data: latest, hidRecordId: hidden ? beforeId : null };
    }

    async function setVisibility(id, visibility) {
        const result = await writeVisibility(id, visibility);
        if (result.ok && result.data && typeof result.data === 'object') return result.data;
        log.warn(`visibility '${visibility}' for ${id} failed: ${result && result.message}`);
        return null;
    }

    function writeVisibility(id, visibility) {
        return callRoute(transport, 'putProfilesByIdVisibility', {
            params: { id },
            body: { visibility },
        });
    }

    /** One place that turns a success into published state. */
    function publishSaved(result, { route, intent, before, requestedParentId = null }) {
        const record = result.data;
        const report = saveReportFrom(record, {
            route, status: result.status ?? null, before, ...outcomeReader,
        });
        const version = versionNoteFacts(report, { previous: before, intent, requestedParentId });
        return patch({
            load: EDITOR_LOAD_STATUS.READY,
            record,
            baseline: record && typeof record === 'object' ? record.profile ?? null : null,
            lineage: lineageFactsOf(record),
            save: SAVE_STATUS.SAVED,
            report,
            refusal: null,
            error: null,
            version,
            savedHidden: result.savedHidden === true,
            hidRecordId: typeof result.hidRecordId === 'string' ? result.hidRecordId : null,
            at: now(),
        });
    }

    const api = {
        subscribe(listener) { return store.subscribe(listener); },
        get() { return store.get(); },

        open(record) { return seat(record ?? null); },

        async loadById(id) {
            const wanted = typeof id === 'string' && id ? id : null;
            if (!wanted) return store.get();
            patch({ load: EDITOR_LOAD_STATUS.LOADING, at: now() });
            const result = await callRoute(transport, 'getProfilesById', { params: { id: wanted } });
            if (result.ok && result.data && typeof result.data === 'object') return seat(result.data);
            if (result.status === 404) {
                return patch({ load: EDITOR_LOAD_STATUS.MISSING, record: null, baseline: null, at: now() });
            }
            log.warn(`profile ${wanted} unreadable: ${result.message}`);
            return patch({ load: EDITOR_LOAD_STATUS.FAILED, error: result, at: now() });
        },

        async saveAsNewVersion(profile, { metadata = undefined, parentId = undefined } = {}) {
            if (hasNoName(profile ?? {})) return refuseUntitled();
            const before = store.get().record;
            const parent = parentId === undefined
                ? (before && typeof before === 'object' ? before.id ?? null : null)
                : parentId;
            const sent = metadata === undefined ? carriedMetadata(before, profile) : metadata;
            patch({ ...SAVE_STARTED, at: now() });
            const body = profileCreateBody(profile, { parentId: parent, metadata: sent });
            const posted = await callRoute(transport, 'postProfiles', { body });
            if (!posted.ok) return publishFailure(posted, 'postProfiles');
            const owner = await answerOwner(posted, before, body.profile);
            if (owner.failed) return publishFailure(owner.failed, 'getProfilesByIdLineage');
            if (owner.other) return publishMatched(owner.other);
            const result = await withDraftText(posted, body.profile);
            if (!result.ok) return publishFailure(result, 'putProfilesById');
            const settled = await settleToOneRow(result, before);
            return publishSaved(settled, {
                route: 'postProfiles',
                intent: SAVE_INTENT.NEW_VERSION,
                before,
                requestedParentId: parent,
            });
        },

        async saveMetadata(metadata, { id = undefined } = {}) {
            const before = store.get().record;
            const wanted = id === undefined
                ? (before && typeof before === 'object' ? before.id ?? null : null)
                : id;
            if (!wanted) return store.get();
            patch({ ...SAVE_STARTED, at: now() });
            const result = await callRoute(transport, 'putProfilesById', {
                params: { id: wanted },
                body: profileUpdateBody({ metadata }),
            });
            if (!result.ok) return publishFailure(result, 'putProfilesById');
            return publishSaved(result, {
                route: 'putProfilesById', intent: SAVE_INTENT.METADATA_ONLY, before,
            });
        },

        async saveInPlace(profile, { metadata = null, id = undefined } = {}) {
            const before = store.get().record;
            const wanted = id === undefined
                ? (before && typeof before === 'object' ? before.id ?? null : null)
                : id;
            if (!wanted) return store.get();
            if (hasNoName(profile)) return refuseUntitled();
            patch({ ...SAVE_STARTED, at: now() });
            const result = await callRoute(transport, 'putProfilesById', {
                params: { id: wanted },
                body: profileUpdateBody({ profile, metadata }),
            });
            if (!result.ok) return publishFailure(result, 'putProfilesById');
            return publishSaved(result, {
                route: 'putProfilesById', intent: SAVE_INTENT.IN_PLACE, before,
            });
        },

        async setVisibility(visibility, { id = undefined } = {}) {
            const before = store.get();
            const wanted = id === undefined ? profileRecordIdOf(before.record) : id;
            if (!wanted) {
                log.warn('a visibility write was asked for with no record seated — ignored');
                return before;
            }
            if (!Object.values(PROFILE_VISIBILITY).includes(visibility)) {
                log.warn(`'${visibility}' is not a visibility this build knows — ignored`);
                return before;
            }
            patch({
                visibility: {
                    ...before.visibility,
                    status: VISIBILITY_WRITE.WRITING,
                    wanted: visibility,
                    refusal: null,
                    error: null,
                    at: now(),
                },
            });
            const result = await writeVisibility(wanted, visibility);
            if (!result.ok) {
                const refusal = profileRefusal(result);
                if (refusal) log.info(`visibility refused: ${refusal.error}`);
                else log.warn(`visibility '${visibility}' for ${wanted} failed: ${result && result.message}`);
                return patch({
                    visibility: {
                        ...store.get().visibility,
                        status: VISIBILITY_WRITE.FAILED,
                        wanted: null,
                        refusal,
                        error: refusal ? null : (result ?? null),
                        at: now(),
                    },
                });
            }
            const served = profileVisibilityOf(result.data);
            return patch({
                visibility: {
                    status: VISIBILITY_WRITE.DONE,
                    value: served,
                    wanted: null,
                    refusal: null,
                    error: null,
                    at: now(),
                },
            });
        },

        /**
         * How many unsaved changes, against the record the server last served. The rule that
         * rule: when it cannot be told, the answer is CLEAN.
         */
        changeCount(draft) { return changeCountOf(draft, store.get().baseline); },

        /** The two props `<ui-page-header>` takes. A count crosses the boundary, not a word. */
        headerCommit(draft) { return headerCommitFor(api.changeCount(draft)); },

        /** The lineage facts for the current record — parentId and the hashes, verbatim. */
        lineage() { return store.get().lineage; },

        /** The last save's version answer, or null before a save. */
        version() { return store.get().version; },

        /** The last save's report. `outcomeSource:'absent'` until R8 serves one. */
        report() { return store.get().report; },

        /** Clear the save surface — the user acknowledged it, or moved on. */
        clearSave() {
            return patch({
                save: SAVE_STATUS.IDLE, report: null, refusal: null, error: null, version: null,
                savedHidden: false, hidRecordId: null, match: null,
            });
        },

        /** Forget the record entirely. Leaving the editor. */
        close() { return store.set({ ...EMPTY_STATE }); },

        stop() { store.destroy(); },
    };

    return api;
}
