import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe('Restore defaults on a settings page asks first', () => {
    let page;

    before(async () => {
        page = await browser.newPage({ geometry: BENCH });
        await page.mount(STAGE, MODULES);
        await page.evalFn(() => window.__settings.mount().then(() => true));
        assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        await page.evalFn(async () => {
            await window.__settings.selectCategory('machine');
            await window.__settings.selectLeaf('machine-steam');
            return true;
        });
        await page.settle();
    });

    after(async () => { await page?.close(); });

    const press = (answer) => page.evalFn(async (which) => {
        const screen = window.__settings.screen();
        const leaf = screen.shadowRoot.getElementById('leaf');
        leaf.shadowRoot.getElementById('leaf-restore').click();
        await new Promise((r) => setTimeout(r, 80));
        await leaf.updateComplete;
        const dialog = screen.shadowRoot.getElementById('restore-confirm');
        const asked = {
            open: dialog?.open === true,
            tone: dialog?.getAttribute('tone') ?? null,
            question: dialog?.question ?? null,
            countWhileAsked: screen.changeCount,
        };
        if (dialog && which) {
            dialog.dispatchEvent(new CustomEvent(which, { bubbles: true, composed: true }));
            await new Promise((r) => setTimeout(r, 80));
            await leaf.updateComplete;
            await screen.updateComplete;
        }
        return {
            ...asked,
            openAfter: screen.shadowRoot.getElementById('restore-confirm')?.open === true,
            countAfter: screen.changeCount,
        };
    }, answer);

    test('a press opens a confirm and stages nothing yet', async () => {
        const said = await press(null);
        assert.equal(said.open, true, 'the confirm is open');
        assert.equal(said.tone, 'destructive');
        assert.ok(String(said.question).length > 0, 'the confirm asks a question');
        assert.equal(said.countWhileAsked, 0, 'no default is staged before the answer');
        await page.evalFn(async () => {
            const screen = window.__settings.screen();
            screen.shadowRoot.getElementById('restore-confirm')
                .dispatchEvent(new CustomEvent('cancel', { bubbles: true, composed: true }));
            await new Promise((r) => setTimeout(r, 60));
            return true;
        });
    });

    test('Cancel closes the confirm and changes nothing', async () => {
        const said = await press('cancel');
        assert.equal(said.openAfter, false);
        assert.equal(said.countAfter, 0);
    });

    test('a confirm left open does not come back after the page changes', async () => {
        const drawn = await page.evalFn(async () => {
            const api = window.__settings;
            const screen = api.screen();
            screen.shadowRoot.getElementById('leaf').shadowRoot.getElementById('leaf-restore').click();
            await new Promise((r) => setTimeout(r, 80));
            const opened = screen.shadowRoot.getElementById('restore-confirm').open === true;
            await api.selectLeaf('machine-hot-water');
            await api.selectLeaf('machine-steam');
            await screen.updateComplete;
            return {
                opened,
                openAgain: screen.shadowRoot.getElementById('restore-confirm').open === true,
                count: screen.changeCount,
            };
        });
        assert.equal(drawn.opened, true);
        assert.equal(drawn.openAgain, false, 'the confirm stays closed on the way back');
        assert.equal(drawn.count, 0, 'and nothing was staged');
    });

    test('Confirm stages the defaults of the page', async () => {
        const said = await press('confirm');
        assert.equal(said.openAfter, false);
        assert.ok(said.countAfter > 0, `the defaults are staged; count ${said.countAfter}`);
        await page.evalFn(() => { window.__settings.model().discard(); return true; });
    });
});
