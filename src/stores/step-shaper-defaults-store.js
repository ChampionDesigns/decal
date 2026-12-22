import { callRoute } from '../data/rea-routes.js';
import { freezeDeep } from '../data/rea-cache.js';
import { MACHINE_STATE } from '../data/machine-state.js';
import { createStore } from './store.js';
import { valueOf } from './feed-store.js';
import { freshnessOf, READING_FRESHNESS } from '../lib/feed-freshness.js';
import { BUILTIN_DEFAULTS as BUILTIN, DEFAULTS_SOURCE } from '../lib/step-shaper-defaults.js';
import { checkStepShaper } from '../lib/step-shaper-rules.js';

const BODY_VERSION = 2;

function shotNow(feedState) {
    if (freshnessOf(feedState) !== READING_FRESHNESS.FRESH) return null;
    const value = valueOf(feedState);
    if (!value || typeof value.state !== 'string') return null;
    return value.state === MACHINE_STATE.ESPRESSO;
}

function blockOf(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { block: null, why: 'no body' };
    if (data.version !== BODY_VERSION) return { block: null, why: `version ${JSON.stringify(data.version)}` };
    const result = checkStepShaper(data.settings);
    if (!result.ok) {
        const rules = result.errors.map((e) => `${e.field} ${e.rule}`).join(', ');
        return { block: null, why: rules || 'refused' };
    }
    return { block: freezeDeep(result.block), why: null };
}

export function createStepShaperDefaultsStore({ transport, machine = null, logger = null } = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createStepShaperDefaultsStore: a transport must be injected');
    }
    const log = logger;
    const store = createStore(BUILTIN, { label: 'stepShaperDefaults', logger: log });

    let epoch = 0;
    let connected = false;
    let due = false;
    let readingIn = -1;
    let editorReadUsed = false;
    let unwatch = null;
    let watching = false;

    function stopWatch() {
        watching = false;
        const stop = unwatch;
        unwatch = null;
        if (stop) stop();
    }

    function watch() {
        if (watching || !machine || typeof machine.subscribe !== 'function') return;
        watching = true;
        const stop = machine.subscribe(() => tryRead());
        if (watching) unwatch = stop;
        else stop();
    }

    function tryRead() {
        if (!connected || !due || readingIn === epoch) return;
        const shot = machine && typeof machine.get === 'function' ? shotNow(machine.get()) : false;
        if (shot !== false) {
            watch();
            return;
        }
        due = false;
        stopWatch();
        read(epoch);
    }

    async function read(mine) {
        readingIn = mine;
        let result;
        try {
            result = await callRoute(transport, 'getMachineStepShaperDefaults');
        } catch (error) {
            result = { ok: false, status: null, message: error && error.message };
        }
        if (mine !== epoch) return;
        readingIn = -1;
        if (result && result.ok && result.status === 200) {
            const { block, why } = blockOf(result.data);
            if (block) {
                store.set({ block, source: DEFAULTS_SOURCE.MACHINE });
                return;
            }
            if (log && log.warn) log.warn(`the machine default shaping block was refused (${why}); the built-in values stay`);
            useBuiltin();
            return;
        }
        if (result && result.status === 404) useBuiltin();
        if (log && log.info) {
            log.info(`the machine default shaping block was not read (${result && result.status !== null
                ? `status ${result.status}` : (result && result.message) || 'no answer'}); the built-in values stay`);
        }
    }

    function useBuiltin() {
        if (store.get() !== BUILTIN) store.set(BUILTIN);
    }

    function restart() {
        epoch += 1;
        due = false;
        readingIn = -1;
        editorReadUsed = false;
        stopWatch();
    }

    function reset() {
        restart();
        useBuiltin();
    }

    return {
        get: store.get,
        subscribe: store.subscribe,

        connect() {
            reset();
            connected = true;
            due = true;
            tryRead();
        },

        recover() {
            restart();
            connected = true;
            due = true;
            tryRead();
        },

        forget() {
            reset();
            connected = false;
        },

        ensure() {
            if (!connected || editorReadUsed || due || readingIn === epoch) return;
            if (store.get().source === DEFAULTS_SOURCE.MACHINE) return;
            editorReadUsed = true;
            due = true;
            tryRead();
        },

        destroy() {
            reset();
            connected = false;
        },
    };
}
