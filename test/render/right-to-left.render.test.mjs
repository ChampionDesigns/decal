import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { decodePng } from '../harness/png.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const evidence = process.env.DECAL_REVIEW_OUT;
const SHELL = ['/test/fixtures/app-shell-fixture.js', '/test/fixtures/probe-screen.js'];
const LANGUAGES = [
    { code: 'en', dir: 'ltr', settings: 'Settings' },
    { code: 'he', dir: 'rtl', settings: 'הגדרות' },
    { code: 'ar', shown: 'en', dir: 'ltr', settings: 'Settings' },
];

async function capture(page, name) {
    if (!evidence) return;
    await fs.mkdir(evidence, { recursive: true });
    await fs.writeFile(path.join(evidence, name + '.png'), await page.screenshot());
}

async function mountIn(page, code, shown = code) {
    await page.mount('', SHELL);
    await page.evalFn((saved) => window.__shell.mount({
        backends: {
            local: { kind: 'memory', get: (key) => (key.endsWith('language') ? saved : undefined), set() {}, remove() {} },
        },
    }), code);
    await page.evalFn(async (wanted) => {
        const started = performance.now();
        const shown = () => document.querySelector('app-root')?.shadowRoot?.querySelector('live-screen')?.shadowRoot;
        while ((document.documentElement.lang !== wanted || !shown()) && performance.now() - started < 5000) {
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
    }, shown);
    await page.settle(8);
}

function liveLayout(page) {
    return page.evalFn(() => {
        const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen').shadowRoot;
        const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right }; };
        const html = document.documentElement;
        return {
            lang: html.lang,
            dir: html.dir,
            overflow: html.scrollWidth - html.clientWidth,
            width: innerWidth,
            rail: box(live.querySelector('live-rail')),
            main: box(live.querySelector('live-main')),
            library: box(live.querySelector('live-header ui-icon-button[slot="lead"]')),
            text: live.textContent.replace(/\s+/g, ' '),
        };
    });
}

function settingsTitle(page) {
    return page.evalFn(async () => {
        const root = document.querySelector('app-root').shadowRoot;
        const started = performance.now();
        let title = null;
        while (!title && performance.now() - started < 5000) {
            const screen = root.querySelector('settings-screen');
            title = screen?.shadowRoot?.querySelector('ui-page-header')?.shadowRoot?.querySelector('h1') ?? null;
            if (!title) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        const b = title.getBoundingClientRect();
        return { left: b.left, right: b.right, width: innerWidth, text: title.textContent.trim() };
    });
}

const CONTROLS = '<ui-switch id="switch" checked></ui-switch><ui-select id="select" style="inline-size: 320px" options="[&quot; &quot;]"></ui-select>';
const CONTROL_MODULES = ['/src/components/ui-switch.js', '/src/components/ui-select.js'];

async function controlsIn(page, dir) {
    await page.evalFn((value) => { document.documentElement.dir = value; }, dir);
    await page.mount(CONTROLS, CONTROL_MODULES);
    await page.settle(6);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const boxes = await page.evalFn(() => {
        const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
        const toggle = document.getElementById('switch');
        const field = document.getElementById('select').shadowRoot.querySelector('select');
        return { track: box(toggle), knob: box(toggle.shadowRoot.querySelector('.knob')), field: box(field), ratio: devicePixelRatio };
    });
    const img = decodePng(await page.screenshot());
    const { field, ratio } = boxes;
    const y = Math.round(((field.top + field.bottom) / 2) * ratio);
    const pixel = (x) => { const at = (y * img.width + x) * img.channels; return img.data[at] + img.data[at + 1] + img.data[at + 2]; };
    const from = Math.ceil((field.left + 4) * ratio);
    const to = Math.floor((field.right - 4) * ratio);
    const base = pixel(Math.round(((field.left + field.right) / 2) * ratio));
    const ink = [];
    for (let x = from; x <= to; x += 1) if (Math.abs(pixel(x) - base) > 60) ink.push(x / ratio);
    return { ...boxes, caret: ink.length ? { left: Math.min(...ink), right: Math.max(...ink) } : null };
}

for (const geometry of GATE_A_GEOMETRIES) {
    test(`${geometry.name}: a checked switch and the select arrow sit at the inline end in both directions`, () => browser.withPage({ geometry }, async (page) => {
        for (const dir of ['ltr', 'rtl']) {
            const { track, knob, field, caret } = await controlsIn(page, dir);
            const knobMiddle = (knob.left + knob.right) / 2;
            const trackMiddle = (track.left + track.right) / 2;
            assert.ok(caret, `${dir}: the select draws its arrow`);
            const caretMiddle = (caret.left + caret.right) / 2;
            if (dir === 'rtl') {
                assert.ok(knobMiddle < trackMiddle, `${dir}: the knob of a checked switch is at the left (${knobMiddle} < ${trackMiddle})`);
                assert.ok(caretMiddle < field.left + (field.right - field.left) / 4, `${dir}: the select arrow is at the left (${caretMiddle} in ${field.left}..${field.right})`);
            } else {
                assert.ok(knobMiddle > trackMiddle, `${dir}: the knob of a checked switch is at the right (${knobMiddle} > ${trackMiddle})`);
                assert.ok(caretMiddle > field.right - (field.right - field.left) / 4, `${dir}: the select arrow is at the right (${caretMiddle} in ${field.left}..${field.right})`);
            }
            assert.ok(caret.right - caret.left < 24, `${dir}: the arrow is one mark, ${caret.right - caret.left} px wide`);
        }
    }));

    for (const language of LANGUAGES) {
        const opens = language.shown ? `a saved ${language.code} opens in ${language.shown}, ` : `the live screen in ${language.code} `;
        test(`${geometry.name}: ${opens}sets the document direction and lays out from the ${language.dir === 'rtl' ? 'right' : 'left'}`, () => browser.withPage({ geometry }, async (page) => {
            await mountIn(page, language.code, language.shown);
            const layout = await liveLayout(page);
            assert.equal(layout.lang, language.shown ?? language.code);
            assert.equal(layout.dir, language.dir);
            assert.ok(layout.text.includes(language.settings), `the live screen shows ${language.settings}`);
            assert.ok(layout.overflow <= 0, `no sideways scroll (${layout.overflow} px)`);
            if (language.dir === 'rtl') {
                assert.ok(layout.rail.left > layout.main.left, 'the rail sits at the right of the chart');
                assert.ok(Math.abs(layout.rail.right - layout.width) <= 1, 'the rail meets the right edge');
                assert.ok(layout.library.left > layout.width / 2, 'the profile button leads from the right');
            } else {
                assert.ok(layout.rail.left < layout.main.left, 'the rail sits at the left of the chart');
                assert.ok(layout.rail.left <= 1, 'the rail meets the left edge');
                assert.ok(layout.library.right < layout.width / 2, 'the profile button leads from the left');
            }
            await capture(page, `right-to-left-live-${language.code}-${geometry.name}`);
        }));

        test(`${geometry.name}: the settings title in ${language.code} starts at the ${language.dir === 'rtl' ? 'right' : 'left'}`, () => browser.withPage({ geometry }, async (page) => {
            await mountIn(page, language.code, language.shown);
            await page.evalFn(() => window.__shell.goto('settings'));
            await page.settle(8);
            const title = await settingsTitle(page);
            assert.equal(title.text, language.settings);
            if (language.dir === 'rtl') assert.ok(title.left > title.width / 2, `title at ${title.left}..${title.right}`);
            else assert.ok(title.right < title.width / 2, `title at ${title.left}..${title.right}`);
            const overflow = await page.evalFn(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
            assert.ok(overflow <= 0, `no sideways scroll (${overflow} px)`);
            await capture(page, `right-to-left-settings-${language.code}-${geometry.name}`);
        }));
    }
}
