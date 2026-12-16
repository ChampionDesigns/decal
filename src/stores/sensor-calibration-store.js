/**
 * DE1 sensor calibration over GET and PUT /machine/calibration/<target>.
 */

import { monotonicNow } from '../lib/monotonic.js';
import { callRoute } from '../data/rea-routes.js';
import { createStore } from './store.js';
import { READING_FRESHNESS, freshnessOf } from '../lib/feed-freshness.js';
import {
    SENSOR_TARGETS, SAMPLE_WINDOW_MS, averageReadings, correctionBody, readCalibrationValue,
    readingOf, resetBody, sameCalibration, sensorTarget,
} from '../lib/sensor-calibration.js';

const NOOP_LOGGER = Object.freeze({ debug() {}, info() {}, warn() {}, error() {} });

export const SENSOR_LOAD = Object.freeze({
    NOT_LOADED: 'notLoaded',
    LOADING: 'loading',
    READY: 'ready',
    UNAVAILABLE: 'unavailable',
});

export const SENSOR_OUTCOME = Object.freeze({
    WRITTEN: 'written',
    REFUSED: 'refused',
    FAILED: 'failed',
    UNSUPPORTED: 'unsupported',
    BUSY: 'busy',
    INVALID: 'invalid',
});

const LIVE_REPAINT_MS = 1000;

const emptyTarget = () => Object.freeze({
    load: SENSOR_LOAD.NOT_LOADED, current: null, factory: null, captured: null,
});

const emptyState = (generation = 0) => ({
    generation,
    targets: Object.freeze(Object.fromEntries(SENSOR_TARGETS.map((t) => [t.id, emptyTarget()]))),
    live: Object.freeze({}),
    writing: null,
    result: null,
    version: 0,
});

export function createSensorCalibrationStore({
    transport,
    machineClass = () => null,
    logger = NOOP_LOGGER,
    now = monotonicNow,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createSensorCalibrationStore: a transport must be injected (see createReaTransport)');
    }
    const log = logger.scope ? logger.scope('sensor-calibration') : logger;
    const store = createStore(emptyState(), { label: 'sensor-calibration', logger: log, freeze: false });

    let epoch = 0;
    let samples = [];
    let repaintedAt = -Infinity;
    let loading = null;
    let sending = false;
    const seen = new WeakSet();
    const unwatchers = new Set();

    const publish = (patch) => store.set({ ...store.get(), ...patch, version: store.get().version + 1 });
    const supported = () => machineClass() === 'de1';

    function patchTarget(id, patch) {
        const targets = store.get().targets;
        return publish({
            targets: Object.freeze({ ...targets, [id]: Object.freeze({ ...targets[id], ...patch }) }),
        });
    }

    async function readOne(id, source) {
        const result = await callRoute(transport, 'getMachineCalibrationByTarget', {
            params: { target: id },
            query: { source },
        });
        if (!result.ok) {
            log.info(`sensor calibration read ${id} ${source}: ${result.status ?? 'no status'}`);
            return null;
        }
        return readCalibrationValue(result.data, id);
    }

    async function readTarget(id, asOf) {
        patchTarget(id, { load: SENSOR_LOAD.LOADING });
        const current = await readOne(id, 'current');
        const factory = current === null ? null : await readOne(id, 'factory');
        if (asOf !== epoch) return null;
        patchTarget(id, {
            load: current === null ? SENSOR_LOAD.UNAVAILABLE : SENSOR_LOAD.READY,
            current,
            factory,
        });
        return { current, factory };
    }

    function windowed(at) {
        samples = samples.filter((sample) => at - sample.at <= SAMPLE_WINDOW_MS && sample.at <= at);
        return samples;
    }

    function liveAt(at) {
        const kept = windowed(at);
        const latest = kept.length ? kept[kept.length - 1].snapshot : null;
        return Object.freeze(Object.fromEntries(SENSOR_TARGETS.map((t) => [t.id, readingOf(t, latest)])));
    }

    function dropSamples() {
        samples = [];
        repaintedAt = -Infinity;
        const live = store.get().live;
        if (Object.values(live).every((value) => value === null || value === undefined)) return store.get();
        return publish({ live: Object.freeze(Object.fromEntries(SENSOR_TARGETS.map((t) => [t.id, null]))) });
    }

    async function put(id, body, asOf) {
        dropSamples();
        sending = true;
        let result;
        try {
            result = await callRoute(transport, 'putMachineCalibrationByTarget', {
                params: { target: id },
                body,
            });
        } finally {
            sending = false;
        }
        if (asOf !== epoch) return SENSOR_OUTCOME.FAILED;
        if (result.ok) return SENSOR_OUTCOME.WRITTEN;
        log.warn(`sensor calibration write ${id} refused: ${result.status ?? 'no status'}`);
        return result.status === 400 ? SENSOR_OUTCOME.REFUSED : SENSOR_OUTCOME.FAILED;
    }

    async function guarded(id, run) {
        const target = sensorTarget(id);
        if (!target) return finish(id, SENSOR_OUTCOME.INVALID);
        if (!supported()) return finish(id, SENSOR_OUTCOME.UNSUPPORTED);
        if (store.get().writing !== null) return Object.freeze({ ok: false, outcome: SENSOR_OUTCOME.BUSY });
        const asOf = epoch;
        publish({ writing: id, result: null });
        try {
            const outcome = await run(target, asOf);
            if (asOf !== epoch) return Object.freeze({ ok: false, outcome: SENSOR_OUTCOME.FAILED });
            if (outcome === SENSOR_OUTCOME.WRITTEN || outcome === SENSOR_OUTCOME.FAILED) {
                patchTarget(id, { captured: null });
                await readTarget(id, asOf);
            }
            return finish(id, outcome);
        } finally {
            if (asOf === epoch) publish({ writing: null });
        }
    }

    function matches(values, shown, keys) {
        if (!values) return false;
        if (Number.isInteger(shown.generation) && shown.generation !== store.get().generation) return false;
        return keys.every((key) => sameCalibration(values[key], shown[key]));
    }

    function finish(id, outcome) {
        publish({ result: Object.freeze({ target: id, outcome }) });
        return Object.freeze({ ok: outcome === SENSOR_OUTCOME.WRITTEN, outcome });
    }

    const api = {
        subscribe: (listener) => store.subscribe(listener),
        get: () => store.get(),
        supported,

        load() {
            if (!supported()) return Promise.resolve(store.get());
            if (loading !== null && loading.epoch === epoch) return loading.promise;
            const asOf = epoch;
            const promise = (async () => {
                try {
                    for (const target of SENSOR_TARGETS) {
                        await readTarget(target.id, asOf);
                        if (asOf !== epoch) break;
                    }
                    return store.get();
                } finally {
                    if (loading?.promise === promise) loading = null;
                }
            })();
            loading = { epoch: asOf, promise };
            return promise;
        },

        observe(snapshot) {
            if (!snapshot || snapshot.ok !== true || seen.has(snapshot)) return;
            seen.add(snapshot);
            if (sending) return;
            const at = now();
            samples.push({ at, snapshot });
            windowed(at);
            if (at - repaintedAt < LIVE_REPAINT_MS) return;
            repaintedAt = at;
            publish({ live: liveAt(at) });
        },

        reading(id, at = now()) {
            const target = sensorTarget(id);
            if (!target) return null;
            return averageReadings(
                windowed(at).map((sample) => ({ at: sample.at, value: readingOf(target, sample.snapshot) })),
                at,
            );
        },

        capture(id) {
            const value = api.reading(id);
            if (!sensorTarget(id)) return null;
            patchTarget(id, { captured: value });
            return value;
        },

        clearCapture(id) {
            if (!sensorTarget(id)) return;
            patchTarget(id, { captured: null });
        },

        correct(id, measured, shown = null) {
            return guarded(id, async (target, asOf) => {
                const entry = store.get().targets[id];
                if (shown && !matches(entry, shown, ['current', 'captured'])) return SENSOR_OUTCOME.INVALID;
                const body = correctionBody(target, {
                    current: entry.current, reported: entry.captured, measured,
                });
                if (body === null) return SENSOR_OUTCOME.INVALID;
                return put(id, body, asOf);
            });
        },

        resetToFactory(id, shown = null) {
            return guarded(id, async (target, asOf) => {
                const fresh = await readTarget(id, asOf);
                if (asOf !== epoch) return SENSOR_OUTCOME.FAILED;
                if (shown && !matches(fresh, shown, ['current', 'factory'])) return SENSOR_OUTCOME.INVALID;
                const body = resetBody(target, fresh ?? {});
                if (body === null) return SENSOR_OUTCOME.INVALID;
                return put(id, body, asOf);
            });
        },

        lapse() {
            dropSamples();
            const targets = store.get().targets;
            if (Object.values(targets).every((entry) => entry.captured === null)) return store.get();
            return publish({
                targets: Object.freeze(Object.fromEntries(Object.entries(targets)
                    .map(([id, entry]) => [id, Object.freeze({ ...entry, captured: null })]))),
            });
        },

        watch(feed) {
            if (!feed || typeof feed.subscribe !== 'function') return () => {};
            const off = feed.subscribe((state) => {
                if (freshnessOf(state) !== READING_FRESHNESS.FRESH) api.lapse();
            });
            const unwatch = () => {
                if (!unwatchers.delete(unwatch)) return;
                if (typeof off === 'function') off();
            };
            unwatchers.add(unwatch);
            return unwatch;
        },

        clearResult() {
            if (store.get().result === null) return store.get();
            return publish({ result: null });
        },

        forget() {
            epoch += 1;
            samples = [];
            repaintedAt = -Infinity;
            store.set(emptyState(store.get().generation + 1));
        },

        stop() {
            epoch += 1;
            samples = [];
            for (const unwatch of [...unwatchers]) unwatch();
            store.destroy();
        },
    };

    return api;
}
