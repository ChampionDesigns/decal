import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR, DESKTOP } from '../harness/index.js';
import { computeFit } from '../../src/lib/app-fit.js';

const LIVE = ['/src/screens/live-screen.js'];
const BUTTON = ['/src/components/ui-button.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"><live-screen></live-screen></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readFit = (page) => page.evalFn(() => {
    const stage = document.getElementById('stage');
    const root = document.documentElement.style;
    const rect = stage?.getBoundingClientRect();
    return {
        rootScale: root.getPropertyValue('--ui-app-scale'),
        rootWidth: root.getPropertyValue('--ui-app-w'),
        hitFloor: root.getPropertyValue('--_ui-hit-floor'),
        zoom: stage ? parseFloat(getComputedStyle(stage).zoom) : null,
        designWidth: stage?.offsetWidth ?? null,
        designHeight: stage?.offsetHeight ?? null,
        paintedWidth: rect?.width ?? null,
        paintedHeight: rect?.height ?? null,
        inlineStyle: stage?.getAttribute('style') ?? null,
    };
});

for (const geometry of [BENCH, FLOOR, DESKTOP]) {
    describe(`a screen on the harness page at ${geometry.name}`, () => {
        test('the stage gets the fit the real page gets', () => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, LIVE);
            const expected = computeFit({ width: geometry.width, height: geometry.height });
            const seen = await readFit(page);
            assert.equal(Number(seen.rootScale), expected.scale);
            assert.equal(seen.rootWidth, `${expected.designWidth}px`);
            assert.ok(Math.abs(seen.zoom - expected.scale) < 0.0005, `zoom ${seen.zoom}`);
            assert.ok(Math.abs(seen.designWidth - expected.designWidth) < 1.5, `design width ${seen.designWidth}`);
            assert.equal(seen.designHeight, expected.designHeight);
            assert.ok(Math.abs(seen.paintedWidth - geometry.width) < 1.5, `painted width ${seen.paintedWidth}`);
            assert.ok(Math.abs(seen.paintedHeight - geometry.height) < 1.5, `painted height ${seen.paintedHeight}`);
            assert.equal(await page.fitScale(), expected.scale);
        }));
    });
}

test('a page with no screen gets no fit', () => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount('<div id="stage" style="inline-size: 400px"><ui-button>go</ui-button></div>', BUTTON);
    const seen = await readFit(page);
    assert.equal(seen.rootScale, '');
    assert.equal(seen.hitFloor, '');
    assert.equal(seen.zoom, 1);
    assert.equal(seen.inlineStyle, 'inline-size: 400px');
    assert.equal(await page.fitScale(), 1);
}));

test('the next mount on a shared page starts from a known fit', () => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(STAGE, LIVE);
    assert.notEqual((await readFit(page)).rootScale, '');

    await page.mount('<div id="stage" style="inline-size: 400px"><ui-button>go</ui-button></div>', BUTTON);
    const after = await readFit(page);
    assert.equal(after.rootScale, '');
    assert.equal(after.zoom, 1);
    assert.equal(after.inlineStyle, 'inline-size: 400px');

    await page.mount(STAGE, LIVE);
    const again = await readFit(page);
    assert.equal(Number(again.rootScale), computeFit({ width: BENCH.width, height: BENCH.height }).scale);
}));

test('a screen leaves its stage as the test wrote it', () => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(STAGE, LIVE);
    await page.evalFn(() => document.querySelector('live-screen').remove());
    await page.settle();
    const seen = await readFit(page);
    assert.equal(seen.rootScale, '');
    assert.equal(seen.inlineStyle, 'inline-size: 100%; block-size: 100dvh;');
}));

test('a new geometry refits the screen', () => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(STAGE, LIVE);
    await page.setGeometry(FLOOR);
    await page.settle();
    const seen = await readFit(page);
    const expected = computeFit({ width: FLOOR.width, height: FLOOR.height });
    assert.ok(Math.abs(seen.zoom - expected.scale) < 0.0005, `zoom ${seen.zoom}`);
    assert.ok(Math.abs(seen.paintedWidth - FLOOR.width) < 1.5, `painted width ${seen.paintedWidth}`);
}));

test('a shell that takes over keeps the fit it wrote', () => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(STAGE, LIVE);
    await page.mount('<app-root></app-root>', ['/src/components/app-root.js']);
    await page.settle(6);
    const seen = await page.evalFn(() => ({
        scale: document.documentElement.style.getPropertyValue('--ui-app-scale'),
        zoom: parseFloat(getComputedStyle(document.querySelector('app-root')).zoom),
    }));
    const expected = computeFit({ width: BENCH.width, height: BENCH.height }).scale;
    assert.equal(Number(seen.scale), expected);
    assert.ok(Math.abs(seen.zoom - expected) < 0.0005, `app-root zoom ${seen.zoom}`);
    assert.equal(await page.fitScale(), 1);
}));
