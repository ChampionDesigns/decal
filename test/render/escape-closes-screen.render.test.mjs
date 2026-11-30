/**
 * Escape leaves the editor and Settings the way their Cancel control does.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { EDITOR, mountEditor, seatProfile, editingProfile, editorCalls } from '../harness/editor.js';

const DISCARD = 'editor-screen >>> #discard-dialog';
const SETTINGS_STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh">'
    + '<settings-screen></settings-screen></div>';
const SEARCH_INPUT = 'settings-screen >>> #search >>> #field >>> input';

async function watchNavigate(page) {
    await page.evalFn(() => {
        window.__navigated = [];
        document.addEventListener('navigate', (event) => window.__navigated.push(
            event.detail ? JSON.parse(JSON.stringify(event.detail)) : null,
        ));
        return true;
    });
}

const navigated = (page) => page.evalFn(() => window.__navigated.slice());
const isOpen = (page, selector) => page.evalFn((s) => window.__h.need(s).open === true, selector);

async function editSomething(page) {
    await page.evalFn((sel) => {
        window.__h.need(sel).dispatchEvent(new CustomEvent('step-change', {
            detail: { index: 0, row: 'temperature', field: 'temperature', value: 88 },
            bubbles: true,
            composed: true,
        }));
        return true;
    }, EDITOR.screen);
    await page.settle(4);
}

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`Escape on the editor @ ${geometry.name}`, () => {
        const staged = (fn) => browser.withPage({ geometry }, async (page) => {
            await mountEditor(page, { matrix: null, fields: 0 });
            await seatProfile(page, { profile: editingProfile() });
            await watchNavigate(page);
            return fn(page);
        });

        test('with no changes, Escape goes back as Cancel does', () => staged(async (page) => {
            await page.press('Escape');
            await page.settle(4);
            assert.deepEqual(await navigated(page), [{ back: true }]);
            assert.deepEqual(await editorCalls(page), [], 'Escape writes nothing');
            assert.deepEqual(page.pageErrors, []);
        }));

        test('with changes, Escape asks first and leaves nothing behind', () => staged(async (page) => {
            await editSomething(page);
            await page.press('Escape');
            await page.settle(6);
            assert.equal(await isOpen(page, DISCARD), true, 'the discard question opens');
            assert.deepEqual(await navigated(page), [], 'nothing leaves before the answer');

            await page.press('Escape');
            await page.settle(6);
            assert.equal(await isOpen(page, DISCARD), false, 'a second Escape closes the question');
            assert.deepEqual(await navigated(page), [], 'and the editor stays');
            assert.deepEqual(await editorCalls(page), []);
            assert.deepEqual(page.pageErrors, []);
        }));

        test('a modified Escape does not leave', () => staged(async (page) => {
            await page.press('Escape', { modifiers: 8 });
            await page.settle(4);
            assert.deepEqual(await navigated(page), []);
        }));
    });

    describe(`Escape on Settings @ ${geometry.name}`, () => {
        const staged = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(SETTINGS_STAGE, ['/src/screens/settings-screen.js']);
            await page.settle(6);
            await watchNavigate(page);
            return fn(page);
        });

        test('Escape leaves to the home route as Cancel does', () => staged(async (page) => {
            await page.click('settings-screen >>> #band >>> #cancel');
            await page.settle(4);
            const byCancel = await navigated(page);
            assert.equal(byCancel.length, 1, 'Cancel leaves once');

            await page.evalFn(() => { window.__navigated.length = 0; return true; });
            await page.evalFn(() => { document.activeElement?.blur?.(); return true; });
            await page.press('Escape');
            await page.settle(4);
            assert.deepEqual(await navigated(page), byCancel, 'Escape asks for the same route');
            assert.deepEqual(page.pageErrors, []);
        }));

        test('Escape in the search field stays with the field', () => staged(async (page) => {
            await page.click(SEARCH_INPUT);
            await page.settle(2);
            const focused = await page.evalFn((s) => {
                let el = document.activeElement;
                while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
                return el === window.__h.need(s);
            }, SEARCH_INPUT);
            assert.equal(focused, true, 'the search input has focus');
            await page.press('Escape');
            await page.settle(4);
            assert.deepEqual(await navigated(page), []);
            assert.deepEqual(page.pageErrors, []);
        }));
    });
}
