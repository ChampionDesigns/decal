import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { mountSelectorApp } from '../harness/selector-ux.js';

const S = 'app-root >>> selector-screen';

const trigger = (page) => page.evalFn(() => {
    const host = __ux.screen().shadowRoot.getElementById('add-open');
    const control = host.control;
    const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null;
    };
    const caret = host.querySelector('.menu-caret');
    const glyph = host.querySelector('.add-glyph');
    let plus = null;
    const text = glyph ? [...glyph.childNodes].find((node) => node.nodeType === 3 && node.textContent.trim()) : null;
    if (text) {
        const range = document.createRange();
        range.selectNodeContents(text);
        plus = box(range);
    }
    return {
        name: host.accessibleName,
        haspopup: control.getAttribute('aria-haspopup'),
        expanded: control.getAttribute('aria-expanded'),
        control: box(control),
        caret: box(caret),
        plus,
        hidden: glyph?.getAttribute('aria-hidden') ?? null,
        caretColour: caret ? getComputedStyle(caret).color : null,
        controlColour: getComputedStyle(control).color,
        visibility: caret ? getComputedStyle(caret).visibility : null,
    };
});

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`profile selector Add trigger @ ${geometry.name}`, () => {
        let browser;
        let page;

        before(async () => {
            browser = await launch();
            page = await browser.newPage({ geometry });
            const mounted = await mountSelectorApp(page);
            assert.equal(mounted.route, 'selector');
        });
        after(async () => { await browser?.close(); });

        test('the + draws a menu caret beside it, inside the button and in its ink', async () => {
            const got = await trigger(page);
            assert.ok(got.caret, 'the trigger draws a caret');
            assert.ok(got.plus, 'and still draws the +');
            assert.equal(got.visibility, 'visible');
            assert.ok(got.caret.width >= 6 && got.caret.height >= 6,
                `the caret is big enough to see: ${JSON.stringify(got.caret)}`);
            assert.ok(got.caret.x >= got.plus.x + got.plus.width - 0.5,
                `the caret follows the +: ${JSON.stringify(got)}`);
            const c = got.control;
            assert.ok(got.caret.x >= c.x && got.caret.x + got.caret.width <= c.x + c.width
                && got.caret.y >= c.y && got.caret.y + got.caret.height <= c.y + c.height,
            `the caret is inside the button: ${JSON.stringify(got)}`);
            assert.ok(got.plus.x >= c.x, 'and so is the +');
            assert.equal(got.caretColour, got.controlColour, 'the caret uses the button ink');
        });

        test('the trigger keeps its name and says that it opens a menu', async () => {
            const got = await trigger(page);
            assert.equal(got.name, 'Add a profile');
            assert.equal(got.hidden, 'true', 'the drawn + and caret are not read out');
            assert.equal(got.haspopup, 'menu');
            assert.equal(got.expanded, 'false');
        });

        test('a press on the trigger opens the three Add items', async () => {
            await page.click(`${S} >>> #add-open`);
            await page.settle();
            const opened = await page.evalFn(() => {
                const menu = __ux.screen().shadowRoot.getElementById('add');
                return { open: menu.open, items: menu.items.filter((item) => item && item.id).length };
            });
            assert.deepEqual(opened, { open: true, items: 3 });
            assert.equal((await trigger(page)).expanded, 'true');
            await page.press('Escape');
            await page.settle();
        });
    });
}
