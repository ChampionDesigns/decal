/**
 * The plugin management token row on the Plugins page when the app lists no plugins,
 * and when the plugin list is not available.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const TOKEN = 'rea_7c1e9a2b4d6f8a0c2e4b6d8f0a1c3e5d';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readPage = () => {
    const root = window.__settings.bespokeEl().shadowRoot;
    return {
        empty: !!root.getElementById('plugins-empty'),
        unavailable: !!root.getElementById('plugins-unavailable'),
        row: !!root.getElementById('plugin-token'),
        field: !!root.getElementById('plugin-token-field'),
        state: root.getElementById('plugin-token-state')?.textContent.trim() ?? null,
        token: root.getElementById('plugin-token-state')?.dataset.token ?? null,
        remove: !!root.getElementById('plugin-token-remove'),
    };
};

const open = async (listing, saved) => {
    const page = await browser.newPage({ geometry: TABLET });
    await page.mount(STAGE, MODULES);
    await page.evalFn(async (how, token, keep) => {
        const api = window.__settings;
        api.protectPlugins({ token });
        if (how === 'empty') api.clearPlugins();
        else api.failRoute('GET /plugins');
        await api.mount();
        await api.selectCategory('extensions');
        await api.selectLeaf('extensions-plugins');
        if (keep) await api.stores().plugins.saveToken(token);
        await api.bespokeEl().updateComplete;
        return true;
    }, listing, TOKEN, saved);
    await page.settle();
    assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
    return page;
};

for (const listing of ['empty', 'unavailable']) {
    describe(`the plugin management token row when the plugin list is ${listing} @ tablet`, () => {
        test('with no token saved, the row is there to add one', async () => {
            const page = await open(listing, false);
            try {
                const seen = await page.evalFn(readPage);
                assert.equal(seen[listing], true, `the ${listing} state is shown`);
                assert.equal(seen.row, true, 'the token row is shown');
                assert.equal(seen.field, true, 'a token can be typed');
                assert.equal(seen.state, 'No token is saved.');
                assert.equal(seen.token, 'none');
                assert.equal(seen.remove, false);
            } finally {
                await page.close();
            }
        });

        test('with a token saved, the row shows it and can remove it', async () => {
            const page = await open(listing, true);
            try {
                const seen = await page.evalFn(readPage);
                assert.equal(seen[listing], true, `the ${listing} state is shown`);
                assert.equal(seen.row, true, 'the token row is shown');
                assert.equal(seen.state, `A token is saved. It ends in ${TOKEN.slice(-4)}.`);
                assert.equal(seen.token, 'saved');
                assert.equal(seen.remove, true, 'the saved token can be removed');
            } finally {
                await page.close();
            }
        });
    });
}
