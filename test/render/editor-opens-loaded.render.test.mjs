/**
 * The editor reached by its address, with no profile named, opens the loaded profile.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const FIXTURE = ['/test/fixtures/editor-save-loop-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const RECOVERY = 'app-root >>> editor-screen >>> #recovery-state';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const L = (page, expression) => page.eval(`window.__saveLoop.${expression}`);

async function editorWhenSeated(page, timeoutMs = 15000) {
    const stop = Date.now() + timeoutMs;
    for (;;) {
        const seen = await L(page, 'editor()');
        if (seen?.recordId || Date.now() > stop) return seen;
        await page.settle(4);
    }
}

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the editor opened by its address @ ${geometry.name}`, () => {

        test('after the library, the address opens the profile the machine has loaded',
            () => browser.withPage({ geometry }, async (page) => {
                await page.mount(STAGE, FIXTURE);
                assert.equal(await L(page, 'mount()'), 'ready', 'the shell must boot');
                assert.equal(await L(page, "goto('selector')"), 'selector-screen');
                assert.equal(await L(page, 'librarySettled()'), true);
                const held = await L(page, 'held()');
                assert.ok(held.id, 'the app knows which profile is loaded');
                assert.equal(await L(page, "goto('editor')"), 'editor-screen');
                const seen = await editorWhenSeated(page);
                assert.equal(seen?.recordId, held.id, 'the editor opens the loaded profile');
                assert.equal(seen.title, held.title);
                assert.equal(await page.exists(RECOVERY), false, 'no empty state is shown');
                assert.deepEqual(page.pageErrors, []);
            }));

        test('a start on the address opens the loaded profile once the library lands',
            () => browser.withPage({ geometry }, async (page) => {
                await page.mount(STAGE, FIXTURE);
                const seatedId = await L(page, "hold('Tea portafilter/tisane')");
                assert.ok(seatedId, 'the listing holds that title once');
                await page.eval("location.hash = '#/editor'");
                assert.equal(await L(page, 'mount()'), 'ready', 'the shell must boot');
                assert.equal(await L(page, 'librarySettled()'), true);
                const seen = await editorWhenSeated(page);
                assert.equal(seen?.recordId, seatedId, 'the editor opens the profile the machine holds');
                assert.equal(seen.title, 'Tea portafilter/tisane');
                assert.equal(await page.exists(RECOVERY), false, 'no empty state is shown');
                assert.deepEqual(page.pageErrors, []);
            }));

        test('a profile picked with Edit is the one the editor opens, not the loaded one',
            () => browser.withPage({ geometry }, async (page) => {
                await page.mount(STAGE, FIXTURE);
                assert.equal(await L(page, 'mount()'), 'ready', 'the shell must boot');
                assert.equal(await L(page, "goto('selector')"), 'selector-screen');
                assert.equal(await L(page, 'librarySettled()'), true);
                const picked = await L(page, "clickRowTitled('Temp test 2')");
                assert.ok(picked, 'a row that is not the loaded profile was pressed');
                assert.notEqual(picked, (await L(page, 'held()')).id);
                assert.equal(await L(page, 'pressEdit()'), 'editor-screen');
                await page.settle(8);
                assert.equal((await L(page, 'editor()')).recordId, picked);
                assert.deepEqual(page.pageErrors, []);
            }));
    });
}
