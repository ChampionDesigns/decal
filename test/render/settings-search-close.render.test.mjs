/**
 * A search result that is opened closes the result list, and a search that finds
 * nothing sits on the column's own surface.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function settingsPage(page) {
    await page.eval("customElements.define('app-root', class extends HTMLElement {})");
    await page.mount('<app-root><div id="stage" style="block-size:100%;display:grid"></div></app-root>',
        ['/test/fixtures/settings-shell-fixture.js']);
    await page.eval(`(async () => {
        (await import('/src/lib/app-fit.js')).installFit(window);
        await __settings.mount();
        await __settings.capabilities((await import('/src/stores/capabilities-store.js')).SERVED_CAPABILITIES);
        await __settings.displayFrame({ brightness: 80, requestedBrightness: 80, wakeLockOverride: true });
        return true;
    })()`);
    await page.settle();
}

async function search(page, query) {
    await page.click('settings-screen >>> #search >>> #field >>> input');
    await page.press('a', { modifiers: 2 });
    await page.press('Backspace');
    if (query) await page.send('Input.insertText', { text: query });
    await page.settle();
}

const navState = (page) => page.eval(`(() => {
    const root = __settings.screen().shadowRoot;
    const search = root.getElementById('search');
    const input = search.shadowRoot.getElementById('field').shadowRoot.querySelector('input');
    return {
        rows: [...root.querySelectorAll('#nav ui-nav-row')].map((r) => r.dataset.kind + ':' + r.dataset.id),
        current: [...root.querySelectorAll('#nav ui-nav-row[current]')].map((r) => r.dataset.id),
        value: search.value,
        input: input.value,
        leaf: __settings.screen().leafId,
    };
})()`);

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`settings search @ ${geometry.name}`, () => {
        test('opening a setting found by search closes the results and shows its category', () => browser.withPage({ geometry, theme: 'light' }, async (page) => {
            await settingsPage(page);
            const browse = (await navState(page)).rows;
            assert.ok(browse.every((row) => row.startsWith('category:')), 'the category list shows first');

            await search(page, 'brightness');
            assert.notDeepEqual((await navState(page)).rows, browse, 'the results replace the category list');
            await page.click('settings-screen >>> #nav [data-id="display-screen-brightness"]');
            await page.settle(8);
            const opened = await navState(page);
            assert.deepEqual(opened.rows, browse, 'the category list is back');
            assert.deepEqual(opened.current, ['display'], 'with the category of the result current');
            assert.equal(opened.value, '', 'the search is empty');
            assert.equal(opened.input, '');
            assert.equal(opened.leaf, 'display-screen', 'the page of the result is open');
            assert.equal(await page.eval(`__settings.screen().shadowRoot.getElementById('leaf').shadowRoot
                .querySelector('[data-row="display-screen-brightness"]').part.contains('search-match')`), true,
            'the setting found keeps its mark');
            assert.deepEqual(page.pageErrors, []);
        }));

        test('opening a page found by search closes the results too', () => browser.withPage({ geometry, theme: 'light' }, async (page) => {
            await settingsPage(page);
            const browse = (await navState(page)).rows;
            await search(page, 'steam');
            await page.click('settings-screen >>> #nav ui-nav-row[data-kind="leaf"][data-id="machine-steam"]');
            await page.settle(8);
            const opened = await navState(page);
            assert.deepEqual(opened.rows, browse, 'the category list is back');
            assert.deepEqual(opened.current, ['machine']);
            assert.equal(opened.value, '');
            assert.equal(opened.leaf, 'machine-steam');
            assert.deepEqual(page.pageErrors, []);
        }));

        test('a search that finds nothing is drawn on the column surface, like the result rows', () => browser.withPage({ geometry, theme: 'light' }, async (page) => {
            await settingsPage(page);
            await search(page, 'steam');
            const paint = () => page.eval(`(() => {
                const root = __settings.screen().shadowRoot;
                const nav = root.getElementById('nav');
                const cell = root.querySelector('#search-empty') ?? root.querySelector('#nav ui-nav-row');
                const surface = getComputedStyle(nav).backgroundColor;
                const box = cell.getBoundingClientRect();
                const list = nav.shadowRoot.getElementById('list').getBoundingClientRect();
                return {
                    surface, cell: getComputedStyle(cell).backgroundColor,
                    top: Math.abs(box.top - list.top), width: Math.abs(box.width - list.width),
                };
            })()`);
            const row = await paint();
            assert.equal(row.cell, row.surface, 'a result row is painted with the column surface');

            await search(page, 'zzzznotfound');
            assert.equal(await page.exists('settings-screen >>> #search-empty'), true, 'nothing matched');
            const empty = await paint();
            assert.equal(empty.cell, empty.surface,
                'the empty state is painted with the column surface, so no grey box stops under its text');
            assert.ok(empty.top < 1 && empty.width < 1, 'and it spans the column from its top');
            assert.deepEqual(page.pageErrors, []);
        }));
    });
}
