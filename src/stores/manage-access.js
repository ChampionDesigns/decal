/**
 * Plugin and skin changes in an app that can require authorization for them: the
 * verdict on an answer, the reason for a refusal, and the one token that is sent.
 */

import { callRoute } from '../data/rea-routes.js';
import { reaFailure } from '../data/rea-errors.js';

/** What the app answered when this skin asked if it may change plugins and skins. */
export const MANAGE = Object.freeze({
    UNKNOWN: 'unknown',
    ALLOWED: 'allowed',
    REFUSED: 'refused',
    ORIGIN: 'origin',
    UNREACHABLE: 'unreachable',
});

export const MANAGE_REASON = Object.freeze({
    NO_TOKEN: 'no-token',
    BAD_TOKEN: 'bad-token',
    SCOPE: 'scope',
});

export const MANAGE_TOKEN_KEY = 'pluginManageToken';

/** The only routes that carry the token. Every one is a change; no read is here. */
export const MANAGE_ROUTE_IDS = Object.freeze([
    'postPluginsByIdEnable',
    'postPluginsByIdDisable',
    'postPluginsByIdSettings',
    'putWebuiSkinsDefault',
    'postWebuiSkinsUpdate',
    'deleteWebuiSkinsById',
]);

const ORIGIN_REFUSAL = 'Extension management is not allowed from this browser origin';

const NO_TOKEN_STATE = Object.freeze({ saved: false, tail: '' });

export function manageVerdict(result) {
    if (result && result.ok) return MANAGE.ALLOWED;
    const status = typeof result?.status === 'number' ? result.status : null;
    if (status === 401) return MANAGE.REFUSED;
    if (status === 403) {
        return result.problem && result.problem.error === ORIGIN_REFUSAL ? MANAGE.ORIGIN : MANAGE.REFUSED;
    }
    if (status === null || status >= 500) return MANAGE.UNREACHABLE;
    return MANAGE.ALLOWED;
}

export function refusedFor(result) {
    const verdict = manageVerdict(result);
    return verdict === MANAGE.REFUSED || verdict === MANAGE.ORIGIN ? verdict : null;
}

export function refusalReason(result, sentToken) {
    if (manageVerdict(result) !== MANAGE.REFUSED) return null;
    if (result.status === 401) return sentToken ? MANAGE_REASON.BAD_TOKEN : MANAGE_REASON.NO_TOKEN;
    const said = typeof result.problem?.error === 'string' ? result.problem.error : '';
    return sentToken && /extensions:manage/.test(said) ? MANAGE_REASON.SCOPE : null;
}

/** One word for a refused change: a reason, the origin, or a refusal with no known reason. */
export function writeRefusal(result, sentToken) {
    const refused = refusedFor(result);
    if (!refused) return null;
    return refusalReason(result, sentToken) ?? refused;
}

function readRecord(stored) {
    if (typeof stored === 'string') return stored.trim() ? { token: stored.trim(), host: null } : null;
    if (!stored || typeof stored !== 'object') return null;
    if (typeof stored.token !== 'string' || !stored.token.trim()) return null;
    return { token: stored.token.trim(), host: typeof stored.host === 'string' ? stored.host : null };
}

function heldLocally(id) {
    return {
        result: reaFailure('http', { status: 401, message: 'no token held', method: null, url: id }),
        sent: false,
    };
}

function tokenState(token) {
    if (!token) return NO_TOKEN_STATE;
    return Object.freeze({ saved: true, tail: token.length > 8 ? token.slice(-4) : '' });
}

/**
 * The plugin management token, read from and written to `tokenStore`, and the one place
 * that puts it on a request. A route that is not a change is refused, not sent. The token
 * goes out only after the app asked for one: an app that allows changes without it never
 * receives it. It is kept with the app address it was saved for, goes only to that
 * address, and is read again before each change.
 */
export function createManageToken({ tokenStore = null, host = null } = {}) {
    let token = null;
    let asked = false;
    let issue = Object.freeze({});
    let reading = null;
    let written = 0;
    const listeners = new Set();
    const reissue = () => { issue = Object.freeze({}); };
    const tell = () => {
        for (const listener of [...listeners]) {
            try { listener(); } catch {  }
        }
    };
    const readable = Boolean(tokenStore && typeof tokenStore.get === 'function');

    async function readStored() {
        let stored = null;
        try {
            stored = await tokenStore.get(MANAGE_TOKEN_KEY);
        } catch {
            return token;
        }
        const record = readRecord(stored);
        if (!record) return null;
        if (record.host === null && host !== null && typeof tokenStore.set === 'function') {
            try { await tokenStore.set(MANAGE_TOKEN_KEY, { token: record.token, host }); } catch {  }
            return record.token;
        }
        return record.host === host || record.host === null ? record.token : null;
    }

    function reload() {
        if (!readable) return Promise.resolve(false);
        if (reading) return reading;
        const since = written;
        reading = readStored().then((next) => {
            if (since !== written || next === token) return false;
            token = next;
            reissue();
            tell();
            return true;
        }).finally(() => { reading = null; });
        return reading;
    }

    const ready = reload().then(() => undefined);

    return {
        ready,
        get saved() { return token !== null; },
        state() { return tokenState(token); },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },

        /** True once the app refused a change sent without a token. */
        get asked() { return asked; },

        /** Send the token on changes, or stop. A change of this resets `current`. */
        require(need) {
            if (asked === (need === true)) return;
            asked = need === true;
            reissue();
        },

        /** True when nothing that decides what a change carries moved since `ticket`. */
        current(ticket) { return ticket === issue; },

        /** Make every earlier ticket stale. */
        renew() { reissue(); },

        /** Read the stored token again, and answer whether it changed. */
        reload,

        async call(transport, id, options = {}, { bare = false } = {}) {
            if (!MANAGE_ROUTE_IDS.includes(id)) {
                throw new Error(`createManageToken: ${id} is not a change, so it carries no token`);
            }
            await ready;
            await reload();
            const ticket = issue;
            if (!bare && asked && token === null) return { ...heldLocally(id), ticket };
            const sent = !bare && asked ? token : null;
            const headers = sent ? { Authorization: `Bearer ${sent}` } : null;
            const result = await callRoute(transport, id, headers ? { ...options, headers } : options);
            return { result, sent: Boolean(sent), ticket: bare ? null : ticket };
        },

        async save(text) {
            const next = typeof text === 'string' ? text.trim() : '';
            if (!next || /\s/.test(next)) return false;
            await ready;
            if (tokenStore && typeof tokenStore.set === 'function') {
                let stored = false;
                try {
                    stored = (await tokenStore.set(MANAGE_TOKEN_KEY, { token: next, host })) !== false;
                } catch {
                    stored = false;
                }
                if (!stored) return false;
            }
            written += 1;
            token = next;
            reissue();
            tell();
            return true;
        },

        async remove() {
            await ready;
            if (tokenStore && typeof tokenStore.remove === 'function') {
                let removed = false;
                try {
                    removed = (await tokenStore.remove(MANAGE_TOKEN_KEY)) !== false;
                } catch {
                    removed = false;
                }
                if (!removed) return false;
            }
            written += 1;
            token = null;
            reissue();
            tell();
            return true;
        },
    };
}
