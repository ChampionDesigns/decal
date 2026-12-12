/**
 * Plugin and skin changes in an app that can require authorization for them: the
 * verdict on an answer, the reason for a refusal, and the one token that is sent.
 */

import { callRoute } from '../data/rea-routes.js';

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
    'postWebuiServerStart',
    'postWebuiServerStop',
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

export function tokenState(token) {
    if (!token) return NO_TOKEN_STATE;
    return Object.freeze({ saved: true, tail: token.length > 8 ? token.slice(-4) : '' });
}

/**
 * The plugin management token, read from and written to `tokenStore`, and the one place
 * that puts it on a request. A route that is not a change is refused, not sent.
 */
export function createManageToken({ tokenStore = null } = {}) {
    let token = null;
    const listeners = new Set();
    const tell = () => {
        for (const listener of [...listeners]) {
            try { listener(); } catch {  }
        }
    };

    const ready = (async () => {
        if (!tokenStore || typeof tokenStore.get !== 'function') return;
        let stored = null;
        try {
            stored = await tokenStore.get(MANAGE_TOKEN_KEY);
        } catch {
            stored = null;
        }
        if (token === null && typeof stored === 'string' && stored.trim()) {
            token = stored.trim();
            tell();
        }
    })();

    return {
        ready,
        get saved() { return token !== null; },
        state() { return tokenState(token); },
        subscribe(listener) {
            listeners.add(listener);
            return () => listeners.delete(listener);
        },

        async call(transport, id, options = {}) {
            if (!MANAGE_ROUTE_IDS.includes(id)) {
                throw new Error(`createManageToken: ${id} is not a change, so it carries no token`);
            }
            await ready;
            const sent = token;
            const headers = sent ? { Authorization: `Bearer ${sent}` } : null;
            const result = await callRoute(transport, id, headers ? { ...options, headers } : options);
            return { result, sent: Boolean(sent) };
        },

        async save(text) {
            const next = typeof text === 'string' ? text.trim() : '';
            if (!next || /\s/.test(next)) return false;
            await ready;
            if (tokenStore && typeof tokenStore.set === 'function') {
                let stored = false;
                try {
                    stored = (await tokenStore.set(MANAGE_TOKEN_KEY, next)) !== false;
                } catch {
                    stored = false;
                }
                if (!stored) return false;
            }
            token = next;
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
            token = null;
            tell();
            return true;
        },
    };
}
