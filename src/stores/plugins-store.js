/**
 * The installed plugins, their on/off state and their settings.
 */

import { buildPath, callRoute, routeById } from '../data/rea-routes.js';
import { MANAGE, createManageToken, manageVerdict, refusalReason, refusedFor } from './manage-access.js';
import { createStore } from './store.js';

export { MANAGE, MANAGE_REASON, MANAGE_TOKEN_KEY } from './manage-access.js';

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

/**
 * The plugin id of the probe. The app refuses a plugin id that holds a character Windows
 * cannot use in a file name, so no installed plugin can have this id, and a disable for it
 * is answered 404 with nothing changed. Without authorization the answer is 401 or 403.
 */
export const MANAGE_PROBE_PLUGIN_ID = 'decal-manage-probe*';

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
    token: Object.freeze({ saved: false, tail: '' }),
});

function hostOf(transport) {
    try {
        return new URL(transport.url('/')).origin;
    } catch {
        return null;
    }
}

export function createPluginsStore({ transport, logger = null, tokenStore = null, manageToken = null } = {}) {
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
    const manager = manageToken ?? createManageToken({ tokenStore, host: hostOf(transport) });
    const canManage = () => store.get().manage === MANAGE.ALLOWED;

    const manageCall = (id, options, how) => manager.call(transport, id, options, how);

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

    if (manager.saved) publish({ token: manager.state() });
    const unwatchToken = manager.subscribe(() => publish({ token: manager.state() }));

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

    const probeOnce = (bare) => manageCall('postPluginsByIdDisable', {
        params: { id: MANAGE_PROBE_PLUGIN_ID },
        body: {},
    }, { bare });

    async function askApp(round) {
        let answer = await probeOnce(true);
        if (round !== manageRound) return;
        const first = manageVerdict(answer.result);
        if (first === MANAGE.ALLOWED) manager.require(false);
        if (first === MANAGE.REFUSED) {
            manager.require(true);
            if (manager.saved) {
                answer = await probeOnce(false);
                if (round !== manageRound) return;
            }
        }
        const { result, sent: withToken } = answer;
        const manage = manageVerdict(result);
        if (manage !== MANAGE.ALLOWED && log && log.warn) {
            log.warn(`plugin changes are not allowed: ${manage} (${result.status ?? result.kind})`);
        }
        manager.renew();
        publish({ manage, manageReason: refusalReason(result, withToken) });
    }

    function probe() {
        if (probing && probingRound === manageRound) return probing;
        const round = ++manageRound;
        probingRound = round;
        probesSent += 1;
        const sent = askApp(round).finally(() => { if (probing === sent) probing = null; });
        probing = sent;
        return sent;
    }

    function noteRefusal(result, withToken, ticket) {
        const refused = refusedFor(result);
        if (!refused) return;
        if (!manager.current(ticket)) return;
        if (refused === MANAGE.REFUSED && !withToken && manager.saved) {
            void probeAgain();
            return;
        }
        manageRound += 1;
        publish({ manage: refused, manageReason: refusalReason(result, withToken) });
    }

    function probeAgain() {
        manageRound += 1;
        probing = null;
        return probe();
    }

    async function sendChange(id, options) {
        let answer = await manageCall(id, options);
        const refused = refusedFor(answer.result);
        if (!refused) return answer;
        if (manager.current(answer.ticket)) {
            if (refused !== MANAGE.REFUSED || answer.sent || !manager.saved) {
                noteRefusal(answer.result, answer.sent, answer.ticket);
                return answer;
            }
            await probeAgain();
        } else if (probing) {
            await probing;
        }
        if (!canManage()) return answer;
        if (log && log.info) log.info(`${id} refused before the last check of the app; sent once more`);
        answer = await manageCall(id, options);
        if (refusedFor(answer.result)) noteRefusal(answer.result, answer.sent, answer.ticket);
        return answer;
    }

    function failedWrite(answer) {
        if (refusedFor(answer.result) && !manager.current(answer.ticket)) return;
        publish({ writeError: answer.result });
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
            const answer = await sendChange('postPluginsByIdSettings', { params: { id }, body: patch });
            const { result } = answer;
            if (!result.ok) {
                if (log && log.warn) log.warn(`plugin settings write refused for ${id}`);
                failedWrite(answer);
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

        unstageSetting(id, key) {
            const drafts = store.get().drafts;
            if (!drafts[id] || !Object.hasOwn(drafts[id], key)) return false;
            const left = { ...drafts[id] };
            delete left[key];
            publishDrafts({ ...drafts, [id]: left });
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
            const answer = await sendChange(
                enabled ? 'postPluginsByIdEnable' : 'postPluginsByIdDisable',
                { params: { id }, body: {} },
            );
            const { result } = answer;
            if (!result.ok) {
                if (log && log.warn) log.warn(`plugin ${enabled ? 'enable' : 'disable'} refused for ${id}`);
                failedWrite(answer);
                return false;
            }
            publish({ writeError: null });
            await this.refresh();
            return true;
        },

        get hasToken() { return manager.saved; },

        /** The token this store sends, for another store that changes the same app. */
        get manageToken() { return manager; },

        /** A change refused by the app, sent by another store with the same token. */
        reportRefusal(result, withToken, ticket) { noteRefusal(result, withToken, ticket); },

        /** Send a change for another store: with the token when the app asks for it, and once more after a refusal that a new check of the app clears. */
        sendChange,

        /** Read the saved token again, after another page changed it. */
        async reloadToken() {
            if (!(await manager.reload())) return false;
            publish({ writeError: null });
            await probeAgain();
            return true;
        },

        async saveToken(text) {
            if (!(await manager.save(text))) return false;
            publish({ writeError: null });
            await probeAgain();
            return true;
        },

        async removeToken() {
            if (!(await manager.remove())) return false;
            publish({ writeError: null });
            await probeAgain();
            return true;
        },

        clearWriteError() {
            if (store.get().writeError === null) return;
            publish({ writeError: null });
        },

        stop() {
            unwatchToken();
            store.destroy();
        },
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
