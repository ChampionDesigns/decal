import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const LIVE = ['/src/screens/live-screen.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"><live-screen></live-screen></div>';
const geometry = GATE_A_GEOMETRIES[0];
const PROBE_KEY = 'POST /plugins/decal-manage-probe*/disable';

const FRESH = Object.freeze({
    ok: true, place: 'Brunswick, Victoria, Australia', ageMinutes: 3,
    isDay: true, code: 2, temperature: 21.4, units: 'metric', high: 26, low: 12,
    periods: [
        { id: 'am', label: 'AM', probability: 20, amount: 0.2 },
        { id: 'pm', label: 'PM', probability: 70, amount: 4.2 },
        { id: 'night', label: 'NIGHT', probability: 35, amount: 1.1 },
    ],
});

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const withLive = (probeStatus, fn) => browser.withPage({ geometry }, async (page) => {
    await page.mount(STAGE, LIVE);
    await page.settle(6);
    await page.evalFn(async (status) => {
        const { createWeatherStore } = await import('/src/stores/weather-store.js');
        const { createPluginsStore } = await import('/src/stores/plugins-store.js');
        const { reaSuccess, reaFailure } = await import('/src/data/rea-errors.js');
        const { r2MachineLimits } = await import('/src/data/adapters-r.js');
        let listener = null;
        const sockets = {
            channel: () => ({ subscribe: (f) => { listener = f; return () => { listener = null; }; } }),
        };
        const weather = createWeatherStore({ sockets });
        weather.attach();
        window.__requests = [];
        const stored = { Location: 'Brunswick, Victoria, Australia' };
        const manifest = {
            id: 'weather.reaplugin',
            name: 'Weather',
            autoLoad: true,
            settings: { Location: { type: 'string', label: 'Location' } },
        };
        const transport = {
            socketUrl: () => 'ws://test',
            url: (path) => `http://test${path}`,
            async request(path, { method = 'GET', body } = {}) {
                const key = `${method} ${path}`;
                window.__requests.push([key, body ?? null]);
                if (key === 'GET /plugins') return reaSuccess({ status: 200, data: [{ ...manifest }], method, url: path });
                if (key === 'POST /plugins/decal-manage-probe*/disable') {
                    return reaFailure('http', { status, message: 'probe', method, url: path });
                }
                if (key === 'POST /plugins/weather.reaplugin/settings') {
                    Object.assign(stored, body);
                    return reaSuccess({ status: 200, data: { ...stored }, method, url: path });
                }
                return reaFailure('http', { status: 503, message: 'no recording', method, url: path });
            },
        };
        const plugins = createPluginsStore({ transport });
        await plugins.load();
        const screen = window.__h.q('live-screen');
        screen.limits = r2MachineLimits(['cupWarmer']).value;
        screen.boot = { weather, plugins };
        await screen.updateComplete;
        window.__send = (frame) => listener && listener(frame);
    }, probeStatus);
    await page.settle(4);
    await page.evalFn((r) => window.__send(r), FRESH);
    await page.settle(4);
    await page.click('live-screen >>> ui-weather-corner >>> .card');
    await page.settle(4);
    assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
    await fn(page);
    assert.deepEqual(page.pageErrors, [], 'and run without throwing');
});

const modalState = (page) => page.evalFn(() => {
    const modal = window.__h.q('live-screen').shadowRoot.querySelector('weather-modal');
    return { open: Boolean(modal), locked: modal ? modal.locked : null };
});

describe('the weather location on Live follows the answer of the plugin probe', () => {
    test('a probe answered 404: the location can be set, and the plugin settings get it', () => withLive(404, async (page) => {
        assert.deepEqual(await modalState(page), { open: true, locked: false });
        await page.click('live-screen >>> weather-modal >>> .place .save');
        await page.settle(2);
        await page.evalFn(() => {
            window.__h.q('live-screen').shadowRoot.querySelector('weather-modal')
                .shadowRoot.querySelector('#place').value = 'Fitzroy, AU';
        });
        await page.click('live-screen >>> weather-modal >>> .place .save');
        await page.settle(4);
        const requests = await page.eval('window.__requests');
        const writes = requests.filter(([key]) => !key.startsWith('GET '));
        assert.deepEqual(writes, [
            [PROBE_KEY, {}],
            ['POST /plugins/weather.reaplugin/settings', { Location: 'Fitzroy, AU' }],
        ]);
    }));

    test('a probe answered 401: the location is locked and nothing is written', () => withLive(401, async (page) => {
        assert.deepEqual(await modalState(page), { open: true, locked: true });
        const requests = await page.eval('window.__requests');
        assert.deepEqual(requests.filter(([key]) => !key.startsWith('GET ')).map(([key]) => key), [PROBE_KEY]);
    }));
});
