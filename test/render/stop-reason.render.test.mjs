import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = ['/test/fixtures/stop-reason-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const staged = (geometry, opts, fn) => browser.withPage({ geometry }, async (page) => {
    await page.mount(STAGE, MODULES);
    await page.evalFn((o) => window.__stop.mount(o), opts);
    assert.deepEqual(page.pageErrors, [], 'the boot must start without throwing');
    await fn(page);
    assert.deepEqual(page.pageErrors, [], 'and must run without throwing');
});

function assertShown(line, text) {
    assert.ok(line, `no stop line, expected "${text}"`);
    assert.equal(line.text, text);
    assert.ok(line.box.width > 0 && line.box.height > 0, `the line has no size: ${JSON.stringify(line.box)}`);
    assert.ok(line.box.left >= 0 && line.box.right <= line.viewport.width + 0.5,
        `the line leaves the screen: ${JSON.stringify(line)}`);
    assert.ok(line.box.bottom <= line.viewport.height + 0.5, `the line is below the screen: ${JSON.stringify(line)}`);
    assert.ok(line.box.left >= line.frame.left - 0.5 && line.box.right <= line.frame.right + 0.5,
        `the line leaves its block: ${JSON.stringify(line)}`);
    assert.equal(line.clipped, false, `the line is cut: ${JSON.stringify(line)}`);
}

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the Live foot says why the shot on the band ended @ ${geometry.name}`, () => {
        const CASES = [
            { first: 'weight', machineClass: 'de1', text: 'Stopped at target weight' },
            { first: 'hand', machineClass: 'bengle', text: 'Stopped by hand' },
            { first: 'ended', machineClass: 'de1', text: 'Profile ended' },
            { first: 'full', machineClass: 'bengle', text: 'Profile ended' },
        ];
        for (const { first, machineClass, text } of CASES) {
            test(`a ${first} shot on a ${machineClass} shows "${text}"`,
                () => staged(geometry, { first, machineClass }, async (page) => {
                    await page.evalFn(() => window.__stop.show('live'));
                    await page.settle(8);
                    assert.equal(await page.evalFn(() => window.__stop.liveShot()), `shot-${first}`);
                    assertShown(await page.evalFn(() => window.__stop.liveStop()), text);
                }));
        }

        test('a shot that a DE1 ended, read while a Bengle is connected, shows no stop line',
            () => staged(geometry, { first: 'ended', machineClass: 'bengle', madeOn: 'de1' }, async (page) => {
                await page.evalFn(() => window.__stop.show('live'));
                await page.settle(8);
                assert.equal(await page.evalFn(() => window.__stop.liveShot()), 'shot-ended');
                assert.equal(await page.evalFn(() => window.__stop.liveStop()), null);
            }));

        for (const [first, machineClass] of [['none', 'de1'], ['unknown', 'de1'], ['ended', 'bengle'], ['weightless', 'bengle']]) {
            test(`a ${first} shot on a ${machineClass} shows no stop line at all`,
                () => staged(geometry, { first, machineClass }, async (page) => {
                    await page.evalFn(() => window.__stop.show('live'));
                    await page.settle(8);
                    assert.equal(await page.evalFn(() => window.__stop.liveShot()), `shot-${first}`);
                    assert.equal(await page.evalFn(() => window.__stop.liveStop()), null);
                }));
        }
    });

    describe(`the History data page says why each chosen shot ended @ ${geometry.name}`, () => {
        test('shot A and shot B each show their own reason',
            () => staged(geometry, { first: 'weight' }, async (page) => {
                await page.evalFn(() => window.__stop.show('history'));
                await page.settle(8);
                await page.evalFn(() => window.__stop.pick('a', 'shot-weight'));
                await page.evalFn(() => window.__stop.pick('b', 'shot-hand'));
                await page.settle(8);
                assertShown(await page.evalFn(() => window.__stop.historyStop('a')), 'Stopped at target weight');
                assertShown(await page.evalFn(() => window.__stop.historyStop('b')), 'Stopped by hand');
            }));

        test('a shot the machine ended on a DE1 shows that the profile ended',
            () => staged(geometry, { first: 'weight' }, async (page) => {
                await page.evalFn(() => window.__stop.show('history'));
                await page.settle(8);
                await page.evalFn(() => window.__stop.pick('a', 'shot-ended'));
                await page.settle(8);
                assertShown(await page.evalFn(() => window.__stop.historyStop('a')), 'Profile ended');
            }));

        test('a machine class that arrives after the page is drawn shows the line it allows',
            () => staged(geometry, { first: 'weight', late: true }, async (page) => {
                await page.evalFn(() => window.__stop.show('history'));
                await page.settle(8);
                await page.evalFn(() => window.__stop.pick('a', 'shot-ended'));
                await page.settle(8);
                assert.equal(await page.evalFn(() => window.__stop.historyStop('a')), null);
                assert.equal(await page.evalFn(() => window.__stop.answerCapabilities()), 'de1');
                await page.settle(8);
                assertShown(await page.evalFn(() => window.__stop.historyStop('a')), 'Profile ended');
            }));

        test('a shot with no reason, or one this build does not know, shows no stop line',
            () => staged(geometry, { first: 'weight' }, async (page) => {
                await page.evalFn(() => window.__stop.show('history'));
                await page.settle(8);
                await page.evalFn(() => window.__stop.pick('a', 'shot-none'));
                await page.evalFn(() => window.__stop.pick('b', 'shot-unknown'));
                await page.settle(8);
                assert.notEqual(await page.evalFn(() => window.__stop.historyShot('a')), '');
                assert.notEqual(await page.evalFn(() => window.__stop.historyShot('b')), '');
                assert.equal(await page.evalFn(() => window.__stop.historyStop('a')), null);
                assert.equal(await page.evalFn(() => window.__stop.historyStop('b')), null);
            }));
    });
}
