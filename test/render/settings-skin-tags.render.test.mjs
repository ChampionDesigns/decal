/**
 * Display › Skin tags: the skin that this page is shows Active, and a default that the
 * app reports for another skin shows Default, also when another client saved it.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, FLOOR } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readTiles = () => {
    const root = window.__settings.bespokeEl().shadowRoot;
    const tiles = {};
    for (const card of root.querySelectorAll('.skin-card')) {
        tiles[card.dataset.skin] = {
            tag: card.querySelector('.skin-active')?.textContent.trim() ?? null,
            marked: card.hasAttribute('data-active'),
            press: Boolean(card.querySelector('.skin-press')),
        };
    }
    return {
        tiles,
        pending: root.getElementById('skin-pending')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
        hostLine: Boolean(root.getElementById('skins-host')),
    };
};

for (const geometry of [TABLET, FLOOR]) {
    describe(`Display › Skin tags @ ${geometry.name}`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(async () => {
                await window.__settings.mount({ canManage: true });
                return true;
            });
            await page.settle();
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const act = async (script, ...args) => {
            await page.evalFn(async (body, ...rest) => {
                await window.__settings.selectCategory('display');
                await window.__settings.selectLeaf('display-skin');
                await window.__settings.bespokeEl().updateComplete;
                const stores = window.__settings.stores();
                const run = new Function('stores', 'root', 'args', `return (async () => { ${body} })();`);
                await run(stores, window.__settings.bespokeEl().shadowRoot, rest);
                window.__settings.bespokeEl()?.requestUpdate?.();
                await new Promise((r) => { setTimeout(r, 150); });
                await window.__settings.bespokeEl().updateComplete;
                return true;
            }, script, ...args);
            await page.settle();
            return page.evalFn(readTiles);
        };

        test('before a switch, only this skin has a tag, and it is the one tile that cannot be pressed', async () => {
            const shown = await act('');
            assert.deepEqual(shown.tiles.decal, { tag: 'Active', marked: true, press: false });
            assert.deepEqual(shown.tiles.beanie, { tag: null, marked: false, press: true });
            assert.equal(shown.pending, null);
        });

        test('after a switch, this skin shows Active and the new default shows Default', async () => {
            const shown = await act('root.querySelector(\'.skin-card[data-skin="beanie"] .skin-press\').click();'
                + ' await new Promise((r) => { setTimeout(r, 80); });');
            assert.deepEqual(shown.tiles.decal, { tag: 'Active', marked: false, press: true });
            assert.deepEqual(shown.tiles.beanie, { tag: 'Default', marked: true, press: false });
            assert.match(shown.pending ?? '', /^Beanie is now the default skin\./);
        });

        test('a default that another client saved moves the Default tag and ends the note', async () => {
            const shown = await act('window.__settings.saveDefaultSkin("NSX-skin"); await stores.skins.refresh();');
            assert.deepEqual(shown.tiles.decal, { tag: 'Active', marked: false, press: true });
            assert.deepEqual(shown.tiles.beanie, { tag: null, marked: false, press: true });
            assert.deepEqual(shown.tiles['NSX-skin'], { tag: 'Default', marked: true, press: false });
            assert.equal(shown.pending, null, 'the note named a skin that is no longer the default');
        });

        test('inside the app, the served skin is the tile that cannot be pressed, and the saved default can be opened', async () => {
            const shown = await act('window.__DECENT_HOST__ = true;'
                + ' window.decentApp = { exitToDashboard() {}, switchSkin() { return true; } };');
            assert.equal(shown.hostLine, true);
            assert.deepEqual(shown.tiles.decal, { tag: 'Active', marked: true, press: false });
            assert.deepEqual(shown.tiles['NSX-skin'], { tag: 'Default', marked: false, press: true });
            await act('delete window.__DECENT_HOST__; delete window.decentApp;'
                + ' window.__settings.saveDefaultSkin("decal"); await stores.skins.refresh();');
        });
    });
}
