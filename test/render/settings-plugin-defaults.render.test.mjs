import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe('the Visualizer page shows a value in every field it can', () => {
    let page;

    before(async () => {
        page = await browser.newPage({ geometry: BENCH });
        await page.mount(STAGE, MODULES);
        await page.evalFn(() => window.__settings.mount().then(() => true));
        assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        await page.evalFn(async () => {
            await window.__settings.selectCategory('extensions');
            await window.__settings.selectLeaf('extensions-visualizer');
            return true;
        });
        await page.settle();
    });

    after(async () => { await page?.close(); });

    const fields = () => page.evalFn(() => {
        const root = window.__settings.bespokeEl().shadowRoot;
        return Object.fromEntries([...root.querySelectorAll('#plugin-settings .form-row[data-field]')]
            .map((row) => {
                const value = row.querySelector('[data-read-only]');
                return [row.dataset.field, value
                    ? {
                        value: value.querySelector('.ui-body')?.textContent.trim() ?? null,
                        caption: value.querySelector('.ui-caption')?.textContent.trim() ?? null,
                        controls: row.querySelectorAll('ui-text-field, ui-switch').length,
                    }
                    : null];
            }));
    });

    test('a number the server never stored shows the plugin default', async () => {
        const drawn = await fields();
        assert.equal(drawn.LengthThreshold?.value, '5');
        assert.equal(drawn.BackSyncIntervalSeconds?.value, '300');
        for (const [key, row] of Object.entries(drawn)) {
            assert.equal(row?.caption, 'Read only', `${key} says it is read only`);
            assert.equal(row?.controls, 0, `${key} has no control`);
        }
    });

    test('a stored value still wins over the plugin default', async () => {
        const drawn = await fields();
        assert.equal(drawn.Username?.value, 'ben');
    });

    test('an empty text field with no default says it is not set', async () => {
        await page.evalFn(async () => {
            const id = 'visualizer.reaplugin';
            window.__settings.servePluginSettings(id, { Password: { isSet: false }, AutoUpload: true });
            await window.__settings.bespokeEl().deps.plugins.loadSettings(id);
            window.__settings.bespokeEl().requestUpdate();
            return true;
        });
        await page.settle();
        const drawn = await fields();
        assert.equal(drawn.Username?.value, 'Not set', 'the server holds no Username');
        assert.equal(drawn.Password?.value, 'Not set', 'no secret is stored');
        assert.equal(drawn.LengthThreshold?.value, '5', 'a field with a default shows the default');
        await page.evalFn(async () => {
            const id = 'visualizer.reaplugin';
            window.__settings.servePluginSettings(id, { Username: 'ben', Password: { isSet: true }, AutoUpload: true });
            await window.__settings.bespokeEl().deps.plugins.loadSettings(id);
            return true;
        });
    });

    test('a text field stored empty also says it is not set', async () => {
        await page.evalFn(async () => {
            const id = 'visualizer.reaplugin';
            window.__settings.servePluginSettings(id, { Username: '', Password: { isSet: true }, AutoUpload: true });
            await window.__settings.bespokeEl().deps.plugins.loadSettings(id);
            window.__settings.bespokeEl().requestUpdate();
            return true;
        });
        await page.settle();
        const drawn = await fields();
        assert.equal(drawn.Username?.value, 'Not set');
        assert.equal(drawn.Password?.value, 'Hidden', 'a stored secret is never shown');
        await page.evalFn(async () => {
            const id = 'visualizer.reaplugin';
            window.__settings.servePluginSettings(id, { Username: 'ben', Password: { isSet: true }, AutoUpload: true });
            await window.__settings.bespokeEl().deps.plugins.loadSettings(id);
            return true;
        });
    });

    test('the read-only note sits above the first control of the page', async () => {
        const drawn = await page.evalFn(() => {
            const root = window.__settings.bespokeEl().shadowRoot;
            const note = root.getElementById('plugin-manage-elsewhere');
            const first = root.getElementById('plugin-enabled');
            return {
                note: note ? note.getBoundingClientRect().top : null,
                first: first ? first.getBoundingClientRect().top : null,
            };
        });
        assert.ok(drawn.note !== null && drawn.first !== null);
        assert.ok(drawn.note < drawn.first,
            `the note (${drawn.note}) is drawn above the Enable value (${drawn.first})`);
    });
});
