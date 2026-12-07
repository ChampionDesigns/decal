/**
 * When this skin cannot change plugins, each plugin setting shows its value as text marked
 * read only, under a note that says why and where to change it. No row draws a control.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const NOTE = 'Decaid Lab requires authorization for plugin changes, so this skin only shows the values. '
    + 'To change them here, turn off Require authorization for extension management in Decaid Lab.';
const WRITES = /^(POST \/plugins\/(?!decal-manage-probe\*\/)[^/]+\/(enable|disable|settings)|DELETE \/plugins\/)/;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readForm = (root) => {
    const inside = (inner, outer) => inner.left >= outer.left - 0.5 && inner.right <= outer.right + 0.5
        && inner.top >= outer.top - 0.5 && inner.bottom <= outer.bottom + 0.5;
    const rows = [...root.querySelectorAll('#plugin-state .form-row, #plugin-settings .form-row')].map((row) => {
        const value = row.querySelector('[data-read-only]');
        const box = value?.getBoundingClientRect();
        return {
            key: row.dataset.field ?? 'enable',
            text: value?.querySelector('.ui-body')?.textContent.trim() ?? null,
            caption: value?.querySelector('.ui-caption')?.textContent.trim() ?? null,
            controls: row.querySelectorAll('ui-switch, ui-text-field, input, ui-button').length,
            drawn: !!box && box.width > 0 && box.height > 0 && inside(box, row.getBoundingClientRect()),
        };
    });
    return {
        rows,
        note: root.getElementById('plugin-manage-elsewhere')?.textContent.trim() ?? null,
        save: !!root.getElementById('plugin-save'),
    };
};

const assertReadOnly = (drawn, where) => {
    assert.ok(drawn.rows.length > 1, `${where}: the enable row and the settings are drawn`);
    for (const row of drawn.rows) {
        assert.equal(row.controls, 0, `${where}: ${row.key} draws no control`);
        assert.equal(row.caption, 'Read only', `${where}: ${row.key} says it is read only`);
        assert.ok(row.text, `${where}: ${row.key} shows a value`);
        assert.ok(row.drawn, `${where}: ${row.key} shows its value inside its row`);
    }
    assert.equal(drawn.note, NOTE, `${where}: the note says why and where to change it`);
    assert.equal(drawn.save, false, `${where}: there is nothing to save`);
};

for (const geometry of [BENCH, FLOOR]) {
    describe(`plugin settings are read only @ ${geometry.name}`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__settings.mount().then(() => true));
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const show = async (categoryId, leafId) => {
            await page.evalFn(async (c, l) => {
                await window.__settings.selectCategory(c);
                await window.__settings.selectLeaf(l);
                return true;
            }, categoryId, leafId);
            await page.settle();
        };

        test('the Visualizer page shows every value as read-only text', async () => {
            await show('extensions', 'extensions-visualizer');
            const drawn = await page.evalFn(
                (fn) => (0, eval)(`(${fn})`)(window.__settings.bespokeEl().shadowRoot),
                readForm.toString(),
            );
            assertReadOnly(drawn, 'Visualizer page');
            const values = Object.fromEntries(drawn.rows.map((row) => [row.key, row.text]));
            assert.equal(values.enable, 'On', 'the Visualizer plugin loads on start in the fixture');
            assert.equal(values.Username, 'ben');
            assert.equal(values.Password, 'Hidden', 'a stored secret is never shown');
            assert.equal(values.LengthThreshold, '5');
            const wire = await page.evalFn(() => window.__settings.wire());
            assert.deepEqual(wire.filter((key) => WRITES.test(key)), []);
        });

        test('a plugin settings dialog shows every value as read-only text', async () => {
            await show('extensions', 'extensions-plugins');
            const drawn = await page.evalFn(async (fn) => {
                const el = window.__settings.bespokeEl();
                el.shadowRoot
                    .querySelector('.plugin[data-plugin="visualizer.reaplugin"] .plugin-settings')
                    .click();
                await new Promise((r) => setTimeout(r, 120));
                const out = (0, eval)(`(${fn})`)(el.shadowRoot);
                el.shadowRoot.getElementById('plugin-settings-dialog')
                    ?.dispatchEvent(new CustomEvent('open-change', { detail: { open: false } }));
                await new Promise((r) => setTimeout(r, 60));
                return out;
            }, readForm.toString());
            assertReadOnly(drawn, 'plugin dialog');
            const wire = await page.evalFn(() => window.__settings.wire());
            assert.deepEqual(wire.filter((key) => WRITES.test(key)), []);
        });
    });
}
