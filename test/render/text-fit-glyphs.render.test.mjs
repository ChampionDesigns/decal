import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { launch, BENCH, REPO_ROOT } from '../harness/index.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const SCRIPTS = [
    { code: 'ar', tag: 'ar', sample: 'الإعدادات' },
    { code: 'he', tag: 'he', sample: 'הגדרות' },
    { code: 'ko', tag: 'ko', sample: '설정' },
    { code: 'zh-hans', tag: 'zh-Hans', sample: '设置' },
    { code: 'zh-hant', tag: 'zh-Hant', sample: '設定' },
];

async function charactersOf(code) {
    const raw = JSON.parse(await fs.readFile(path.join(REPO_ROOT, 'i18n', `${code}.json`), 'utf8'));
    const chars = new Set();
    for (const value of Object.values(raw.strings)) {
        for (const ch of String(value)) {
            if (ch.codePointAt(0) < 0x2000) {
                if (/[\p{L}\p{N}]/u.test(ch) && ch.codePointAt(0) >= 0x0370) chars.add(ch);
                continue;
            }
            if (/[\p{L}\p{N}\p{P}]/u.test(ch)) chars.add(ch);
        }
    }
    return [...chars];
}

function missingGlyphs(page, tag, chars) {
    return page.evalFn((lang, list) => {
        document.documentElement.lang = lang;
        const family = getComputedStyle(document.body).fontFamily;
        const canvas = document.createElement('canvas');
        canvas.width = 48;
        canvas.height = 48;
        canvas.lang = lang;
        document.body.append(canvas);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const draw = (ch) => {
            ctx.clearRect(0, 0, 48, 48);
            ctx.font = `32px ${family}`;
            ctx.textBaseline = 'middle';
            ctx.fillText(ch, 4, 24);
            return ctx.getImageData(0, 0, 48, 48).data.join(',');
        };
        const missing = new Set([draw('\u{10FFFD}'), draw('￿'), draw('͸')]);
        const blank = draw(' ');
        const out = list.filter((ch) => {
            const seen = draw(ch);
            return missing.has(seen) || seen === blank;
        });
        canvas.remove();
        return { family, missing: out };
    }, tag, chars);
}

async function platformFonts(page, tag, sample) {
    await page.evalFn((lang, text) => {
        document.documentElement.lang = lang;
        const p = document.createElement('p');
        p.id = 'glyph-sample';
        p.style.fontFamily = 'var(--ui-font-family)';
        p.textContent = text;
        document.body.append(p);
    }, tag, sample);
    await page.settle(2);
    const { root } = await page.send('DOM.getDocument', { depth: -1 });
    const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#glyph-sample' });
    const { fonts } = await page.send('CSS.getPlatformFontsForNode', { nodeId });
    await page.evalFn(() => document.getElementById('glyph-sample').remove());
    return fonts.map((f) => f.familyName);
}

for (const script of SCRIPTS) {
    test(`every letter of the ${script.code} catalog is drawn with a real glyph through the font stack`, () => browser.withPage({ geometry: BENCH }, async (page) => {
        const chars = await charactersOf(script.code);
        assert.ok(chars.length > 10, `the ${script.code} catalog has letters to draw`);
        const { family, missing } = await missingGlyphs(page, script.tag, chars);
        const fonts = await platformFonts(page, script.tag, script.sample);
        assert.ok(!fonts.every((name) => /geist/i.test(name)), `${script.code} is drawn in ${fonts.join(', ')}, which has none of its letters`);
        assert.deepEqual(missing, [], `${missing.length} of ${chars.length} letters of ${script.code} have no glyph in ${family}; the sample draws in ${fonts.join(', ')}`);
    }));
}
