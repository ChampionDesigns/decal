import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const HINT = 'Select a shot to see its numbers.';
const SHOT_LIST = '/tools/rea-fixtures/api__v1__shots~limit=20~offset=0~order=desc.json';
const SHOT_A = '/tools/rea-fixtures/api__v1__shots__5fc3f631-6b18-471b-9800-00d552dbbecb.json';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const STAGE = `<div style="inline-size: 900px; block-size: 700px; display: grid;
    grid-template-rows: minmax(0,1fr); grid-template-columns: minmax(0,1fr)">
    <history-data-page id="under-test"></history-data-page></div>`;

const feed = (page, withValues) => page.evalFn(async ({ list, shot, withValues: values }) => {
    const { shotRows } = await import('/src/lib/shot-summary.js');
    const { deriveFromRecord } = await import('/src/lib/shot-derivation.js');
    const [page, record] = await Promise.all([
        fetch(list).then((r) => r.json()),
        fetch(shot).then((r) => r.json()),
    ]);
    const items = values
        ? page.items.map((item, index) => ({
            ...item,
            durationSeconds: 20 + index + 0.4,
            peakPressureBar: index === 2 ? null : 9.1,
            averageFlowMlPerSecond: 1.9,
        }))
        : page.items;
    const derivation = deriveFromRecord(record);
    const host = document.getElementById('under-test');
    host.derivationA = derivation;
    host.rows = shotRows(items, { derivations: { [record.id]: derivation } });
    host.shotA = record.id;
    await host.updateComplete;
    await Promise.all([...host.renderRoot.querySelectorAll('ui-data-grid')].map((g) => g.updateComplete));
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    const root = host.renderRoot;
    const grid = root.getElementById('shot-list');
    const hint = root.getElementById('list-hint');
    const box = hint?.getBoundingClientRect() ?? null;
    return {
        selected: items.findIndex((item) => item.id === record.id),
        dash: grid.dash,
        cells: grid.rows.map((row) => ({
            emphasis: row.emphasis,
            duration: row.cells.duration,
            peakPressure: row.cells.peakPressure,
            averageFlow: row.cells.averageFlow,
        })),
        hint: hint ? hint.textContent.trim() : null,
        hintDrawn: !!box && box.height > 0 && box.width > 0,
    };
}, { list: SHOT_LIST, shot: SHOT_A, withValues });

describe('the History Data list shows the shot list values', () => {
    test('every row shows its values, the selected row the same ones, and no hint', () => browser.withPage(
        { geometry: BENCH },
        async (page) => {
            await page.mount(STAGE, ['/src/screens/history-data-page.js']);
            const seen = await feed(page, true);
            assert.ok(seen.cells.length > 3, 'the list holds the recorded page');
            assert.ok(seen.selected >= 0 && seen.selected !== 2, 'the selected shot is on the page');
            assert.equal(seen.cells[seen.selected].emphasis, true, 'the selected row is marked');
            seen.cells.forEach((row, index) => {
                assert.equal(row.duration, `${20 + index} s`, `row ${index} duration`);
                assert.equal(row.averageFlow, '1.9 mL/s', `row ${index} flow`);
                assert.equal(row.peakPressure, index === 2 ? seen.dash : '9.1 bar', `row ${index} peak`);
            });
            assert.equal(seen.hint, null, 'the hint is gone when the list items carry the values');
            assert.deepEqual(page.pageErrors, []);
        },
    ));

    test('without the values the unselected rows keep their dashes and the hint stays', () => browser.withPage(
        { geometry: BENCH },
        async (page) => {
            await page.mount(STAGE, ['/src/screens/history-data-page.js']);
            const seen = await feed(page, false);
            seen.cells.forEach((row, index) => {
                if (index === seen.selected) {
                    assert.notEqual(row.duration, seen.dash, 'the selected row shows its walk');
                    return;
                }
                for (const key of ['duration', 'peakPressure', 'averageFlow']) {
                    assert.equal(row[key], seen.dash, `row ${index} ${key}`);
                }
            });
            assert.equal(seen.hint, HINT);
            assert.ok(seen.hintDrawn, 'the hint is drawn');
            assert.deepEqual(page.pageErrors, []);
        },
    ));
});
