/**
 * The Live hold menu: where it points, where the caret goes, how it closes, and the cue that a hold opens it.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { HOLD_MS } from '../../src/lib/press-hold.js';

const MODULE = ['/src/screens/live-screen.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"><live-screen></live-screen></div>';

const FAVOURITES = [
    { value: 'p1', name: 'Extractamundo Dos!' },
    { value: 'p2', name: 'Temp test' },
    { value: 'p3', name: 'Extract Blooming Espresso' },
    null,
    null,
];

const TARGETS = {
    dose: 17, drinkWeight: 40, brewTemp: 92,
    steamTemp: 155, steamFlow: 2.1, steamDuration: 45, milkStopTemp: 62,
    hotWaterTemp: 98, hotWaterVolume: 240,
    flushTemp: 90, flushFlow: 4, flushDuration: 5,
};

const PRESETS = 'ui-preset-bank[data-key="drinkWeight"]';
const FAVOURITE_BAR = 'ui-favourites-bank';

const configure = (page) => page.evalFn(async (targets, favourites) => {
    const { r2MachineLimits } = await import('/src/data/adapters-r.js');
    const screen = window.__h.q('live-screen');
    screen.limits = r2MachineLimits(['cupWarmer']).value;
    Object.assign(screen, { targets, favourites, favourite: 'p1' });
    await screen.updateComplete;
}, TARGETS, FAVOURITES);

/** The centre of one cell of a bank on the screen, in CSS pixels. */
const cellCentre = (page, selector, index) => page.evalFn((sel, i) => {
    const screen = window.__h.q('live-screen');
    const bank = screen.shadowRoot.querySelector(sel);
    const inner = bank.shadowRoot.querySelector('ui-bank');
    const cell = inner.shadowRoot.querySelectorAll('.item')[i];
    cell.scrollIntoView({ block: 'center' });
    const box = cell.getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}, selector, index);

/** A real press, held past the hold time, then released. */
const hold = async (page, selector, index) => {
    const at = await cellCentre(page, selector, index);
    await page.mouse('mousePressed', at.x, at.y, { clickCount: 1 });
    await new Promise((done) => { setTimeout(done, HOLD_MS + 150); });
    await page.mouse('mouseReleased', at.x, at.y, { clickCount: 1 });
    await page.settle(3);
    return at;
};

const MENU_STATE = (sel, i) => {
    const screen = window.__h.q('live-screen');
    const menu = screen.shadowRoot.getElementById('hold-menu');
    const surface = menu.shadowRoot.getElementById('surface');
    let active = document.activeElement;
    while (active && active.shadowRoot && active.shadowRoot.activeElement) {
        active = active.shadowRoot.activeElement;
    }
    const bank = screen.shadowRoot.querySelector(sel);
    const cell = bank.shadowRoot.querySelector('ui-bank').shadowRoot.querySelectorAll('.item')[i];
    const box = surface ? surface.getBoundingClientRect() : null;
    const arrow = surface ? parseFloat(surface.style.getPropertyValue('--_ui-menu-arrow')) : null;
    const scale = surface && surface.offsetWidth > 0 ? box.width / surface.offsetWidth : 1;
    return {
        open: menu.open,
        focusInMenu: Boolean(active && menu.shadowRoot.contains(active)),
        focusOnCell: active === cell,
        arrowX: box && Number.isFinite(arrow) ? box.left + arrow * scale : null,
    };
};

/** The drawn pointer tip and the held cell's edges, in CSS pixels on the screen. */
const TIP_STATE = (sel, i) => {
    const screen = window.__h.q('live-screen');
    const menu = screen.shadowRoot.getElementById('hold-menu');
    const surface = menu.shadowRoot.getElementById('surface');
    const bank = screen.shadowRoot.querySelector(sel);
    const cells = bank.shadowRoot.querySelector('ui-bank').shadowRoot.querySelectorAll('.item');
    const cell = cells[i];
    const box = surface.getBoundingClientRect();
    const scale = surface.offsetWidth > 0 ? box.width / surface.offsetWidth : 1;
    const pointer = getComputedStyle(surface, '::before');
    const cellBox = cell.getBoundingClientRect();
    return {
        open: menu.open,
        cells: cells.length,
        tipX: box.left + parseFloat(pointer.left) * scale,
        left: cellBox.left,
        right: cellBox.right,
    };
};

const cellCount = (page, selector) => page.evalFn((sel) => window.__h.q('live-screen').shadowRoot
    .querySelector(sel).shadowRoot.querySelector('ui-bank').shadowRoot.querySelectorAll('.item').length,
selector);

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the Live hold menu @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULE);
            await page.settle(6);
            await configure(page);
            await page.settle(3);
            assert.deepEqual(page.pageErrors, [], 'the screen must render without throwing');
            await fn(page);
        });

        for (const [name, selector, index] of [
            ['a preset', PRESETS, 3],
            ['a favourite', FAVOURITE_BAR, 0],
            ['an empty favourite slot', FAVOURITE_BAR, 3],
        ]) {
            test(`holding ${name} puts the caret in the menu, and Escape closes it back onto the cell`,
                () => mounted(async (page) => {
                    await hold(page, selector, index);
                    const opened = await page.evalFn(MENU_STATE, selector, index);
                    assert.equal(opened.open, true, 'the hold opens the menu');
                    assert.equal(opened.focusInMenu, true, 'the caret is on a menu row, where Escape is heard');

                    await page.press('Escape');
                    const closed = await page.evalFn(MENU_STATE, selector, index);
                    assert.equal(closed.open, false, 'Escape closes the hold menu');
                    assert.equal(closed.focusOnCell, true, 'the caret goes back to the cell that was held');
                }));

            test(`the menu for ${name} points at the cell that was held, not at the middle of its bank`,
                () => mounted(async (page) => {
                    const at = await hold(page, selector, index);
                    const state = await page.evalFn(MENU_STATE, selector, index);
                    assert.equal(state.open, true);
                    assert.ok(state.arrowX !== null, 'the pointer has a position');
                    assert.ok(Math.abs(state.arrowX - at.x) <= 2,
                        `the pointer is at x ${state.arrowX.toFixed(1)}; the held cell's centre is ${at.x.toFixed(1)}`);
                }));
        }

        for (const [name, selector] of [['preset', PRESETS], ['favourite', FAVOURITE_BAR]]) {
            for (const end of ['first', 'last']) {
                test(`the pointer tip for the ${end} ${name} cell is inside that cell`,
                    () => mounted(async (page) => {
                        const count = await cellCount(page, selector);
                        assert.ok(count >= 2, `the ${name} bank has ${count} cells`);
                        const index = end === 'first' ? 0 : count - 1;
                        await hold(page, selector, index);
                        const tip = await page.evalFn(TIP_STATE, selector, index);
                        assert.equal(tip.open, true, 'the hold opens the menu');
                        assert.ok(Number.isFinite(tip.tipX), 'the pointer has a position');
                        assert.ok(tip.tipX >= tip.left && tip.tipX <= tip.right,
                            `the tip is at x ${tip.tipX.toFixed(1)}; cell ${index} spans ${tip.left.toFixed(1)} to ${tip.right.toFixed(1)}`);
                    }));
            }
        }

        test('every preset and favourite cell carries a visible cue that a hold opens a menu',
            () => mounted(async (page) => {
                const cues = await page.evalFn((selectors) => {
                    const screen = window.__h.q('live-screen');
                    const out = [];
                    for (const sel of selectors) {
                        for (const bank of screen.shadowRoot.querySelectorAll(sel)) {
                            const inner = bank.shadowRoot.querySelector('ui-bank');
                            for (const cell of inner.shadowRoot.querySelectorAll('.item')) {
                                const cue = cell.querySelector('.hold-cue');
                                const box = cue ? cue.getBoundingClientRect() : null;
                                const style = cue ? getComputedStyle(cue) : null;
                                const cellBox = cell.getBoundingClientRect();
                                out.push({
                                    bank: sel,
                                    drawn: Boolean(box && box.width >= 4 && box.height >= 4
                                        && style.visibility === 'visible' && Number(style.opacity) > 0
                                        && style.display !== 'none'),
                                    inside: Boolean(box && box.left >= cellBox.left && box.right <= cellBox.right + 0.5
                                        && box.top >= cellBox.top && box.bottom <= cellBox.bottom + 0.5),
                                    hidden: cue ? cue.getAttribute('aria-hidden') : null,
                                });
                            }
                        }
                    }
                    return out;
                }, ['ui-preset-bank', 'ui-favourites-bank']);
                assert.ok(cues.some((c) => c.bank === 'ui-preset-bank'), 'the rail has preset cells');
                assert.ok(cues.some((c) => c.bank === 'ui-favourites-bank'), 'the header has favourite cells');
                for (const cue of cues) {
                    assert.equal(cue.drawn, true, `a ${cue.bank} cell has no visible hold cue`);
                    assert.equal(cue.inside, true, `a ${cue.bank} cue spills out of its cell`);
                    assert.equal(cue.hidden, 'true', 'the cue is a picture, not a word to read out');
                }
            }));

        test('a bank with no hold action draws no hold cue', () => browser.withPage({ geometry }, async (page) => {
            await page.mount('<ui-bank items=\'["a","b"]\' value="a"></ui-bank>', ['/src/components/ui-bank.js']);
            const count = await page.evalFn(() => document.querySelector('ui-bank')
                .shadowRoot.querySelectorAll('.hold-cue').length);
            assert.equal(count, 0);
        }));
    });
}
