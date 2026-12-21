import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = [
    '/src/components/ui-button.js',
    '/src/components/ui-stepper.js',
    '/src/components/ui-bank.js',
];

const ROOM = '--_ui-hit-room-block-start: 10px; --_ui-hit-room-block-end: 10px';

const MARKUP = `
<div style="--ui-app-scale: 0.6675; padding: 48px; display: flex; flex-direction: column; gap: 48px; align-items: flex-start">
    <ui-button id="button" style="${ROOM}">Save</ui-button>
    <ui-stepper id="stepper" style="${ROOM}" editable unit="mL/s" value="2.1" step="0.1"></ui-stepper>
    <ui-bank id="bank" style="${ROOM}" label="Chart" value="flow"
        items='[{"value":"flow","label":"Flow"},{"value":"power","label":"Power"}]'></ui-bank>
</div>
`;

const TARGETS = Object.freeze([
    Object.freeze({ host: 'button', part: '.btn' }),
    Object.freeze({ host: 'stepper', part: '.cap' }),
    Object.freeze({ host: 'stepper', part: 'button.value' }),
    Object.freeze({ host: 'bank', part: '.item' }),
]);

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const reach = (page) => page.evalFn((targets) => targets.map(({ host, part }) => {
    const el = document.getElementById(host).shadowRoot.querySelector(part);
    const before = getComputedStyle(el, '::before');
    return { host, part, start: before.insetBlockStart, end: before.insetBlockEnd };
}), TARGETS);

const dropSupportsRules = (page) => page.evalFn((hosts) => {
    let dropped = 0;
    for (const id of hosts) {
        for (const sheet of document.getElementById(id).shadowRoot.adoptedStyleSheets) {
            for (let i = sheet.cssRules.length - 1; i >= 0; i -= 1) {
                if (sheet.cssRules[i] instanceof CSSSupportsRule) {
                    sheet.deleteRule(i);
                    dropped += 1;
                }
            }
        }
    }
    return dropped;
}, ['button', 'stepper', 'bank']);

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the hit overlay without stepped CSS values @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        test('each control with room still reaches its border and room when the @supports rules are gone', () =>
            browser.withPage({ geometry }, async (page) => {
                await page.mount(MARKUP, MODULES);
                assert.deepEqual(page.pageErrors, []);
                const gated = await reach(page);
                const painted = 10 + 1 / 0.6675;
                for (const side of gated) {
                    assert.ok(Math.abs(parseFloat(side.start) + painted) < 0.01, `${side.host} ${side.part} start: ${side.start}`);
                    assert.ok(Math.abs(parseFloat(side.end) + painted) < 0.01, `${side.host} ${side.part} end: ${side.end}`);
                }
                assert.ok(await dropSupportsRules(page) >= 3, 'the three controls must gate their rounded border');
                await page.settle(2);
                for (const side of await reach(page)) {
                    assert.equal(side.start, '-11px', `${side.host} ${side.part} start`);
                    assert.equal(side.end, '-11px', `${side.host} ${side.part} end`);
                }
            }));
    });
}
