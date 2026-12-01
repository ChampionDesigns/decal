import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/history-route-fixture.js'];

const ENTRY = 'app-root >>> live-screen >>> #history-entry';
const ENTRY_CONTROL = `${ENTRY} >>> button`;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const booted = (fn, { hash = '' } = {}) => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount('', MODULES);
    if (hash) await page.evalFn((h) => { location.hash = h; }, hash);
    await page.evalFn(() => window.__history.mount());
    assert.deepEqual(page.pageErrors, [], 'the shell must boot without throwing');
    return fn(page);
});

const screenPage = (page) => page.evalFn(() => {
    const screen = document.querySelector('app-root')?.shadowRoot?.querySelector('history-screen');
    const bar = screen?.shadowRoot?.querySelector('#tabs');
    const slot = screen?.shadowRoot?.querySelector('slot[name="page"]');
    const mounted = slot ? slot.assignedElements({ flatten: true }) : [];
    const shown = mounted.filter((el) => el.getBoundingClientRect().height > 0)
        .map((el) => el.getAttribute('data-page'));
    return { page: screen?.page ?? null, tab: bar?.value ?? null, shown };
});

const backRing = (page) => page.evalFn(() => {
    const screen = document.querySelector('app-root')?.shadowRoot?.querySelector('history-screen');
    const control = screen?.shadowRoot?.getElementById('back')?.shadowRoot?.querySelector('button');
    if (!control) return null;
    return {
        focused: control.matches(':focus'),
        visible: control.matches(':focus-visible'),
        outline: getComputedStyle(control).outlineStyle,
    };
});

const waitForPage = (page, want) => page.evalFn(async (w) => {
    const started = performance.now();
    const read = () => document.querySelector('app-root')?.shadowRoot
        ?.querySelector('history-screen')?.page ?? null;
    while (read() !== w && performance.now() - started < 5000) {
        await new Promise((r) => requestAnimationFrame(r));
    }
    await new Promise((r) => requestAnimationFrame(r));
    return read();
}, want);

describe('a History address that names a page opens that page', () => {
    for (const want of ['data', 'power']) {
        test(`#/history/${want} at boot shows the ${want} page`, () => booted(async (page) => {
            await page.evalFn(() => window.__history.waitForScreen('history-screen'));
            await waitForPage(page, want);
            const state = await screenPage(page);
            assert.equal(state.page, want);
            assert.equal(state.tab, want, 'the tab bar marks the same page');
            assert.deepEqual(state.shown, [want], 'and only that page has a box');
        }, { hash: `#/history/${want}` }));

        test(`moving to #/history/${want} while on History shows the ${want} page`,
            () => booted(async (page) => {
                await page.evalFn(() => { location.hash = '#/history'; });
                await page.evalFn(() => window.__history.waitForScreen('history-screen'));
                assert.equal((await screenPage(page)).page, 'flow');
                await page.evalFn((w) => { location.hash = `#/history/${w}`; }, want);
                await waitForPage(page, want);
                const state = await screenPage(page);
                assert.equal(state.page, want);
                assert.deepEqual(state.shown, [want]);
            }));
    }

    test('a page name that is not a History page keeps the Flow page', () => booted(async (page) => {
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        const state = await screenPage(page);
        assert.equal(state.page, 'flow');
        assert.deepEqual(page.pageErrors, []);
    }, { hash: '#/history/nothing' }));

    test('#/history with no page, while History shows Data, shows the Flow page',
        () => booted(async (page) => {
            await page.evalFn(() => window.__history.waitForScreen('history-screen'));
            assert.equal(await waitForPage(page, 'data'), 'data');
            await page.evalFn(() => { location.hash = '#/history'; });
            assert.equal(await waitForPage(page, 'flow'), 'flow');
            const state = await screenPage(page);
            assert.equal(state.tab, 'flow', 'the tab bar marks the Flow page');
            assert.deepEqual(state.shown, ['flow'], 'and only the Flow page has a box');
        }, { hash: '#/history/data' }));

    test('Back to History opens the page that its address names', () => booted(async (page) => {
        await page.evalFn(() => { location.hash = '#/history'; });
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        await page.click('app-root >>> history-screen >>> #tabs >>> #tablist >>> #item-2');
        await waitForPage(page, 'data');
        await page.evalFn(() => { location.hash = '#/live'; });
        await page.evalFn(() => window.__history.waitForScreen('live-screen'));
        await page.evalFn(() => { history.back(); });
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        assert.equal(await waitForPage(page, 'data'), 'data');
        assert.equal(await page.evalFn(() => location.hash), '#/history/data');
        assert.deepEqual((await screenPage(page)).shown, ['data']);
    }));

    test('a tab press writes its page into the address, with no new history entry',
        () => booted(async (page) => {
            await page.evalFn(() => { location.hash = '#/history'; });
            await page.evalFn(() => window.__history.waitForScreen('history-screen'));
            const before = await page.evalFn(() => history.length);
            await page.click('app-root >>> history-screen >>> #tabs >>> #tablist >>> #item-2');
            await waitForPage(page, 'data');
            const after = await page.evalFn(() => ({ hash: location.hash, length: history.length }));
            assert.equal(after.hash, '#/history/data');
            assert.equal(after.length, before, 'Back still leaves the screen in one step');
        }));
});

describe('the Back button on entry', () => {
    test('a pointer entry puts the caret on Back with no ring', () => booted(async (page) => {
        await page.click(ENTRY_CONTROL);
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        const ring = await backRing(page);
        assert.equal(ring.focused, true, 'the caret is still placed on Back');
        assert.equal(ring.visible, false, 'but no key was pressed, so no ring is drawn');
        assert.equal(ring.outline, 'none');
    }));

    test('an entry by address puts the caret on Back with no ring', () => booted(async (page) => {
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        const ring = await backRing(page);
        assert.equal(ring.focused, true);
        assert.equal(ring.visible, false);
        assert.equal(ring.outline, 'none');
    }, { hash: '#/history' }));

    test('a keyboard entry keeps the ring on Back', () => booted(async (page) => {
        await page.focusVisible(ENTRY_CONTROL);
        await page.press('Enter');
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        const ring = await backRing(page);
        assert.equal(ring.focused, true);
        assert.equal(ring.visible, true, 'a key moved the caret here, so the ring shows');
        assert.notEqual(ring.outline, 'none');
    }));

    test('a Tab press after a pointer entry draws the ring', () => booted(async (page) => {
        await page.click(ENTRY_CONTROL);
        await page.evalFn(() => window.__history.waitForScreen('history-screen'));
        await page.press('Tab');
        await page.press('Tab', { modifiers: 8 });
        const ring = await backRing(page);
        assert.equal(ring.focused, true);
        assert.equal(ring.visible, true);
    }));
});
