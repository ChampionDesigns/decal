import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const HINT = 'Select a shot to see its numbers.';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readHint = (page, rootExpr) => page.evalFn(async (expr) => {
    const find = () => {
        const host = (0, eval)(expr);
        return host?.renderRoot ?? host?.shadowRoot ?? null;
    };
    const started = performance.now();
    while (performance.now() - started < 8000) {
        const root = find();
        const grid = root?.getElementById('shot-list');
        if (grid && Array.isArray(grid.rows) && grid.rows.length > 0) break;
        await new Promise((r) => requestAnimationFrame(r));
    }
    await new Promise((r) => requestAnimationFrame(r));
    const root = find();
    const grid = root.getElementById('shot-list');
    const hint = root.getElementById('list-hint');
    const region = root.getElementById('list-region').getBoundingClientRect();
    const dashed = grid.rows.filter((row) => ['duration', 'peakPressure', 'averageFlow']
        .some((key) => row.cells[key] === null || row.cells[key] === grid.dash)).length;
    const box = hint?.getBoundingClientRect() ?? null;
    return {
        rows: grid.rows.length,
        dashed,
        text: hint ? hint.textContent.trim() : null,
        box: box && { top: box.top, bottom: box.bottom, height: box.height, width: box.width },
        region: { top: region.top, bottom: region.bottom },
        viewport: innerHeight,
    };
}, rootExpr);

describe('the History Data list says how to see a shot\'s numbers', () => {
    test('rows with dashes carry the hint, on the screen, below the table', () => browser.withPage(
        { geometry: BENCH },
        async (page) => {
            await page.mount('', ['/test/fixtures/history-route-fixture.js']);
            await page.evalFn(() => { location.hash = '#/history/data'; });
            await page.evalFn(() => window.__history.mount());
            await page.evalFn(() => window.__history.waitForScreen('history-screen'));
            const seen = await readHint(page, `document.querySelector('app-root').shadowRoot
                .querySelector('history-screen').shadowRoot.querySelector('history-data-page')`);
            assert.ok(seen.rows > 1, 'the list holds more than one shot');
            assert.ok(seen.dashed > 0, 'an unselected row shows dashes');
            assert.equal(seen.text, HINT);
            assert.ok(seen.box && seen.box.height > 0 && seen.box.width > 0, 'the hint is drawn');
            assert.ok(seen.box.bottom <= seen.viewport, 'the hint is inside the screen');
            assert.ok(seen.box.top >= seen.region.top && seen.box.bottom <= seen.region.bottom,
                'the hint sits with the list');
            assert.deepEqual(page.pageErrors, []);
        },
    ));

    test('no hint when every row carries its numbers', () => browser.withPage(
        { geometry: BENCH },
        async (page) => {
            await page.mount(`<div style="inline-size: 900px; block-size: 700px; display: grid">
                <history-data-page id="under-test"></history-data-page></div>`,
            ['/src/screens/history-data-page.js']);
            await page.evalFn(() => {
                const cell = (text) => ({ text, present: true });
                document.getElementById('under-test').rows = ['one', 'two'].map((id) => ({
                    id,
                    label: id,
                    cells: {
                        date: cell('1 Nov'), time: cell('08:00'), profile: cell('Default'),
                        duration: cell('30 s'), yield: cell('36.0 g'), peakPressure: cell('9.0 bar'),
                        averageFlow: cell('2.0 mL/s'), enjoyment: cell('7'),
                    },
                }));
            });
            const seen = await readHint(page, "document.getElementById('under-test')");
            assert.equal(seen.rows, 2);
            assert.equal(seen.dashed, 0);
            assert.equal(seen.text, null, 'the hint is gone when no row has a dash');
            assert.deepEqual(page.pageErrors, []);
        },
    ));
});
