import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = ['/test/fixtures/live-selector-carry-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const geometry = GATE_A_GEOMETRIES[0];

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
    await page.mount(STAGE, MODULES);
    await page.settle(6);
    const seeded = await page.evalFn(() => window.__carry.mount());
    assert.equal(seeded.favourites, 5, 'the rail fills its five slots');
    await fn(page);
    assert.deepEqual(page.pageErrors, [], 'nothing throws');
});

const loads = (page) => page.evalFn(() => window.__carry.requests('/machine/profile')
    .filter((call) => call.method === 'POST').length);

describe('assigning a favourite only assigns', () => {
    test('a disc in the assign row replaces the slot and loads nothing', () => mounted(async (page) => {
        await page.evalFn(() => window.__carry.show('selector'));
        const picked = await page.evalFn(() => window.__carry.offRailId());
        await page.evalFn((id) => window.__carry.selectRow(id), picked);
        await page.evalFn(() => window.__carry.clearRequests());

        const pressed = await page.evalFn(() => window.__carry.pressAssignDisc(0));
        assert.equal(pressed.replacing, true, 'slot 1 is filled, so the replacement is asked first');
        assert.ok(!/loaded on the machine/.test(pressed.text),
            `the dialog must not promise a load: ${pressed.text}`);
        assert.equal(await page.evalFn(() => window.__carry.confirmReplacement()), true);

        assert.equal((await page.evalFn(() => window.__carry.assignments()))['0'], picked,
            'slot 1 holds the picked profile');
        assert.equal(await loads(page), 0, 'an assign sends no profile load');
    }));

    test('a slot from the row menu is replaced and nothing is loaded', () => mounted(async (page) => {
        await page.evalFn(() => window.__carry.show('selector'));
        const picked = await page.evalFn(() => window.__carry.offRailId());
        await page.evalFn((id) => window.__carry.selectRow(id), picked);
        await page.evalFn(() => window.__carry.clearRequests());

        const shown = await page.evalFn(() => window.__carry.assignFromRowMenu(1));
        assert.equal(shown.replacing, true);
        assert.equal(await page.evalFn(() => window.__carry.confirmReplacement()), true);

        assert.equal((await page.evalFn(() => window.__carry.assignments()))['0'], picked);
        assert.equal(await loads(page), 0, 'an assign from the row menu sends no profile load');
    }));

    test('a tap on a filled favourite on Live still loads it', () => mounted(async (page) => {
        const shell = await page.evalFn(() => window.__carry.mountShell());
        assert.equal(shell.route, 'live');
        assert.ok(shell.favourites[2], 'slot 3 is filled');
        await page.evalFn(() => window.__carry.clearRequests());

        await page.evalFn(() => window.__carry.tapFavourite(2));
        for (let i = 0; i < 50 && await loads(page) === 0; i += 1) {
            await new Promise((resolve) => { setTimeout(resolve, 20); });
        }
        assert.equal(await loads(page), 1, 'the tap loads the favourite, once');
    }));
});
