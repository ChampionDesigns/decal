/**
 * The installed WebUI skins, read-only.
 */

import { callRoute } from '../data/rea-routes.js';
import { hostOffers, switchSkinInHost } from '../lib/host-exit.js';
import { MANAGE, writeRefusal } from './manage-access.js';
import { PLUGINS_STATUS } from './plugins-store.js';
import { createStore } from './store.js';

const CLEAR_ERRORS = Object.freeze({ switchError: null, updateError: null, removeError: null, refusal: null });

/** The id of this skin, as skin-manifest.json gives it. */
export const SKIN_ID = 'decal';

/** How long a page waits for the app to replace it after the app took a switch. */
export const HOST_SWITCH_WAIT_MS = 15000;

const NOOP_LOGGER = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} });

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const sameHost = (a, b) => a === b || (LOOPBACK.has(a) && LOOPBACK.has(b));

export const SKINS_STATUS = Object.freeze({
    NOT_LOADED: 'notLoaded',
    LOADING: 'loading',
    READY: 'ready',
    UNREADABLE: 'unreadable',
    /** The request never landed, or the handler threw (its documented 500). */
    UNAVAILABLE: 'unavailable',
});

const EMPTY = Object.freeze({
    status: SKINS_STATUS.NOT_LOADED,
    /** Every installed skin, in the server's order. Empty array is a REAL answer. */
    skins: Object.freeze([]),
    /** The id of the default skin, or null — 404 here means "none set". */
    defaultId: null,
    defaultLoaded: false,
    switching: null,
    switchError: null,
    /** The skin saved as the default, which the app opens when it starts its skin server again. */
    pending: null,
    /** The skin the app said it would open, while this page is still here after the wait. */
    hostStalled: null,
    /** True once the app refused a switch, so this page uses the saved default path. */
    hostDeclined: false,
    updating: false,
    updateError: null,
    updateRan: false,
    updated: Object.freeze([]),
    removeError: null,
    /** The reason the app gave for the last refused change, or null. */
    refusal: null,
    version: 0,
});

/**
 * One record, shaped. Unreadable entries are DROPPED rather than defaulted: a card
 * headed "undefined" teaches nothing and a shorter list is honest.
 */
export function readSkin(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (typeof raw.id !== 'string' || raw.id === '') return null;
    const meta = raw.reaMetadata && typeof raw.reaMetadata === 'object' ? raw.reaMetadata : null;
    return Object.freeze({
        id: raw.id,
        name: typeof raw.name === 'string' && raw.name !== '' ? raw.name : raw.id,
        version: typeof raw.version === 'string' ? raw.version : null,
        description: typeof raw.description === 'string' ? raw.description : '',
        bundled: raw.isBundled === true,
        lastChecked: meta && typeof meta.lastChecked === 'string' ? meta.lastChecked : null,
        sourceUrl: meta && typeof meta.sourceUrl === 'string' ? meta.sourceUrl : null,
    });
}

/** The served array, shaped. A body that is not an array is not an empty list. */
export function readSkins(body) {
    if (!Array.isArray(body)) return null;
    return Object.freeze(body.map(readSkin).filter((skin) => skin !== null));
}

/**
 * @param {object} deps
 * @param {object} deps.transport  `createReaTransport(...)`
 * @param {object} [deps.logger]
 * @param {boolean} [deps.canManage]  used when there is no `access`
 * @param {object} [deps.access]  the plugins store: its verdict and its token apply here too
 * @param {Function} [deps.host]  returns the window that may carry the app's bridge
 * @param {string} [deps.selfId]  the id of the skin that this page is; never removed
 */
export function createSkinsStore({
    transport, logger = NOOP_LOGGER, canManage = false, access = null, host = null,
    selfId = SKIN_ID, setTimer = setTimeout, clearTimer = clearTimeout,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createSkinsStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger.scope ? logger.scope('skins') : logger;
    const store = createStore({ ...EMPTY }, { label: 'skins', logger: log, freeze: false });
    let inFlight = null;
    let loadRound = 0;
    let hostWait = null;
    const hostNow = () => (typeof host === 'function' ? host() : null);
    const dropHostWait = () => {
        if (hostWait !== null) clearTimer(hostWait);
        hostWait = null;
    };

    const publish = (patch) => store.set({ ...store.get(), ...patch, version: store.get().version + 1 });
    const allowed = () => (access ? access.canManage === true : canManage === true);

    function asksThisApp(win) {
        let page = null;
        try { page = win?.location?.hostname ?? null; } catch { page = null; }
        if (typeof page !== 'string' || page === '' || typeof transport.url !== 'function') return true;
        try {
            return sameHost(new URL(transport.url('/')).hostname, page);
        } catch {
            return true;
        }
    }

    function hostUsable(win) {
        const state = store.get();
        if (state.hostDeclined) return false;
        if (state.hostStalled !== null && allowed()) return false;
        return hostOffers(win, 'switchSkin') && asksThisApp(win);
    }
    const token = access?.manageToken ?? null;

    async function change(id, options) {
        if (typeof access?.sendChange === 'function') {
            const { result, sent } = await access.sendChange(id, options);
            const refusal = writeRefusal(result, sent);
            if (refusal) log.warn(`skin change refused: ${refusal} (${result.status})`);
            return { result, refusal };
        }
        const { result, sent, ticket } = token
            ? await token.call(transport, id, options)
            : { result: await callRoute(transport, id, options), sent: false, ticket: null };
        const refusal = writeRefusal(result, sent);
        if (refusal) {
            log.warn(`skin change refused: ${refusal} (${result.status})`);
            access?.reportRefusal?.(result, sent, ticket);
        }
        return { result, refusal };
    }

    return {
        get canManage() { return allowed(); },

        /** The id of the skin that this page is. */
        get selfId() { return selfId; },

        /** True when the app that shows this page can switch skins itself. */
        get hostSwitch() { return hostUsable(hostNow()); },

        /**
         * Why this skin may not change skins: a reason, the origin, a refusal, no answer,
         * not asked yet; ALLOWED; or null when no app was asked.
         */
        manage() {
            if (!access) return store.get().refusal ?? (allowed() ? MANAGE.ALLOWED : null);
            const state = access.get();
            if (state.manage === MANAGE.REFUSED) return state.manageReason ?? MANAGE.REFUSED;
            if (state.manage === MANAGE.UNKNOWN && state.status === PLUGINS_STATUS.UNAVAILABLE) return null;
            return state.manage;
        },
        subscribe: (listener) => store.subscribe(listener),
        get: () => store.get(),

        /** Every installed skin. Always an array — never null at a call site. */
        skins: () => store.get().skins,

        /** The active skin's record, or null. */
        active() {
            const { skins, defaultId } = store.get();
            return skins.find((skin) => skin.id === defaultId) ?? null;
        },

        /**
         * Read the list and the default. Concurrent callers join one pair of requests —
         * both leaves ask, and a user paging between them must not re-fetch.
         */
        load() {
            if (inFlight) return inFlight;
            publish({ status: SKINS_STATUS.LOADING, updateRan: false, updated: EMPTY.updated });
            const round = ++loadRound;
            const reading = (async () => {
                const [list, chosen] = await Promise.all([
                    callRoute(transport, 'getWebuiSkins'),
                    callRoute(transport, 'getWebuiSkinsDefault'),
                ]);
                if (round !== loadRound) return inFlight ?? store.get();

                if (!list.ok) {
                    log.info(`webui skins read failed: ${list.status ?? 'no status'}`);
                    return publish({ status: SKINS_STATUS.UNAVAILABLE, skins: EMPTY.skins });
                }
                const skins = readSkins(list.data);
                if (skins === null) {
                    log.warn('webui skins answered a body that is not a list');
                    return publish({ status: SKINS_STATUS.UNREADABLE, skins: EMPTY.skins });
                }

                const defaultId = chosen.ok && chosen.data && typeof chosen.data.id === 'string'
                    ? chosen.data.id
                    : null;
                const { pending } = store.get();
                const known = chosen.ok || chosen.status === 404;
                return publish({
                    status: SKINS_STATUS.READY, skins, defaultId, defaultLoaded: true,
                    pending: known && pending !== defaultId ? null : pending,
                });
            })().finally(() => { if (inFlight === reading) inFlight = null; });
            inFlight = reading;
            return reading;
        },

        async switchTo(skinId) {
            if (typeof skinId !== 'string' || skinId === '') return false;
            const win = hostNow();
            if (!store.get().hostDeclined && store.get().hostStalled !== null && allowed()) {
                log.warn('the app kept this page after a switch; using the saved default');
                publish({ hostDeclined: true });
            }
            const viaHost = hostUsable(win);
            const asked = viaHost ? switchSkinInHost(win, skinId) : false;
            if (asked === true) {
                dropHostWait();
                publish({ ...CLEAR_ERRORS, hostStalled: null, switching: skinId, pending: null });
                hostWait = setTimer(() => {
                    hostWait = null;
                    if (store.get().switching !== skinId) return;
                    log.warn(`the app took a switch to ${skinId} and kept this page`);
                    publish({ switching: null, hostStalled: skinId });
                }, HOST_SWITCH_WAIT_MS);
                return true;
            }
            if (viaHost && asked === false) {
                log.warn('the app refused a skin switch; using the saved default');
                publish({ hostDeclined: true, hostStalled: null });
            }
            if (viaHost && asked === null) log.warn('the app bridge failed on a skin switch; using the saved default this time');
            if (!allowed()) return false;
            publish({ ...CLEAR_ERRORS, hostStalled: null, switching: skinId });
            const { result: set, refusal } = await change('putWebuiSkinsDefault', { body: { skinId } });
            if (!set.ok) {
                publish({ switching: null, switchError: set, refusal });
                return false;
            }
            publish({ switching: null, switchError: null, pending: skinId === selfId ? null : skinId });
            await this.refresh();
            return true;
        },

        async updateAll() {
            if (!allowed()) return false;
            const before = new Map(store.get().skins.map((skin) => [skin.id, skin.version]));
            publish({ ...CLEAR_ERRORS, updating: true, updateRan: false, updated: EMPTY.updated });
            const { result, refusal } = await change('postWebuiSkinsUpdate');
            if (!result.ok) {
                publish({ updating: false, updateError: result, refusal });
                return false;
            }
            publish({ updating: false, updateError: null });
            await this.refresh();
            const updated = Object.freeze(store.get().skins
                .filter((skin) => before.has(skin.id)
                    && typeof skin.version === 'string'
                    && before.get(skin.id) !== skin.version)
                .map((skin) => Object.freeze({ id: skin.id, from: before.get(skin.id) ?? null, to: skin.version })));
            publish({ updateRan: true, updated });
            return true;
        },

        async remove(skinId) {
            if (!allowed()) return false;
            if (typeof skinId !== 'string' || skinId === '') return false;
            if (skinId === store.get().defaultId || skinId === selfId) return false;
            publish(CLEAR_ERRORS);
            const { result, refusal } = await change('deleteWebuiSkinsById', { params: { id: skinId } });
            if (!result.ok) {
                publish({ removeError: result, refusal });
                return false;
            }
            await this.refresh();
            return true;
        },

        /** Re-read, whatever is in flight. After any write. */
        refresh() {
            inFlight = null;
            return this.load();
        },

        forget() { dropHostWait(); store.set({ ...EMPTY }); },
        stop() { dropHostWait(); store.destroy(); },
    };
}
