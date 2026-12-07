/**
 * The help button: a press shows a short text, and Escape, a second press or a press outside
 * hides it again. Pointer and keyboard.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULE = ['/src/components/ui-help.js'];

const TEXT = 'How fast the pressure drops as the shot pours.';

const MARKUP = `
<div style="display: flex; gap: 24px; padding: 48px">
    <span id="caption">Spring</span>
    <ui-help id="help" label="Help: Spring">${TEXT}</ui-help>
    <button id="elsewhere" type="button">Elsewhere</button>
</div>
<div style="position: absolute; inset-inline-end: 4px; inset-block-start: 4px">
    <ui-help id="edge" label="Help: Edge">${TEXT} ${TEXT} ${TEXT}</ui-help>
</div>
<div style="zoom: 0.6; position: absolute; inset-inline-end: 4px; inset-block-end: 4px">
    <ui-help id="zoomed" label="Help: Zoomed">${TEXT} ${TEXT} ${TEXT}</ui-help>
</div>
`;

const TRIGGER = '#help >>> #trigger';
const BUBBLE = '#help >>> #bubble';

const state = (page, host = '#help') => page.evalFn((sel) => {
    const el = window.__h.need(sel);
    const bubble = el.renderRoot.querySelector('#bubble');
    const trigger = el.renderRoot.querySelector('#trigger');
    const box = bubble.getBoundingClientRect();
    return {
        open: el.open,
        shown: bubble.matches(':popover-open'),
        expanded: trigger.getAttribute('aria-expanded'),
        box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height },
        focusOnTrigger: window.__h.deepActiveElement() === trigger,
    };
}, host);

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`ui-help @ ${geometry.name}`, () => {
        const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(MARKUP, MODULE);
            await page.settle(4);
            await fn(page);
            assert.deepEqual(page.pageErrors, []);
        });

        test('the button is named "Help: <field>" and its hit box is at least 44 px each way',
            () => mounted(async (page) => {
                const name = await page.evalFn((sel) => window.__h.need(sel).getAttribute('aria-label'), TRIGGER);
                assert.equal(name, 'Help: Spring');
                const box = await page.box(TRIGGER);
                assert.ok(box.width >= 44 && box.height >= 44, `the hit box is ${box.width}×${box.height}`);
                const closed = await state(page);
                assert.equal(closed.open, false);
                assert.equal(closed.shown, false);
                assert.equal(closed.expanded, 'false');
            }));

        test('a press shows the text, and a second press hides it',
            () => mounted(async (page) => {
                await page.click(TRIGGER);
                await page.settle(3);
                const open = await state(page);
                assert.equal(open.open, true);
                assert.equal(open.shown, true);
                assert.equal(open.expanded, 'true');
                assert.ok(open.box.width > 0 && open.box.height > 0, 'the text has no box');
                const text = await page.evalFn((sel) => window.__h.need(sel).textContent.trim(), '#help');
                assert.equal(text, TEXT);
                assert.ok(open.box.left >= 0 && open.box.right <= geometry.width, 'the text is outside the window');

                await page.click(TRIGGER);
                await page.settle(3);
                assert.equal((await state(page)).shown, false, 'a second press did not hide the text');
            }));

        test('a press outside hides the text', () => mounted(async (page) => {
            await page.click(TRIGGER);
            await page.settle(3);
            await page.click('#caption');
            await page.settle(3);
            const after = await state(page);
            assert.equal(after.open, false);
            assert.equal(after.shown, false);
        }));

        test('keyboard: Enter shows the text, Escape hides it and focus stays on the button',
            () => mounted(async (page) => {
                await page.evalFn((sel) => { window.__h.need(sel).focus(); return true; }, TRIGGER);
                await page.press('Enter');
                await page.settle(3);
                assert.equal((await state(page)).shown, true, 'Enter did not show the text');
                await page.press('Escape');
                await page.settle(3);
                const after = await state(page);
                assert.equal(after.shown, false, 'Escape did not hide the text');
                assert.equal(after.focusOnTrigger, true, 'focus did not return to the button');
            }));

        test('Escape after a pointer press hides the text and puts focus on the button',
            () => mounted(async (page) => {
                await page.click(TRIGGER);
                await page.settle(3);
                await page.press('Escape');
                await page.settle(3);
                const after = await state(page);
                assert.equal(after.shown, false);
                assert.equal(after.focusOnTrigger, true);
            }));

        test('the text stays inside the window when the button is at the right edge',
            () => mounted(async (page) => {
                await page.click('#edge >>> #trigger');
                await page.settle(3);
                const open = await state(page, '#edge');
                assert.equal(open.shown, true);
                assert.ok(open.box.left >= 0, `left edge ${open.box.left}`);
                assert.ok(open.box.right <= geometry.width, `right edge ${open.box.right} > ${geometry.width}`);
                assert.ok(open.box.bottom <= geometry.height, `bottom edge ${open.box.bottom} > ${geometry.height}`);
            }));

        test('under the app zoom the text sits beside its button and inside the window',
            () => mounted(async (page) => {
                await page.click('#zoomed >>> #trigger');
                await page.settle(3);
                const open = await state(page, '#zoomed');
                const trigger = await page.box('#zoomed >>> #trigger');
                assert.equal(open.shown, true);
                assert.ok(open.box.left >= 0 && open.box.right <= geometry.width,
                    `the text runs out of the window sideways: ${JSON.stringify(open.box)}`);
                assert.ok(open.box.top >= 0 && open.box.bottom <= geometry.height,
                    `the text runs out of the window: ${JSON.stringify(open.box)}`);
                assert.ok(open.box.bottom <= trigger.top + 1,
                    `a button at the bottom edge must show its text above it: ${JSON.stringify({ open: open.box, trigger })}`);
                assert.ok(trigger.top - open.box.bottom < 40,
                    `the text is far from its button: ${trigger.top - open.box.bottom}px`);
            }));
    });
}
