import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe('Restore defaults on a cup warmer already at its defaults', () => {
    let page;

    before(async () => {
        page = await browser.newPage({ geometry: BENCH });
        await page.mount(STAGE, MODULES);
        await page.evalFn(() => window.__settings.mount().then(() => true));
        assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        await page.evalFn(async () => {
            const api = window.__settings;
            await api.capabilities(['cupWarmer', 'preheat']);
            await api.seedStored('cupWarmerTarget', 65);
            await api.reread('cupWarmerTarget');
            await api.selectCategory('accessories');
            await api.selectLeaf('accessories-cup-warmer');
            await api.cupWarmerState({ temperature: 0, enabled: false, currentTemperature: null });
            await api.cupWarmerPreheatState({ enabled: false, leadMinutes: 30 });
            return true;
        });
        await page.settle();
    });

    after(async () => { await page?.close(); });

    const read = () => page.evalFn(() => {
        const screen = window.__settings.screen();
        const save = screen.shadowRoot.getElementById('band').shadowRoot.getElementById('save');
        const leaf = window.__settings.leafEl().shadowRoot;
        return {
            count: screen.changeCount,
            save: save?.textContent.replace(/\s+/g, ' ').trim() ?? null,
            pending: window.__settings.model().hasPendingWrites,
            marked: [...leaf.querySelectorAll('ui-settings-row')]
                .filter((row) => row.hasAttribute('data-staged')).map((row) => row.dataset.row),
        };
    });

    test('before Restore, nothing is staged', async () => {
        const got = await read();
        assert.equal(got.count, 0, JSON.stringify(got));
        assert.equal(got.pending, false, JSON.stringify(got));
    });

    test('Restore forgets the remembered target, and Save counts it on the switch row', async () => {
        await page.evalFn(async () => {
            const screen = window.__settings.screen();
            const leaf = screen.shadowRoot.getElementById('leaf');
            leaf.shadowRoot.getElementById('leaf-restore').click();
            await new Promise((r) => setTimeout(r, 80));
            screen.shadowRoot.getElementById('restore-confirm')
                .dispatchEvent(new CustomEvent('confirm', { bubbles: true, composed: true }));
            await new Promise((r) => setTimeout(r, 80));
            await leaf.updateComplete;
            await screen.updateComplete;
            return true;
        });
        await page.settle();
        const got = await read();
        assert.equal(got.pending, true, `the forget is pending: ${JSON.stringify(got)}`);
        assert.equal(got.count, 1, `Save counts the forget: ${JSON.stringify(got)}`);
        assert.match(String(got.save), /1/, `the Save button shows the count: ${JSON.stringify(got)}`);
        assert.deepEqual(got.marked, ['accessories-cup-warmer-enabled'],
            `the switch row carries the mark: ${JSON.stringify(got)}`);
    });
});
