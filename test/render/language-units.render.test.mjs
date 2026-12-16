import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { EDITOR, mountEditing } from '../harness/editor.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const SHELL = ['/test/fixtures/app-shell-fixture.js', '/test/fixtures/probe-screen.js'];

async function mountIn(page, code) {
    await page.mount('', SHELL);
    await page.evalFn((saved) => window.__shell.mount({
        backends: {
            local: { kind: 'memory', get: (key) => (key.endsWith('language') ? saved : undefined), set() {}, remove() {} },
        },
    }), code);
    await page.evalFn(async (saved) => {
        const started = performance.now();
        const shown = () => document.querySelector('app-root')?.shadowRoot?.querySelector('live-screen')?.shadowRoot;
        while ((document.documentElement.lang !== saved || !shown()) && performance.now() - started < 5000) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    }, code);
    await page.settle(8);
}

const railUnits = (page) => page.evalFn(() => {
    const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen').shadowRoot;
    return [...live.querySelectorAll('live-rail ui-stepper')]
        .map((stepper) => stepper.shadowRoot.getElementById('unit')?.textContent.trim())
        .filter(Boolean);
});

for (const geometry of GATE_A_GEOMETRIES) {
    test(`${geometry.name}: the live rail writes word units in the chosen language and keeps unit symbols`, () => browser.withPage({ geometry }, async (page) => {
        await mountIn(page, 'en');
        const english = await railUnits(page);
        assert.ok(english.includes('s'), `the English rail shows seconds as s (${english.join(' ')})`);

        await mountIn(page, 'ko');
        const korean = await railUnits(page);
        assert.equal(korean.length, english.length, 'the same steppers show a unit');
        assert.ok(korean.includes('초'), `the Korean rail shows seconds as 초 (${korean.join(' ')})`);
        assert.ok(!korean.includes('s'), 'no stepper keeps the English word unit');
        for (const symbol of ['g', '°C', 'mL/s']) {
            assert.equal(korean.includes(symbol), english.includes(symbol), `${symbol} is a symbol and does not change`);
        }
    }));
}

const settingsHints = (page) => page.evalFn(async () => {
    const root = document.querySelector('app-root').shadowRoot;
    const started = performance.now();
    let hints = [];
    while (!hints.length && performance.now() - started < 5000) {
        const leaf = root.querySelector('settings-screen')?.shadowRoot?.getElementById('leaf');
        hints = [...(leaf?.shadowRoot?.querySelectorAll('ui-settings-row') ?? [])]
            .map((row) => row.shadowRoot?.getElementById('hint')?.textContent.trim())
            .filter(Boolean);
        if (!hints.length) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return hints;
});

test('the range beside a setting writes word units in the chosen language', () => browser.withPage({ geometry: GATE_A_GEOMETRIES[0] }, async (page) => {
    await mountIn(page, 'ko');
    await page.evalFn(() => window.__shell.goto('settings'));
    await page.settle(8);
    const hints = await settingsHints(page);
    assert.ok(hints.some((hint) => /\d 초$/.test(hint)), `a range ends in 초 (${hints.join(' | ')})`);
    assert.ok(!hints.some((hint) => /\d s$/.test(hint)), 'no range keeps the English word unit');
    assert.ok(hints.some((hint) => /mL\/s$/.test(hint)), 'a symbol stays as it is');
}));

test('a toast shows the string of the active language', () => browser.withPage({ geometry: GATE_A_GEOMETRIES[0] }, async (page) => {
    await mountEditing(page);
    await page.evalFn(async () => {
        const { translations } = await import('/src/lib/i18n.js');
        translations.set('ko', {
            'That value cannot be edited here.': 'KO That value cannot be edited here.',
            'That value cannot be edited here. {reason}': 'KO {reason}',
        });
    });
    await page.settle(4);
    const opened = await page.evalFn((sel) => window.__h.need(sel).openNumpad({ field: 'notAField' }), EDITOR.overlays);
    assert.equal(opened, false);
    await page.settle(4);
    const said = await page.evalFn((sel) => [...window.__h.q(sel).children].map((n) => (n.textContent ?? '').trim()), EDITOR.notice);
    assert.equal(said.length, 1);
    assert.match(said[0], /^KO /, `the toast reads ${said[0]}`);
    assert.match(said[0], /notAField/);
}));
