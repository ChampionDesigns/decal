/**
 * THE SHOTS STORE — the History screen's one door to the shots routes.
 */

import { callRoute } from '../data/rea-routes.js';
import { ENJOYMENT_MAX, ENJOYMENT_MIN, shotInstantMs } from '../data/rea-shot-record.js';
import { deriveFromRecord } from '../lib/shot-derivation.js';
import { shotRows } from '../lib/shot-summary.js';
import { createStore } from './store.js';

/** The handler clamps to this and echoes what you asked for. Ask for something honest. */
export const MAX_PAGE_LIMIT = 100;

/** The generated table's own default. The page SIZE is a count, never a height. */
export const DEFAULT_PAGE_LIMIT = 20;

/** The two spellings the handler acts on. Anything else is silently descending. */
export const SHOT_ORDER = Object.freeze({ NEWEST_FIRST: 'desc', OLDEST_FIRST: 'asc' });

export const SHOTS_STATUS = Object.freeze({
    IDLE: 'idle',
    LOADING: 'loading',
    READY: 'ready',
    FAILED: 'failed',
});

const EMPTY_STATE = Object.freeze({
    status: SHOTS_STATUS.IDLE,
    /** The page as ReaPrime sent it — `items`, never `shots`. */
    items: Object.freeze([]),
    /** The row model, one entry per item. The list, the picker and the tables read this. */
    rows: Object.freeze([]),
    /** Derivations by shot id — the one walk per record, held so nothing walks twice. */
    derivations: Object.freeze({}),
    /** `total` is the pager's truth. The echoed `limit` is not. */
    total: null,
    limit: DEFAULT_PAGE_LIMIT,
    offset: 0,
    order: SHOT_ORDER.NEWEST_FIRST,
    /**
     * Counted, not inferred. `conditional` is the number of 304s the transport served;
     * `perRow` is the fetch-per-row count and its only correct value is 0.
     */
    reads: Object.freeze({ list: 0, conditional: 0, byId: 0, perRow: 0, writes: 0, failed: 0 }),
    /** How many times the measurements array has been parsed, across the whole session. */
    walks: 0,
    error: null,
});

const ANNOTATION_FIELDS = Object.freeze(['enjoyment', 'espressoNotes']);
const slotFor = (id, field) => `${field}:${id}`;

const NOOP = { debug() {}, info() {}, warn() {}, error() {} };
const scoped = (logger) => (logger && logger.scope ? logger.scope('shots') : (logger || NOOP));

function shotInstant(item) {
    return shotInstantMs(item) ?? NaN;
}

export function orderShots(items, order = SHOT_ORDER.NEWEST_FIRST) {
    const list = Array.isArray(items) ? items : [];
    /* Descending unless asked for ascending — the same reading of an unrecognised
     * spelling the handler's own paginated branch makes, and `readPage` refuses to send
     * one, so this can only ever see the two. */
    const sign = order === SHOT_ORDER.OLDEST_FIRST ? -1 : 1;
    /* Decorated so each stamp is parsed ONCE per row rather than once per comparison —
     * a page is at most 100 rows and this runs on every publish, including the two
     * annotation writes that republish the list. */
    const decorated = list.map((item, arrival) => ({ item, arrival, at: shotInstant(item) }));
    decorated.sort((a, b) => {
        const aDated = Number.isFinite(a.at);
        const bDated = Number.isFinite(b.at);
        if (aDated !== bDated) return aDated ? -1 : 1;
        if (aDated && a.at !== b.at) return (b.at - a.at) * sign;
        return a.arrival - b.arrival;
    });
    return decorated.map((entry) => entry.item);
}

export function createShotsStore({
    transport, logger = null, derive = deriveFromRecord, dash = undefined,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createShotsStore: a transport must be injected (see createReaTransport)');
    }
    const log = scoped(logger);
    const store = createStore({ ...EMPTY_STATE }, { label: 'shots', logger: log });
    /** Records held for the session, by id. Not a mirror: see the header. */
    const records = new Map();
    const derivations = new Map();
    /** Reads in flight, by id, so concurrent callers join one request. See `loadShot`. */
    const inFlight = new Map();

    /* Every read and every annotation write takes a number, so a page or a record read
     * that predates a confirmed annotation cannot un-write it. */
    let issued = 0;
    const nextIssue = () => (issued += 1);
    const lastWrite = new Map();
    const settled = new Map();
    const writeIsCurrent = (slot, op) => lastWrite.get(slot) === op;
    const markSettled = (slot, value) => settled.set(slot, { at: issued, value });

    function guarded(served, op) {
        if (!served || typeof served !== 'object' || typeof served.id !== 'string') return served;
        let out = served;
        for (const field of ANNOTATION_FIELDS) {
            const held = settled.get(slotFor(served.id, field));
            if (!held || op > held.at) continue;
            if (out === served) out = { ...served, annotations: { ...(served.annotations || {}) } };
            out.annotations[field] = held.value;
            if (field === 'espressoNotes') out.shotNotes = held.value;
        }
        return out;
    }

    const rowOptions = () => (dash === undefined ? {} : { dash });

    function publish(fields) {
        const current = store.get();
        const next = { ...current, ...fields };
        const derivationMap = Object.fromEntries(derivations);
        next.derivations = Object.freeze(derivationMap);
        next.rows = shotRows(next.items, { derivations: derivationMap, ...rowOptions() });
        store.set(next);
        return store.get();
    }

    async function readPage({
        limit = store.get().limit,
        offset = store.get().offset,
        order = store.get().order,
    } = {}) {
        if (order !== SHOT_ORDER.NEWEST_FIRST && order !== SHOT_ORDER.OLDEST_FIRST) {
            throw new Error(
                `createShotsStore: order "${order}" is not one of asc, desc. The paginated `
                + 'branch does not validate it and treats anything that is not "asc" as '
                + 'descending, so an unknown spelling is a sort that silently does nothing.',
            );
        }
        const asked = Math.min(Math.max(Math.trunc(limit) || DEFAULT_PAGE_LIMIT, 1), MAX_PAGE_LIMIT);
        const from = Math.max(Math.trunc(offset) || 0, 0);
        publish({ status: SHOTS_STATUS.LOADING });
        const op = nextIssue();

        const result = await callRoute(transport, 'getShots', {
            query: { limit: asked, offset: from, order },
        });
        const reads = store.get().reads;
        if (!result.ok) {
            log.warn(`shots page ${from}+${asked} failed: ${result.message}`);
            return publish({
                status: SHOTS_STATUS.FAILED,
                error: result,
                reads: { ...reads, list: reads.list + 1, failed: reads.failed + 1 },
            });
        }
        const page = result.data && typeof result.data === 'object' ? result.data : null;
        const items = page && Array.isArray(page.items) ? page.items : [];
        return publish({
            status: SHOTS_STATUS.READY,
            items: Object.freeze(orderShots(items, order).map((item) => guarded(item, op))),
            /* `total` is the count the pager runs on. `limit`/`offset` are echoed back
             * unclamped, so what is published is what was ASKED after our own clamp. */
            total: page && Number.isFinite(page.total) ? page.total : null,
            limit: asked,
            offset: from,
            order,
            error: null,
            reads: {
                ...reads,
                list: reads.list + 1,
                conditional: reads.conditional + (result.notModified ? 1 : 0),
            },
        });
    }

    async function readLatest() {
        const result = await callRoute(transport, 'getShotsLatest');
        if (!result.ok) {
            log.warn(`latest shot read failed: ${result.message}`);
            return Object.freeze({ ok: false, id: null, failure: result });
        }
        const shot = result.data && typeof result.data === 'object' ? result.data : null;
        const id = shot && typeof shot.id === 'string' && shot.id !== '' ? shot.id : null;
        return Object.freeze({ ok: true, id });
    }

    async function loadShot(id) {
        if (typeof id !== 'string' || id === '') {
            throw new Error('createShotsStore: loadShot needs a shot id');
        }
        if (records.has(id)) {
            return Object.freeze({ ok: true, id, record: records.get(id), derivation: derivations.get(id), cached: true });
        }
        const held = inFlight.get(id);
        if (held) return held;
        const request = (async () => fetchShot(id))().finally(() => inFlight.delete(id));
        inFlight.set(id, request);
        return request;
    }

    /** The read itself. Only `loadShot` calls it, and only once per id at a time. */
    async function fetchShot(id) {
        const op = nextIssue();
        const result = await callRoute(transport, 'getShotsById', { params: { id } });
        const reads = store.get().reads;
        if (!result.ok && result.status === 404) {
            log.info(`shot ${id} is no longer stored; its row leaves the list`);
            records.delete(id);
            derivations.delete(id);
            const { items, total } = store.get();
            const kept = items.filter((item) => !(item && item.id === id));
            const dropped = items.length - kept.length;
            publish({
                items: Object.freeze(kept),
                total: Number.isFinite(total) ? Math.max(total - dropped, 0) : total,
                reads: { ...reads, byId: reads.byId + 1 },
            });
            return Object.freeze({ ok: false, id, gone: true, failure: result });
        }
        if (!result.ok) {
            log.warn(`shot ${id} failed: ${result.message}`);
            publish({ reads: { ...reads, byId: reads.byId + 1, failed: reads.failed + 1 }, error: result });
            return Object.freeze({ ok: false, id, failure: result });
        }
        const record = guarded(result.data, op);
        const derivation = derive(record);
        records.set(id, record);
        derivations.set(id, derivation);
        publish({
            reads: { ...reads, byId: reads.byId + 1 },
            walks: store.get().walks + 1,
            error: null,
        });
        return Object.freeze({ ok: true, id, record, derivation, cached: false });
    }

    async function setEnjoyment(id, value) {
        if (typeof id !== 'string' || id === '') {
            throw new Error('createShotsStore: setEnjoyment needs a shot id');
        }
        if (value !== null && !Number.isFinite(value)) {
            throw new Error(
                'createShotsStore: enjoyment is a nullable double — a finite number, or null '
                + 'to clear it.',
            );
        }
        if (value !== null && (value < ENJOYMENT_MIN || value > ENJOYMENT_MAX)) {
            throw new RangeError(
                `createShotsStore: enjoyment must be from ${ENJOYMENT_MIN} to ${ENJOYMENT_MAX}, got ${value}`,
            );
        }
        const slot = slotFor(id, 'enjoyment');
        const op = nextIssue();
        lastWrite.set(slot, op);
        const result = await callRoute(transport, 'putShotsById', {
            params: { id },
            body: { annotations: { enjoyment: value } },
        });
        const reads = store.get().reads;
        const current = writeIsCurrent(slot, op);
        if (!result.ok) {
            log.warn(`enjoyment write for ${id} failed: ${result.message}`);
            const counted = { ...reads, writes: reads.writes + 1, failed: reads.failed + 1 };
            publish(current ? { reads: counted, error: result } : { reads: counted });
            return Object.freeze({ ok: false, id, failure: result });
        }
        if (!current) {
            publish({ reads: { ...reads, writes: reads.writes + 1 } });
            return Object.freeze({ ok: true, id, enjoyment: value });
        }
        markSettled(slot, value);
        const items = store.get().items.map((item) => (item && item.id === id
            ? { ...item, annotations: { ...(item.annotations || {}), enjoyment: value } }
            : item));
        if (records.has(id)) {
            const held = records.get(id);
            records.set(id, { ...held, annotations: { ...(held.annotations || {}), enjoyment: value } });
        }
        publish({
            items: Object.freeze(items),
            reads: { ...reads, writes: reads.writes + 1 },
            error: null,
        });
        return Object.freeze({ ok: true, id, enjoyment: value });
    }

    async function setNotes(id, text) {
        if (typeof id !== 'string' || id === '') {
            throw new Error('createShotsStore: setNotes needs a shot id');
        }
        if (typeof text !== 'string') {
            throw new Error(
                'createShotsStore: a shot note is a string — "" clears it. The annotation is '
                + 'the authoritative field and the top-level shotNotes is its shadow, so '
                + 'nothing but annotations.espressoNotes is ever sent.',
            );
        }
        const slot = slotFor(id, 'espressoNotes');
        const op = nextIssue();
        lastWrite.set(slot, op);
        const result = await callRoute(transport, 'putShotsById', {
            params: { id },
            body: { annotations: { espressoNotes: text } },
        });
        const reads = store.get().reads;
        const current = writeIsCurrent(slot, op);
        if (!result.ok) {
            log.warn(`note write for ${id} failed: ${result.message}`);
            const counted = { ...reads, writes: reads.writes + 1, failed: reads.failed + 1 };
            publish(current ? { reads: counted, error: result } : { reads: counted });
            return Object.freeze({ ok: false, id, failure: result });
        }
        if (!current) {
            publish({ reads: { ...reads, writes: reads.writes + 1 } });
            return Object.freeze({ ok: true, id, notes: text });
        }
        markSettled(slot, text);
        const patch = (record) => ({
            ...record,
            annotations: { ...(record.annotations || {}), espressoNotes: text },
            shotNotes: text,
        });
        const items = store.get().items.map((item) => (item && item.id === id ? patch(item) : item));
        if (records.has(id)) records.set(id, patch(records.get(id)));
        publish({
            items: Object.freeze(items),
            reads: { ...reads, writes: reads.writes + 1 },
            error: null,
        });
        return Object.freeze({ ok: true, id, notes: text });
    }

    return Object.freeze({
        subscribe: store.subscribe,
        get: store.get,
        readPage,
        readLatest,
        loadShot,
        setEnjoyment,
        setNotes,
        /** The derivation for a loaded shot, or null. Never walks. */
        derivationOf: (id) => derivations.get(id) ?? null,
        /** The record for a loaded shot, or null. Never fetches. */
        recordOf: (id) => records.get(id) ?? null,
        /** Is there another page after this one? `total`, never the echoed `limit`. */
        hasMore() {
            const { total, offset, items } = store.get();
            return Number.isFinite(total) ? offset + items.length < total : false;
        },
        stop() {
            records.clear();
            derivations.clear();
            lastWrite.clear();
            settled.clear();
            store.set({ ...EMPTY_STATE });
        },
    });
}
