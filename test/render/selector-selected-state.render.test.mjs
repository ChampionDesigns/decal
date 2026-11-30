import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { mountSelectorApp } from '../harness/selector-ux.js';

const rowStates = (page) => page.evalFn(() => [...__ux.screen().shadowRoot
    .getElementById('rows').querySelectorAll('ui-list-row[data-id]')].map((row) => ({
    id: row.dataset.id,
    aria: row.getAttribute('aria-selected'),
    attribute: row.hasAttribute('selected'),
    face: getComputedStyle(row).backgroundColor,
})));

const slotStates = (page) => page.evalFn(() => [...__ux.screen().shadowRoot
    .querySelectorAll('.favourite-choice > ui-favourite-slot')].map((slot) => ({
    slot: Number(slot.dataset.slot),
    pressed: slot.shadowRoot.querySelector('button').getAttribute('aria-pressed'),
})));

const select = (page, id) => page.evalFn(async (id) => {
    __ux.boot.library.select(id);
    await __ux.settle();
}, id);

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`profile selector selected state @ ${geometry.name}`, () => {
        let browser;
        let page;
        let mounted;

        before(async () => {
            browser = await launch();
            page = await browser.newPage({ geometry });
            mounted = await mountSelectorApp(page);
            assert.equal(mounted.route, 'selector');
        });
        after(async () => { await browser?.close(); });

        test('the selected profile row reports aria-selected true and every other row false', async () => {
            await select(page, mounted.selected);
            const rows = await rowStates(page);
            const picked = rows.filter((row) => row.id === mounted.selected);
            assert.equal(picked.length, 1, 'the selected profile has one row');
            assert.equal(picked[0].aria, 'true', `the selected row reports aria-selected: ${JSON.stringify(picked[0])}`);
            const others = rows.filter((row) => row.id !== mounted.selected);
            assert.ok(others.length > 0, 'the list has other rows');
            for (const row of others) {
                assert.equal(row.aria, 'false', `row ${row.id} reports aria-selected false`);
                assert.notEqual(row.face, picked[0].face, `row ${row.id} does not paint the selected face`);
            }
            assert.equal(rows.some((row) => row.attribute), false,
                'no row carries a plain selected attribute that the screen reader cannot read');
        });

        test('a new selection moves aria-selected to the new row', async () => {
            await select(page, mounted.loaded);
            const rows = await rowStates(page);
            assert.deepEqual(rows.filter((row) => row.aria === 'true').map((row) => row.id), [mounted.loaded]);
        });

        test('the favourite slot that holds the selected profile reports aria-pressed true', async () => {
            await select(page, mounted.loaded);
            const slots = await slotStates(page);
            assert.equal(slots.length, 5);
            assert.deepEqual(slots.filter((slot) => slot.pressed === 'true').map((slot) => slot.slot), [1],
                `slot 1 holds the selected profile: ${JSON.stringify(slots)}`);
            await select(page, mounted.selected);
            assert.deepEqual((await slotStates(page)).filter((slot) => slot.pressed === 'true'), [],
                'no slot holds the selected profile');
        });
    });

    describe(`profile selector placeholder rows @ ${geometry.name}`, () => {
        test('a picked placeholder row reports aria-selected true and the others false', async () => {
            const browser = await launch();
            try {
                await browser.withPage({ geometry }, async (page) => {
                    await page.mount('<div id="stage" style="inline-size: 100%; block-size: 100dvh">'
                        + '<selector-screen></selector-screen></div>', ['/src/screens/selector-screen.js']);
                    await page.settle(6);
                    const read = () => page.evalFn(() => [...document.querySelector('selector-screen').shadowRoot
                        .getElementById('rows').querySelectorAll('ui-list-row[data-placeholder]')].map((row) => ({
                        title: row.dataset.title,
                        aria: row.getAttribute('aria-selected'),
                        attribute: row.hasAttribute('selected'),
                    })));
                    const rows = await read();
                    assert.ok(rows.length > 1, 'the screen shows placeholder rows');
                    await page.evalFn(() => {
                        document.querySelector('selector-screen').shadowRoot
                            .querySelectorAll('ui-list-row[data-placeholder]')[1].click();
                        return true;
                    });
                    await page.settle(3);
                    const after = await read();
                    assert.deepEqual(after.map((row) => row.aria),
                        after.map((row, i) => (i === 1 ? 'true' : 'false')),
                        `only the picked placeholder row is selected: ${JSON.stringify(after)}`);
                    assert.equal(after.some((row) => row.attribute), false,
                        'no placeholder row carries a plain selected attribute');
                    assert.deepEqual(page.pageErrors, []);
                });
            } finally {
                await browser.close();
            }
        });
    });
}
