/**
 * Tablet preferences say that they are saved immediately, under a header whose Save and
 * Cancel cover only the machine fields.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const NOTE = 'Saved immediately.';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of [BENCH, FLOOR]) {
    describe(`saved immediately @ ${geometry.name}`, () => {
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

        const rowNotes = () => page.evalFn(() => {
            const leaf = document.querySelector('settings-screen').shadowRoot.getElementById('leaf').shadowRoot;
            return Object.fromEntries([...leaf.querySelectorAll('ui-settings-row[data-row]')].map((row) => {
                const note = row.shadowRoot.getElementById('note');
                const box = note?.getBoundingClientRect();
                return [row.dataset.row, {
                    text: note?.textContent.trim() ?? '',
                    drawn: Boolean(box && box.width > 0 && box.height > 0),
                }];
            }));
        });

        const band = () => page.evalFn(() => document.querySelector('settings-screen')
            .shadowRoot.getElementById('band').shadowRoot.getElementById('save').textContent.trim());

        test('every Screen Saver row is marked, and a change leaves the header with no count', async () => {
            await show('display', 'display-screen-saver');
            const notes = await rowNotes();
            assert.ok(Object.keys(notes).length >= 3, JSON.stringify(notes));
            for (const [id, note] of Object.entries(notes)) {
                assert.ok(note.text.includes(NOTE), `${id} reads ${note.text}`);
                assert.equal(note.drawn, true, `${id} draws its note`);
            }
            await page.evalFn(() => window.__settings.change('display-screen-saver-enabled', false));
            await page.settle();
            assert.equal(await band(), 'Save and close', 'the change is kept already, so nothing waits for Save');
        });

        test('on a mixed page only the stored row is marked', async () => {
            await show('machine', 'machine-water-tank');
            const notes = await rowNotes();
            assert.ok(notes['machine-water-tank-unit'].text.includes(NOTE));
            for (const id of ['machine-water-tank-temp', 'machine-water-tank-alert', 'machine-water-tank-preheat']) {
                assert.ok(notes[id], `${id} is drawn on this page`);
                assert.ok(!notes[id].text.includes(NOTE), `${id} waits for Save, so it has no note`);
            }
        });

        test('the theme bank is marked beside its heading', async () => {
            await show('display', 'display-skin');
            const theme = await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot;
                const note = root.getElementById('theme-note');
                const heading = root.getElementById('theme-label').getBoundingClientRect();
                const bank = root.getElementById('theme-bank').getBoundingClientRect();
                const box = note?.getBoundingClientRect();
                return note ? {
                    text: note.textContent.trim(),
                    below: box.top >= heading.bottom - 0.5,
                    beside: box.right <= bank.left + 0.5,
                    drawn: box.width > 0 && box.height > 0,
                } : null;
            });
            assert.deepEqual(theme, { text: NOTE, below: true, beside: true, drawn: true });
        });
    });
}
