import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { accessibleNames, namesFor } from '../harness/editor.js';

const MODULES = ['/test/fixtures/de1-emulation-name-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const geometry = GATE_A_GEOMETRIES[0];

const ALPHA = 'profile:name0000';
const BETA = 'profile:name0001';
const GAMMA = 'profile:name0002';
const LONG = 'profile:name0003';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const home = ({ shape = geometry, theme = null, ...opts }, fn) => browser.withPage({ geometry: shape }, async (page) => {
    await page.mount(STAGE, MODULES);
    if (theme) await page.setTheme(theme);
    await page.evalFn((o) => window.__names.mount(o), opts);
    await page.evalFn(() => window.__names.show('live'));
    await page.settle(6);
    assert.deepEqual(page.pageErrors, [], 'the boot must start without throwing');
    const cells = await page.evalFn(() => window.__names.favourites());
    const byValue = Object.fromEntries(cells.map((cell) => [cell.value, cell]));
    return fn(byValue, page, cells);
});

describe('the favourites bar has no DE1 mark', () => {
    test('a favourite with the old key true has no pill and its plain name on a Bengle',
        () => home({ machineClass: 'bengle' }, async (cells, page, all) => {
            assert.equal(all.some((cell) => cell.badge !== ''), false, JSON.stringify(all));
            assert.equal(cells[ALPHA].name, 'Alpha bloom');
            assert.equal(cells[ALPHA].a11y, 'Alpha bloom');
            assert.equal(cells[BETA].a11y, 'Beta power');
            assert.equal(cells[GAMMA].a11y, 'Gamma classic');
            const buttons = namesFor(await accessibleNames(page, ['button']), 'button');
            assert.ok(buttons.includes('Alpha bloom'), JSON.stringify(buttons));
            assert.equal(buttons.some((name) => /DE1/.test(name)), false, JSON.stringify(buttons));
        }));

    test('a long favourite name with the old key true has no pill',
        () => home({ machineClass: 'bengle', long: true }, async (cells) => {
            assert.ok(cells[LONG], JSON.stringify(Object.keys(cells)));
            assert.equal(cells[LONG].badge, '');
        }));
});
