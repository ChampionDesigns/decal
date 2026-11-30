import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { mountSelectorApp } from '../harness/selector-ux.js';

const S = 'app-root >>> selector-screen';

const select = (page, id) => page.evalFn(async (id) => {
    __ux.boot.library.select(id);
    await __ux.settle();
}, id);

const slots = (page) => page.evalFn(() => [...__ux.screen().shadowRoot
    .querySelectorAll('.favourite-choice > ui-favourite-slot')].map((slot) => ({
    slot: Number(slot.dataset.slot),
    filled: slot.filled,
    disabled: slot.disabled,
    button: slot.shadowRoot?.querySelector('button')?.disabled ?? null,
})));

const confirm = (page) => page.evalFn(() => {
    const button = __ux.screen().shadowRoot.getElementById('confirm');
    return { disabled: button.disabled, text: button.textContent.trim() };
});

const favouriteWrites = (page) => page.evalFn(() => __ux.calls
    .filter((call) => call.method !== 'GET' && call.path.endsWith('/favouriteProfiles')).length);

const noticeText = (page) => page.evalFn(() => __ux.screen().shadowRoot
    .getElementById('notice')?.textContent.trim() ?? '');

const revisit = (page, pending) => page.evalFn(async (pending) => {
    __ux.root.goto('live');
    for (let i = 0; i < 100 && __ux.root.route !== 'live'; i++) await new Promise((r) => setTimeout(r, 20));
    await __ux.settle();
    if (pending !== null) await __ux.boot.storage.set('pendingAssignmentIndex', pending);
    __ux.root.goto('selector', { invoker: 'profile-picker' });
    for (let i = 0; i < 100 && __ux.root.route !== 'selector'; i++) await new Promise((r) => setTimeout(r, 20));
    for (let i = 0; i < 10; i++) await __ux.settle();
}, pending);

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`profile selector slots and Use profile @ ${geometry.name}`, () => {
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

        test('with no profile selected, every favourite slot is disabled and a tap writes nothing', async () => {
            await select(page, null);
            const before = await slots(page);
            assert.equal(before.length, 5);
            for (const slot of before) {
                assert.equal(slot.disabled, true, `slot ${slot.slot} is disabled: ${JSON.stringify(before)}`);
                assert.equal(slot.button, true, `slot ${slot.slot} has a disabled button`);
            }
            const empty = before.find((slot) => !slot.filled);
            assert.ok(empty, 'one slot is empty');
            const writes = await favouriteWrites(page);
            await page.click(`${S} >>> .favourite-choice > ui-favourite-slot[data-slot="${empty.slot}"] >>> button`);
            await page.settle();
            assert.equal(await favouriteWrites(page), writes, 'the tap writes no favourite');
            assert.equal(await noticeText(page), '', 'and shows no toast');
        });

        test('a selected profile enables every favourite slot', async () => {
            await select(page, mounted.selected);
            for (const slot of await slots(page)) {
                assert.equal(slot.disabled, false, `slot ${slot.slot} is enabled`);
                assert.equal(slot.button, false, `slot ${slot.slot} has an enabled button`);
            }
        });

        test('Use profile is disabled while the loaded profile is selected', async () => {
            await select(page, mounted.loaded);
            assert.equal(await page.evalFn(() => __ux.boot.library.get().loaded.id), mounted.loaded);
            assert.deepEqual(await confirm(page), { disabled: true, text: 'Use profile' });
        });

        test('Use profile is enabled for a profile that is not loaded', async () => {
            await select(page, mounted.selected);
            assert.deepEqual(await confirm(page), { disabled: false, text: 'Use profile' });
        });

        test('Use profile stays enabled on the loaded profile when the visit fills a slot', async () => {
            await revisit(page, 3);
            assert.equal(await page.evalFn(() => __ux.boot.storage.get('pendingAssignmentIndex')), 3);
            await select(page, mounted.loaded);
            assert.equal((await confirm(page)).disabled, false,
                'Use profile assigns the slot, so it stays enabled');
            await revisit(page, null);
            await select(page, mounted.loaded);
            assert.equal((await confirm(page)).disabled, true,
                'and with no slot to fill it is disabled again');
        });
    });
}
