import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const PROBE_KEY = 'POST /plugins/decal-manage-probe*/disable';

const NOTES = {
    refused: 'Decaid Lab requires authorization for plugin changes, so this skin only shows the values. '
        + 'To change them here, turn off Require authorization for extension management in Decaid Lab.',
    origin: 'Decaid Lab does not accept plugin changes from this page address, so this skin only shows the values. '
        + 'Open this skin from Decaid Lab to change them here.',
    unreachable: 'Decaid Lab did not answer when this skin asked if it may change plugins, so this skin only shows '
        + 'the values. It asks again when the connection comes back.',
};

const WEATHER = {
    id: 'weather.reaplugin',
    name: 'Weather',
    author: 'Decent Espresso',
    description: 'Shows the local forecast on the skin.',
    version: '1.1.0',
    apiVersion: 1,
    settings: {
        Location: { type: 'string', label: 'Location', description: 'Town or suburb for the forecast.' },
        RefreshMinutes: {
            type: 'number',
            label: 'Refresh every (minutes)',
            description: 'How often the forecast is read again.',
            default: 30,
        },
        Units: { type: 'string', label: 'Units', description: 'metric or imperial.', default: 'metric' },
    },
    api: [{ id: 'weather', type: 'websocket', data: {} }],
    loaded: true,
    autoLoad: true,
};

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const withSettings = (setup, fn) => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(STAGE, MODULES);
    await page.evalFn(() => window.__settings.mount().then(() => true));
    await page.evalFn(setup, WEATHER);
    assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
    await fn(page);
    assert.deepEqual(page.pageErrors, [], 'and run without throwing');
});

const show = async (page, leafId) => {
    await page.evalFn(async (l) => {
        await window.__settings.selectCategory('extensions');
        await window.__settings.selectLeaf(l);
        return true;
    }, leafId);
    await page.settle();
};

const listState = (page) => page.evalFn(() => {
    const root = window.__settings.bespokeEl().shadowRoot;
    const note = root.getElementById('plugins-manage-elsewhere');
    return {
        note: note?.textContent.trim() ?? null,
        reason: note?.dataset.manage ?? null,
        disabled: [...root.querySelectorAll('.plugin ui-switch')].map((control) => control.hasAttribute('disabled')),
    };
});

const openDialog = async (page, id) => {
    await page.evalFn(async (which) => {
        window.__settings.bespokeEl().shadowRoot
            .querySelector(`.plugin[data-plugin="${which}"] .plugin-settings`).click();
        await new Promise((r) => setTimeout(r, 120));
        return true;
    }, id);
    await page.settle();
};

const allow = (_weather) => { window.__settings.pluginProbe(404); return true; };
const allowWithWeather = (weather) => {
    window.__settings.pluginProbe(404);
    window.__settings.addPlugin(weather, { Location: 'Hobart' });
    return true;
};

describe('the plugin pages follow the answer of the probe', () => {
    test('a probe answered 404: one probe, no note, and every switch can be used', () => withSettings(allow, async (page) => {
        await show(page, 'extensions-plugins');
        const drawn = await listState(page);
        assert.equal(drawn.note, null);
        assert.ok(drawn.disabled.length > 0);
        assert.ok(drawn.disabled.every((value) => value === false), `no switch is disabled: ${drawn.disabled}`);
        const wire = await page.evalFn(() => window.__settings.wire());
        assert.equal(wire.filter((key) => key === PROBE_KEY).length, 1);
    }));

    for (const [reason, status, body] of [
        ['refused', 401, null],
        ['refused', 403, { error: 'Token is not scoped for extensions:manage' }],
        ['origin', 403, { error: 'Extension management is not allowed from this browser origin' }],
        ['unreachable', 503, null],
    ]) {
        test(`a probe answered ${status} (${reason}): the note says why, and every switch is disabled`, () => withSettings(
            new Function(`window.__settings.pluginProbe(${status}, ${JSON.stringify(body)}); return true;`),
            async (page) => {
                await show(page, 'extensions-plugins');
                const drawn = await listState(page);
                assert.equal(drawn.reason, reason);
                assert.equal(drawn.note, NOTES[reason]);
                assert.ok(drawn.disabled.every(Boolean));
            },
        ));
    }
});

describe('with plugin changes allowed, each write reaches the app', () => {
    test('the enable switch disables and enables a plugin', () => withSettings(allow, async (page) => {
        await show(page, 'extensions-plugins');
        const flip = () => page.evalFn(async () => {
            window.__settings.bespokeEl().shadowRoot
                .querySelector('.plugin[data-plugin="visualizer.reaplugin"] ui-switch').click();
            await new Promise((r) => setTimeout(r, 150));
            return true;
        });
        await flip();
        await page.settle();
        await flip();
        await page.settle();
        const wire = await page.evalFn(() => window.__settings.wire());
        assert.deepEqual(wire.filter((key) => /^POST \/plugins\/visualizer\.reaplugin\/(enable|disable)$/.test(key)), [
            'POST /plugins/visualizer.reaplugin/disable',
            'POST /plugins/visualizer.reaplugin/enable',
        ]);
        const refusal = await page.evalFn(() => !!window.__settings.bespokeEl().shadowRoot.getElementById('plugins-refusal'));
        assert.equal(refusal, false);
    }));

    test('a switch answered 401 shows the reason and makes the page read only', () => withSettings(allow, async (page) => {
        await page.evalFn(() => window.__settings.failRoute('POST /plugins/visualizer.reaplugin/disable', true,
            { status: 401, body: { error: 'Missing or malformed bearer token' } }));
        await show(page, 'extensions-plugins');
        await page.evalFn(async () => {
            window.__settings.bespokeEl().shadowRoot
                .querySelector('.plugin[data-plugin="visualizer.reaplugin"] ui-switch').click();
            await new Promise((r) => setTimeout(r, 150));
            return true;
        });
        await page.settle();
        const drawn = await listState(page);
        assert.equal(drawn.reason, 'refused');
        assert.equal(drawn.note, NOTES.refused);
        assert.ok(drawn.disabled.every(Boolean));
        const refusal = await page.evalFn(() => !!window.__settings.bespokeEl().shadowRoot.getElementById('plugins-refusal'));
        assert.equal(refusal, true);
    }));

    test('the weather settings show the manifest labels, help text and defaults, and save the location', () => withSettings(
        allowWithWeather,
        async (page) => {
            await show(page, 'extensions-plugins');
            await openDialog(page, 'weather.reaplugin');
            const rows = await page.evalFn(() => [...window.__settings.bespokeEl().shadowRoot
                .querySelectorAll('#plugin-settings .form-row[data-field]')].map((row) => ({
                key: row.dataset.field,
                heading: row.querySelector('.sw-label .ui-heading')?.textContent.trim() ?? null,
                help: row.querySelector('.sw-label .ui-caption')?.textContent.trim() ?? null,
                value: row.querySelector('ui-text-field')?.value ?? null,
            })));
            assert.deepEqual(rows, [
                { key: 'Location', heading: 'Location', help: 'Town or suburb for the forecast.', value: 'Hobart' },
                {
                    key: 'RefreshMinutes',
                    heading: 'Refresh every (minutes)',
                    help: 'How often the forecast is read again.',
                    value: '30',
                },
                { key: 'Units', heading: 'Units', help: 'metric or imperial.', value: 'metric' },
            ]);
            await page.evalFn(() => {
                const row = window.__settings.bespokeEl().shadowRoot.querySelector('[data-field="Location"]');
                const control = row.querySelector('ui-text-field');
                control.value = 'Perth';
                control.dispatchEvent(new CustomEvent('change', { bubbles: true, composed: true }));
                return true;
            });
            await page.settle();
            await page.evalFn(async () => {
                window.__settings.bespokeEl().shadowRoot.getElementById('plugin-save').click();
                await new Promise((r) => setTimeout(r, 150));
                return true;
            });
            await page.settle();
            const wire = await page.evalFn(() => window.__settings.wire());
            assert.equal(wire.filter((key) => key === 'POST /plugins/weather.reaplugin/settings').length, 1);
            const stored = await page.evalFn(() => window.__settings.pluginSettings('weather.reaplugin'));
            assert.equal(stored.Location, 'Perth');
        },
    ));
});
