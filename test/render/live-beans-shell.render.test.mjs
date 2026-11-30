import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = ['/test/fixtures/live-selector-carry-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the Beans picker in the fitted shell @ ${geometry.name}`, () => {
        test('it opens on Live, takes its height from the app, and fits the screen', () => browser.withPage(
            { geometry },
            async (page) => {
                await page.mount(STAGE, MODULES);
                await page.settle(6);
                await page.evalFn(() => window.__carry.mount());
                await page.evalFn(() => window.__carry.mountShell({ dye2: true }));
                const seen = await page.evalFn(async () => {
                    const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
                    const root = document.querySelector('app-root');
                    const screen = root.shadowRoot.querySelector('live-screen');
                    for (let i = 0; i < 100 && !screen.dye2; i += 1) await pause(20);
                    screen.shotId = 'shot-carry-newest';
                    await screen.updateComplete;
                    await pause(60);
                    const button = screen.shadowRoot.querySelector('ui-rating-control')
                        ?.shadowRoot?.getElementById('handoff');
                    button?.click();
                    await screen.updateComplete;
                    await pause(200);
                    const dialog = screen.shadowRoot.getElementById('beans-sheet');
                    const frame = screen.shadowRoot.getElementById('beans-frame');
                    const body = dialog?.shadowRoot?.querySelector('[part~="body"], .body, #body') ?? null;
                    const box = frame?.getBoundingClientRect() ?? null;
                    return {
                        button: Boolean(button),
                        open: Boolean(dialog?.open),
                        src: frame?.getAttribute('src') ?? null,
                        frameHeight: frame?.offsetHeight ?? 0,
                        appHeight: parseFloat(getComputedStyle(document.documentElement)
                            .getPropertyValue('--ui-app-h')),
                        box: box && { top: box.top, bottom: box.bottom, width: box.width },
                        scrolls: body ? body.scrollHeight > body.clientHeight + 1 : null,
                        viewport: innerHeight,
                    };
                });
                assert.equal(seen.button, true, 'a loaded DYE2 offers the Beans button after a shot');
                assert.equal(seen.open, true);
                assert.match(seen.src, /\/api\/v1\/plugins\/dye2\.reaplugin\/bean-picker$/);
                assert.ok(Math.abs(seen.frameHeight - Math.min(560, 0.45 * seen.appHeight)) <= 1,
                    `the picker is ${seen.frameHeight} of an app ${seen.appHeight} high`);
                assert.ok(seen.box.width > 0, 'the picker is drawn');
                assert.ok(seen.box.top >= 0 && seen.box.bottom <= seen.viewport, 'the picker is on the screen');
                assert.equal(seen.scrolls, false, 'the picker fits the dialog without a scroll');
                assert.deepEqual(page.pageErrors, []);
            },
        ));
    });
}
