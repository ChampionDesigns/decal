import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { decodePng } from '../harness/png.js';

const INK = 12;
const FILL_INSET = 3;
const EDGE_INSET = 3;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function fittedSettings(page) {
    await page.eval("customElements.define('app-root', class extends HTMLElement {})");
    await page.mount('<app-root><div id="stage" style="block-size:100%;display:grid"></div></app-root>',
        ['/test/fixtures/settings-shell-fixture.js']);
    await page.eval(`(async()=>{(await import('/src/lib/app-fit.js')).installFit(window);await __settings.mount();await __settings.capabilities((await import('/src/stores/capabilities-store.js')).SERVED_CAPABILITIES);return true})()`);
    await page.settle();
}

const columnRows = (page) => page.evalFn(() => {
    const root = window.__settings.screen().shadowRoot;
    const rects = (id) => [...root.getElementById(id).children].map((row) => {
        const r = row.getBoundingClientRect();
        return { label: row.textContent.trim().split('\n')[0], left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    });
    return { nav: rects('nav'), subnav: rects('subnav') };
});

const categories = (page) => page.evalFn(() => [...window.__settings.screen().shadowRoot
    .getElementById('nav').children].map((row) => row.dataset.id));

function pixel(img, x, y) {
    const at = (y * img.width + x) * img.channels;
    return [img.data[at], img.data[at + 1], img.data[at + 2]];
}

const distance = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));

function inkBetween(img, dpr, x, above, below, aboveFill, belowFill) {
    const px = Math.round(x * dpr);
    const fillA = pixel(img, px, Math.floor((aboveFill) * dpr));
    const fillB = pixel(img, px, Math.floor((belowFill) * dpr));
    const from = Math.max(0, Math.floor(above * dpr) - 1);
    const to = Math.min(img.height - 1, Math.ceil(below * dpr));
    let best = 0;
    for (let y = from; y <= to; y++) {
        const p = pixel(img, px, y);
        best = Math.max(best, Math.min(distance(p, fillA), distance(p, fillB)));
    }
    return best;
}

function missingSeams(img, dpr, rows) {
    const missing = [];
    for (let i = 0; i + 1 < rows.length; i++) {
        const a = rows[i];
        const b = rows[i + 1];
        for (const x of [a.left + EDGE_INSET, a.right - EDGE_INSET]) {
            const ink = inkBetween(img, dpr, x, a.bottom, b.top, a.bottom - FILL_INSET, b.top + FILL_INSET);
            if (ink < INK) missing.push(`${a.label} | ${b.label} at x ${x.toFixed(1)}: ${ink}`);
        }
    }
    return missing;
}

function missingFoot(img, dpr, rows) {
    const last = rows.at(-1);
    const missing = [];
    for (const x of [last.left + EDGE_INSET, last.right - EDGE_INSET]) {
        const ink = inkBetween(img, dpr, x, last.bottom, last.bottom + 1,
            last.bottom - FILL_INSET, last.bottom + 2 * FILL_INSET);
        if (ink < INK) missing.push(`under ${last.label} at x ${x.toFixed(1)}: ${ink}`);
    }
    return missing;
}

for (const geometry of GATE_A_GEOMETRIES) {
    for (const theme of ['dark', 'light']) {
        describe(`Settings menu seams at ${geometry.name}, ${theme}`, () => {
            let page;
            let shots;

            before(async () => {
                page = await browser.newPage({ geometry, theme });
                await fittedSettings(page);
                assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
                shots = [];
                for (const id of await categories(page)) {
                    await page.evalFn((which) => window.__settings.selectCategory(which).then(() => true), id);
                    await page.settle();
                    shots.push({ id, rows: await columnRows(page), img: decodePng(await page.screenshot()) });
                }
            });

            after(async () => { await page?.close(); });

            test('the menu sits in the fitted shell', async () => {
                const scale = Number(await page.evalFn(() => getComputedStyle(document.documentElement)
                    .getPropertyValue('--ui-app-scale')));
                assert.ok(scale > 0 && scale < 1, `the fit scales the design down here, got ${scale}`);
                assert.ok(shots.length > 1, 'more than one category to walk');
            });

            test('every seam between category rows shows ink', () => {
                const { rows, img } = shots[0];
                assert.ok(rows.nav.length > 1);
                assert.deepEqual(missingSeams(img, geometry.deviceScaleFactor, rows.nav), []);
            });

            test('every seam between page rows shows ink, in every category', () => {
                const missing = shots.flatMap(({ id, rows, img }) =>
                    missingSeams(img, geometry.deviceScaleFactor, rows.subnav).map((m) => `${id}: ${m}`));
                assert.deepEqual(missing, []);
            });

            test('a rule closes the last row of each column', () => {
                const missing = shots.flatMap(({ id, rows, img }) => [
                    ...missingFoot(img, geometry.deviceScaleFactor, rows.nav),
                    ...missingFoot(img, geometry.deviceScaleFactor, rows.subnav),
                ].map((m) => `${id}: ${m}`));
                assert.deepEqual(missing, []);
            });
        });
    }
}
