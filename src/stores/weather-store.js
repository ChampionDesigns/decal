/**
 * The last reading from weather.reaplugin, held for the live screen.
 */

import { createStore } from './store.js';
import { MAX_AGE_MINUTES, WEATHER_ENDPOINT, WEATHER_PLUGIN_ID, sameReading } from '../lib/weather-model.js';
import { WS_CHANNELS, pluginEndpointPath } from '../data/rea-ws-channels.js';
import { WS_SIGNAL } from '../data/rea-sockets.js';

export { WEATHER_PLUGIN_ID, WEATHER_ENDPOINT } from '../lib/weather-model.js';

export const WEATHER_MAX_ATTEMPTS = 3;

const MINUTE_MS = 60000;

export function weatherPath(pluginId = WEATHER_PLUGIN_ID, endpoint = WEATHER_ENDPOINT) {
    return pluginEndpointPath(pluginId, endpoint);
}

/**
 * @param {{sockets: object, logger?: object, now?: Function, setTimer?: Function, clearTimer?: Function}} deps
 * @returns {{get: Function, subscribe: Function, attach: Function, detach: Function}}
 */
export function createWeatherStore({
    sockets = null,
    logger = null,
    now = Date.now,
    setTimer = setTimeout,
    clearTimer = clearTimeout,
} = {}) {
    const store = createStore(null, { label: 'weather', logger });
    let detach = null;
    let expiry = null;

    const stopExpiry = () => {
        if (expiry !== null) clearTimer(expiry);
        expiry = null;
    };

    let held = null;
    let last = null;
    let afterConnect = false;
    let stopSignals = null;

    const ageNow = (record) => record.age + Math.floor((now() - record.arrived) / MINUTE_MS);

    const armExpiry = () => {
        stopExpiry();
        if (!held) return;
        const { frame, age, arrived } = held;
        const wait = (MAX_AGE_MINUTES - age + 1) * MINUTE_MS - (now() - arrived);
        expiry = setTimer(() => {
            expiry = null;
            held = null;
            const waited = Math.round((now() - arrived) / MINUTE_MS);
            store.set({ ...frame, ageMinutes: age + waited });
        }, Math.max(0, wait));
    };

    const onFrame = (frame) => {
        if (!frame || typeof frame !== 'object') return;
        if (frame.ok !== true) {
            afterConnect = false;
            store.set(frame);
            held = null;
            armExpiry();
            return;
        }
        const stated = typeof frame.ageMinutes === 'number' && Number.isFinite(frame.ageMinutes)
            ? frame.ageMinutes
            : null;
        const replay = afterConnect;
        afterConnect = false;
        const known = replay && last && sameReading(last.frame, frame) ? ageNow(last) : null;
        if (known !== null && known > (stated ?? 0)) {
            last = { ...last, frame };
            store.set(stated === null ? frame : { ...frame, ageMinutes: known });
        } else {
            last = { frame, age: stated ?? 0, arrived: now() };
            store.set(frame);
        }
        held = ageNow(last) <= MAX_AGE_MINUTES ? last : null;
        armExpiry();
    };

    return {
        get: store.get,
        subscribe: store.subscribe,

        /** Open the socket. Safe to call twice; the second call is a no-op. */
        attach() {
            if (detach || !sockets || typeof sockets.channel !== 'function') return;
            const handle = sockets.channel({
                key: 'weather',
                path: weatherPath(),
                channel: WS_CHANNELS.pluginEndpoint,
                maxAttempts: WEATHER_MAX_ATTEMPTS,
            });
            afterConnect = true;
            stopSignals = handle && typeof handle.onSignal === 'function'
                ? handle.onSignal((signal) => {
                    if (signal && signal.kind === WS_SIGNAL.OPEN) afterConnect = true;
                })
                : null;
            detach = handle && typeof handle.subscribe === 'function'
                ? handle.subscribe(onFrame)
                : null;
            armExpiry();
        },

        detach() {
            if (typeof detach === 'function') detach();
            if (typeof stopSignals === 'function') stopSignals();
            detach = null;
            stopSignals = null;
            stopExpiry();
        },
    };
}
