import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, BENCH } from '../harness/index.js';
import { categoryOf } from '../../src/lib/settings-nav.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const SHELL = ['/test/fixtures/app-shell-fixture.js', '/test/fixtures/probe-screen.js'];
const LEAF = 'units-language-select-language';

async function openPicker(page, saved) {
    await page.mount('', SHELL);
    await page.evalFn((value) => window.__shell.mount({
        backends: {
            local: { kind: 'memory', get: (key) => (key.endsWith('language') ? value : undefined), set() {}, remove() {} },
        },
    }), saved);
    await page.evalFn(async () => {
        const started = performance.now();
        const live = () => document.querySelector('app-root')?.shadowRoot?.querySelector('live-screen');
        while ((document.documentElement.lang !== 'en' || !live()) && performance.now() - started < 5000) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    });
    await page.evalFn((route) => window.__shell.goto(route), 'settings');
    await page.settle(8);
    await page.evalFn(async (categoryId, leafId) => {
        const screen = document.querySelector('app-root').shadowRoot.querySelector('settings-screen');
        Object.assign(screen, { categoryId, leafId });
        await screen.updateComplete;
    }, categoryOf(LEAF).id, LEAF);
    await page.settle(8);
    return page.evalFn(async () => {
        const find = (root) => {
            for (const el of root.querySelectorAll('*')) {
                if (el.id === 'language-select' && el.localName === 'ui-select') return el;
                const inner = el.shadowRoot && find(el.shadowRoot);
                if (inner) return inner;
            }
            return null;
        };
        const started = performance.now();
        let select = find(document);
        while (!select && performance.now() - started < 5000) {
            await new Promise((resolve) => setTimeout(resolve, 20));
            select = find(document);
        }
        if (!select) return null;
        await select.updateComplete;
        const options = [...select.shadowRoot.querySelectorAll('option')];
        return {
            lang: document.documentElement.lang,
            dir: document.documentElement.dir,
            value: select.value,
            codes: options.map((option) => option.value),
            labels: options.map((option) => option.textContent.trim()),
        };
    });
}

test('the language picker offers no Arabic, and a saved Arabic opens in English with Automatic selected', () => browser.withPage({ geometry: BENCH }, async (page) => {
    const shown = await openPicker(page, 'ar');
    assert.ok(shown, 'the language picker did not open');
    assert.equal(shown.lang, 'en');
    assert.equal(shown.dir, 'ltr');
    assert.ok(!shown.codes.includes('ar'), `the picker offers ${shown.codes.join(', ')}`);
    assert.ok(!shown.labels.some((label) => label.includes('العربية')), 'no option is labelled in Arabic');
    assert.equal(shown.value, 'auto');
    assert.ok(shown.codes.includes('he'), 'Hebrew stays in the picker');
}));

test('the language picker names Portuguese as Brazilian, and Swiss German as Standard German for Switzerland', () => browser.withPage({ geometry: BENCH }, async (page) => {
    const shown = await openPicker(page, null);
    assert.ok(shown, 'the language picker did not open');
    const label = (code) => shown.labels[shown.codes.indexOf(code)];
    assert.match(label('pt'), /^Português \(Brasil\)/);
    assert.match(label('de-ch'), /^Deutsch \(Schweiz\)/);
}));

test('a picker row shows at most one bracket pair, and a language without a region keeps its English name in brackets', () => browser.withPage({ geometry: BENCH }, async (page) => {
    const shown = await openPicker(page, null);
    assert.ok(shown, 'the language picker did not open');
    const label = (code) => shown.labels[shown.codes.indexOf(code)];
    assert.equal(label('pt'), 'Português (Brasil) · Brazilian Portuguese · partial');
    assert.equal(label('de-ch'), 'Deutsch (Schweiz) · Swiss Standard German · partial');
    assert.equal(label('fr'), 'Français (French) · partial');
    assert.equal(label('en'), 'English');
    for (const text of shown.labels) {
        assert.ok((text.match(/\(/g) ?? []).length <= 1, `two bracket pairs in ${text}`);
    }
}));
