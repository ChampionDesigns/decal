/**
 * The installed plugins, their on/off state and their settings.
 */

import { buildPath, callRoute, routeById } from '../data/rea-routes.js';
import { createStore } from './store.js';

export const PLUGINS_STATUS = Object.freeze({
    IDLE: 'idle',
    LOADING: 'loading',
    READY: 'ready',
    UNAVAILABLE: 'unavailable',
});

/** Setting types this skin renders a control for. Anything else is reported, not hidden. */
export const SETTING_TYPES = Object.freeze(['string', 'number', 'boolean']);

/** The Visualizer plugin's id, as the manifest spells it. One leaf addresses it by name. */
export const VISUALIZER_PLUGIN_ID = 'visualizer.reaplugin';

/** What the app answered when this skin asked if it may change plugins. */
export const MANAGE = Object.freeze({
    UNKNOWN: 'unknown',
    ALLOWED: 'allowed',
    REFUSED: 'refused',
    ORIGIN: 'origin',
    UNREACHABLE: 'unreachable',
});

/**
 * The plugin id of the probe. The app refuses a plugin id that holds a character Windows
 * cannot use in a file name, so no installed plugin can have this id, and a disable for it
 * is answered 404 with nothing changed. Without authorization the answer is 401 or 403.
 */
export const MANAGE_PROBE_PLUGIN_ID = 'decal-manage-probe*';

const ORIGIN_REFUSAL = 'Extension management is not allowed from this browser origin';

export const MANAGE_REASON = Object.freeze({
    NO_TOKEN: 'no-token',
    BAD_TOKEN: 'bad-token',
    SCOPE: 'scope',
});

export const MANAGE_TOKEN_KEY = 'pluginManageToken';

const NO_TOKEN_STATE = Object.freeze({ saved: false, tail: '' });

const EMPTY_STATE = Object.freeze({
    status: PLUGINS_STATUS.IDLE,
    /** The manifests as served, in the handler's order. */
    plugins: Object.freeze([]),
    /** `{[pluginId]: settingsObject}` for every plugin whose settings were read. */
    settings: Object.freeze({}),
    /** `{[pluginId]: values}` staged by a screen and not yet written. */
    drafts: Object.freeze({}),
    dirty: false,
    error: null,
    writeError: null,
    manage: MANAGE.UNKNOWN,
    manageReason: null,
    token: NO_TOKEN_STATE,
});

function manageVerdict(result) {
    if (result && result.ok) return MANAGE.ALLOWED;
    const status = typeof result?.status === 'number' ? result.status : null;
    if (status === 401) return MANAGE.REFUSED;
    if (status === 403) {
        return result.problem && result.problem.error === ORIGIN_REFUSAL ? MANAGE.ORIGIN : MANAGE.REFUSED;
    }
    if (status === null || status >= 500) return MANAGE.UNREACHABLE;
    return MANAGE.ALLOWED;
}

function refusedFor(result) {
    const verdict = manageVerdict(result);
    return verdict === MANAGE.REFUSED || verdict === MANAGE.ORIGIN ? verdict : null;
}

function refusalReason(result, sentToken) {
    if (manageVerdict(result) !== MANAGE.REFUSED) return null;
    if (result.status === 401) return sentToken ? MANAGE_REASON.BAD_TOKEN : MANAGE_REASON.NO_TOKEN;
    const said = typeof result.problem?.error === 'string' ? result.problem.error : '';
    return sentToken && /extensions:manage/.test(said) ? MANAGE_REASON.SCOPE : null;
}

function tokenState(token) {
    if (!token) return NO_TOKEN_STATE;
    return Object.freeze({ saved: true, tail: token.length > 8 ? token.slice(-4) : '' });
}

export function createPluginsStore({ transport, logger = null, tokenStore = null } = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createPluginsStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger && logger.scope ? logger.scope('plugins') : logger;
    const store = createStore({ ...EMPTY_STATE }, { label: 'plugins', logger: log });
    let inFlight = null;
    let probing = null;
    let probingRound = 0;
    let manageRound = 0;
    let probesSent = 0;
    let token = null;
    const canManage = () => store.get().manage === MANAGE.ALLOWED;
    const tokenReady = readToken();

    async function readToken() {
        if (!tokenStore || typeof tokenStore.get !== 'function') return;
        let stored = null;
        try {
            stored = await tokenStore.get(MANAGE_TOKEN_KEY);
        } catch {
            stored = null;
        }
        if (token === null && typeof stored === 'string' && stored.trim()) {
            token = stored.trim();
            publish({ token: tokenState(token) });
        }
    }

    async function manageCall(id, options) {
        await tokenReady;
        const sent = token;
        const headers = sent ? { Authorization: `Bearer ${sent}` } : null;
        const result = await callRoute(transport, id, headers ? { ...options, headers } : options);
        return { result, sent: Boolean(sent) };
    }

    const publish = (patch) => {
        store.set({ ...store.get(), ...patch });
        return store.get();
    };

    function publishDrafts(next) {
        const kept = {};
        for (const [id, values] of Object.entries(next)) {
            if (values && Object.keys(values).length > 0) kept[id] = Object.freeze({ ...values });
        }
        return publish({ drafts: Object.freeze(kept), dirty: Object.keys(kept).length > 0 });
    }

    function start() {
        publish({ status: PLUGINS_STATUS.LOADING });
        inFlight = readList().finally(() => { inFlight = null; });
        return inFlight;
    }

    async function readList() {
        const result = await callRoute(transport, 'getPlugins');
        if (!result.ok || !Array.isArray(result.data)) {
            return publish({ status: PLUGINS_STATUS.UNAVAILABLE, error: result });
        }
        publish({
            status: PLUGINS_STATUS.READY,
            plugins: Object.freeze(result.data.map((plugin) => Object.freeze({ ...plugin }))),
            error: null,
        });
        if (store.get().manage === MANAGE.UNKNOWN) await probe();
        return store.get();
    }

    function probe() {
        if (probing && probingRound === manageRound) return probing;
        const round = ++manageRound;
        probingRound = round;
        probesSent += 1;
        const sent = manageCall('postPluginsByIdDisable', {
            params: { id: MANAGE_PROBE_PLUGIN_ID },
            body: {},
        }).then(({ result, sent: withToken }) => {
            if (round !== manageRound) return;
            const manage = manageVerdict(result);
            if (manage !== MANAGE.ALLOWED && log && log.warn) {
                log.warn(`plugin changes are not allowed: ${manage} (${result.status ?? result.kind})`);
            }
            publish({ manage, manageReason: refusalReason(result, withToken) });
        }).finally(() => { if (probing === sent) probing = null; });
        probing = sent;
        return sent;
    }

    function noteRefusal(result, withToken) {
        const refused = refusedFor(result);
        if (!refused) return;
        manageRound += 1;
        publish({ manage: refused, manageReason: refusalReason(result, withToken) });
    }

    function probeAgain() {
        manageRound += 1;
        probing = null;
        return probe();
    }

    return {
        get canManage() { return canManage(); },
        subscribe(listener) { return store.subscribe(listener); },
        get() { return store.get(); },

        plugin(id) {
            return store.get().plugins.find((entry) => entry.id === id) ?? null;
        },

        /** The last-read settings for one plugin, or null when it has not been read. */
        settingsFor(id) {
            return store.get().settings[id] ?? null;
        },

        pageUrl(pluginId, endpointId) {
            if (typeof pluginId !== 'string' || typeof endpointId !== 'string') return null;
            if (pluginId === '' || endpointId === '') return null;
            /* `buildPath` IS THE ONE PLACE A TEMPLATE IS FILLED, and it refuses a missing
             * or empty parameter rather than producing a path with a hole in it. */
            return transport.url(buildPath(routeById('getPluginsByIdByEndpoint'), {
                id: pluginId,
                endpoint: endpointId,
            }));
        },

        /**
         * Ensure the listing is loaded. A listing already READY is the answer; an
         * UNAVAILABLE one is not, so a machine that failed once is asked again.
         */
        load() {
            if (inFlight) return inFlight;
            if (store.get().status === PLUGINS_STATUS.READY) return Promise.resolve(store.get());
            return start();
        },

        /** Read the listing again, whatever is held. */
        refresh() {
            inFlight = null;
            return start();
        },

        /** Ask the app again if this skin may change plugins, after the link came back. */
        async recheckManage() {
            if (store.get().status !== PLUGINS_STATUS.READY) {
                const sent = probesSent;
                await this.load();
                if (store.get().status !== PLUGINS_STATUS.READY || probesSent !== sent) return store.get();
            }
            await probe();
            return store.get();
        },

        async loadSettings(id) {
            if (typeof id !== 'string' || !id) return null;
            const result = await callRoute(transport, 'getPluginsByIdSettings', { params: { id } });
            if (!result.ok || !result.data || typeof result.data !== 'object') {
                publish({ error: result });
                return null;
            }
            const settings = Object.freeze({ ...result.data });
            publish({ settings: Object.freeze({ ...store.get().settings, [id]: settings }), error: null });
            return settings;
        },

        async writeSettings(id, patch) {
            if (!canManage()) return false;
            if (typeof id !== 'string' || !id) return false;
            if (!patch || typeof patch !== 'object') return false;
            const { result, sent } = await manageCall('postPluginsByIdSettings', { params: { id }, body: patch });
            if (!result.ok) {
                if (log && log.warn) log.warn(`plugin settings write refused for ${id}`);
                noteRefusal(result, sent);
                publish({ writeError: result });
                return false;
            }
            const settled = result.data && typeof result.data === 'object' ? Object.freeze({ ...result.data }) : null;
            publish({
                writeError: null,
                settings: settled
                    ? Object.freeze({ ...store.get().settings, [id]: settled })
                    : store.get().settings,
            });
            /* THE LISTING MOVES TOO. `savePluginSettings` reloads the plugin, so `loaded`
             * in the manifest list can change as a consequence of a settings write. */
            await this.refresh();
            return true;
        },

        /** Turn one on or off. One call — the handler does both the flag and the load. */
        /** Hold one setting against a plugin until a Save writes it. */
        stageSetting(id, key, value) {
            if (!canManage()) return false;
            if (typeof id !== 'string' || !id) return false;
            if (typeof key !== 'string' || !key) return false;
            if (value === undefined) return false;
            const drafts = store.get().drafts;
            publishDrafts({ ...drafts, [id]: { ...(drafts[id] ?? {}), [key]: value } });
            return true;
        },

        draftFor(id) {
            return store.get().drafts[id] ?? null;
        },

        async commitDraft(id) {
            const draft = this.draftFor(id);
            if (!draft) return true;
            const ok = await this.writeSettings(id, draft);
            if (!ok) return false;
            const drafts = store.get().drafts;
            const left = { ...(drafts[id] ?? {}) };
            for (const [key, value] of Object.entries(draft)) {
                if (Object.hasOwn(left, key) && Object.is(left[key], value)) delete left[key];
            }
            publishDrafts({ ...drafts, [id]: left });
            return true;
        },

        async commitDrafts() {
            for (const id of Object.keys(store.get().drafts)) {
                if (!(await this.commitDraft(id))) return Object.freeze({ ok: false, reason: 'writeFailed' });
            }
            return Object.freeze({ ok: true });
        },

        discardDrafts() {
            if (!store.get().dirty) return;
            publishDrafts({});
        },

        discardDraft(id) {
            const drafts = store.get().drafts;
            if (!Object.hasOwn(drafts, id)) return;
            const rest = { ...drafts };
            delete rest[id];
            publishDrafts(rest);
        },

        async setEnabled(id, enabled) {
            if (!canManage()) return false;
            if (typeof id !== 'string' || !id) return false;
            if (typeof enabled !== 'boolean') return false;
            const { result, sent } = await manageCall(
                enabled ? 'postPluginsByIdEnable' : 'postPluginsByIdDisable',
                { params: { id }, body: {} },
            );
            if (!result.ok) {
                if (log && log.warn) log.warn(`plugin ${enabled ? 'enable' : 'disable'} refused for ${id}`);
                noteRefusal(result, sent);
                publish({ writeError: result });
                return false;
            }
            publish({ writeError: null });
            await this.refresh();
            return true;
        },

        get hasToken() { return token !== null; },

        async saveToken(text) {
            const next = typeof text === 'string' ? text.trim() : '';
            if (!next || /\s/.test(next)) return false;
            await tokenReady;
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
            publish({ token: tokenState(token), writeError: null });
            await probeAgain();
            return true;
        },

        async removeToken() {
            await tokenReady;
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
            publish({ token: NO_TOKEN_STATE, writeError: null });
            await probeAgain();
            return true;
        },

        clearWriteError() {
            if (store.get().writeError === null) return;
            publish({ writeError: null });
        },

        stop() { store.destroy(); },
    };
}

export function pluginHasSettings(manifest) {
    const schema = manifest && typeof manifest.settings === 'object' ? manifest.settings : null;
    return Boolean(schema) && Object.keys(schema).length > 0;
}

export function settingFields(manifest, values) {
    const schema = manifest && typeof manifest.settings === 'object' ? manifest.settings : null;
    if (!schema) return Object.freeze([]);
    return Object.freeze(Object.entries(schema).map(([key, spec]) => {
        const secure = spec?.secure === true;
        const raw = values ? values[key] : undefined;
        const state = secureState(raw);
        return Object.freeze({
            key,
            type: spec?.type ?? null,
            label: typeof spec?.label === 'string' && spec.label.trim() !== '' ? spec.label.trim() : null,
            description: typeof spec?.description === 'string' ? spec.description : '',
            secure,
            supported: SETTING_TYPES.includes(spec?.type),
            value: state === null ? raw : undefined,
            isSet: state,
            /** The manifest's own default, for a field the server has never been given. */
            fallback: spec?.default,
            min: spec?.type === 'number' && Number.isFinite(spec?.min) ? spec.min : null,
            max: spec?.type === 'number' && Number.isFinite(spec?.max) ? spec.max : null,
            unit: spec?.type === 'number' && typeof spec?.unit === 'string' ? spec.unit.trim() : '',
        });
    }));
}

export function secureState(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const keys = Object.keys(value);
    if (keys.length !== 1 || keys[0] !== 'isSet') return null;
    return typeof value.isSet === 'boolean' ? value.isSet : null;
}

/** Fields whose declared type this skin has no control for. Reported, never hidden. */
export function unsupportedSettings(manifest) {
    return settingFields(manifest, null).filter((field) => !field.supported);
}
