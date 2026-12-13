import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';
import { auditTextFit } from '../harness/text-fit.js';
import { isAllowed, keyFor } from '../harness/text-fit-suite.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const AUDIT = `(${auditTextFit.toString()})({})`;

async function findingsFor(markup) {
    return browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount(markup, []);
        await page.settle(2);
        const { findings } = await page.eval(AUDIT);
        return findings.map((f) => `${f.kind}:${f.text}`);
    });
}

test('a label wider than a box that hides overflow is an overflow', async () => {
    const found = await findingsFor('<p style="inline-size: 80px; overflow: hidden; white-space: nowrap">A label that is far too long</p>');
    assert.ok(found.includes('overflow-x:A label that is far too long'), found.join('\n'));
});

test('a label cut with an ellipsis is an ellipsis, so the list of allowed cuts decides', async () => {
    const found = await findingsFor('<p style="inline-size: 80px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">A label that is far too long</p>');
    assert.ok(found.includes('ellipsis:A label that is far too long'), found.join('\n'));
});

test('a label cut by a parent that hides overflow is clipped', async () => {
    const found = await findingsFor('<div style="inline-size: 80px; overflow: hidden"><span style="white-space: nowrap">A label that is far too long</span></div>');
    assert.ok(found.includes('clipped-x:A label that is far too long'), found.join('\n'));
});

test('a third line in a box two lines tall is clipped', async () => {
    const found = await findingsFor('<div style="inline-size: 90px; block-size: 2.4em; line-height: 1.2; overflow: hidden"><span>one two three four five six seven eight</span></div>');
    assert.ok(found.some((f) => f.startsWith('clipped-y:')), found.join('\n'));
});

test('a tight line height alone is not a cut', async () => {
    const found = await findingsFor('<p style="line-height: 1; overflow: hidden; white-space: nowrap; inline-size: 300px">Tight but whole</p>');
    assert.deepEqual(found, []);
});

test('a fixed menu inside a scrolling list is not clipped by the list', async () => {
    const found = await findingsFor('<div style="inline-size: 120px; block-size: 60px; overflow: auto"><div style="position: fixed; inset-block-start: 100px; inset-inline-start: 100px; white-space: nowrap">A menu item wider than the list</div></div>');
    assert.deepEqual(found, []);
});

test('a fixed menu inside a box with paint containment is clipped by it', async () => {
    const found = await findingsFor('<div style="contain: paint; inline-size: 120px; block-size: 60px; overflow: hidden"><div style="position: fixed; inset-block-start: 10px; inset-inline-start: 10px; white-space: nowrap">A menu item wider than the box</div></div>');
    assert.ok(found.includes('clipped-x:A menu item wider than the box'), found.join('\n'));
});

test('a label past the edge of the screen is reported, and the page scrolls sideways', async () => {
    const found = await findingsFor('<p style="margin-inline-start: 1200px; white-space: nowrap">Off the edge</p>');
    assert.ok(found.includes('past-viewport-x:Off the edge'), found.join('\n'));
    assert.ok(found.some((f) => f.startsWith('page-scrolls-sideways')), found.join('\n'));
});

test('two labels drawn over each other are reported', async () => {
    const found = await findingsFor('<div style="position: relative"><span style="position: absolute">First label</span><span style="position: absolute; inset-inline-start: 20px">Second label</span></div>');
    assert.ok(found.some((f) => f.startsWith('text-on-text:')), found.join('\n'));
});

test('a label drawn over a button is reported', async () => {
    const found = await findingsFor('<div style="position: relative"><button style="inline-size: 120px; block-size: 40px">Go</button><span style="position: absolute; inset-inline-start: 50px; inset-block-start: 10px">Over the button</span></div>');
    assert.ok(found.some((f) => f.startsWith('text-on-control:Over the button')), found.join('\n'));
});

test('a label on a tap layer that covers the whole screen is not on a control', async () => {
    const found = await findingsFor('<button style="position: fixed; inset: 0; background: none; border: 0"></button><p style="position: fixed; inset-block-end: 20px; inset-inline-start: 20px">Tap anywhere to wake</p>');
    assert.deepEqual(found, []);
});

test('a word broken across two lines without a hyphen is reported', async () => {
    const found = await findingsFor('<p lang="en" style="inline-size: 40px; overflow-wrap: anywhere">Unbreakable</p>');
    assert.ok(found.includes('word-broken:Unbreakable'), found.join('\n'));
});

test('a word that the browser hyphenates is not reported', async () => {
    const found = await findingsFor('<p style="inline-size: 60px; hyphens: auto">Heißwasser</p>');
    assert.ok(!found.some((f) => f.startsWith('word-broken')), found.join('\n'));
});

test('slotted text takes its hyphenation from the slot', async () => {
    const found = await browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount('<div id="host" lang="de">Heißwasser</div>', []);
        await page.evalFn(() => {
            const root = document.getElementById('host').attachShadow({ mode: 'open' });
            root.innerHTML = '<span style="display: block; inline-size: 60px; overflow-wrap: anywhere; hyphens: auto"><slot></slot></span>';
        });
        await page.settle(2);
        const { findings } = await page.eval(AUDIT);
        return findings.map((f) => f.kind);
    });
    assert.ok(!found.includes('word-broken'), found.join('\n'));
});

test('a word broken where the language has no hyphenation is reported, even with hyphens on', async () => {
    const found = await findingsFor('<p lang="ar" dir="rtl" style="inline-size: 50px; overflow-wrap: break-word; hyphens: auto">والاستقلالية</p>');
    assert.ok(found.includes('word-broken:والاستقلالية'), found.join('\n'));
});

test('slotted text is cut by a clipping box inside the shadow tree', async () => {
    const found = await browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount('<div id="host">A label that is far too long</div>', []);
        await page.evalFn(() => {
            const root = document.getElementById('host').attachShadow({ mode: 'open' });
            root.innerHTML = '<span style="display: block; inline-size: 80px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis"><slot></slot></span>';
        });
        await page.settle(2);
        const { findings } = await page.eval(AUDIT);
        return findings.map((f) => `${f.kind}:${f.text}`);
    });
    assert.ok(found.includes('ellipsis:A label that is far too long'), found.join('\n'));
});

test('slotted text in a fixed host is still cut by a clipping box inside the shadow tree', async () => {
    const found = await browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount('<div id="host" style="position: fixed; inset-block-start: 10px; inset-inline-start: 10px">A label that is far too long</div>', []);
        await page.evalFn(() => {
            const root = document.getElementById('host').attachShadow({ mode: 'open' });
            root.innerHTML = '<span style="display: block; inline-size: 80px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis"><slot></slot></span>';
        });
        await page.settle(2);
        const { findings } = await page.eval(AUDIT);
        return findings.map((f) => `${f.kind}:${f.text}`);
    });
    assert.ok(found.includes('ellipsis:A label that is far too long'), found.join('\n'));
});

test('the fallback text of an empty slot is measured like any text', async () => {
    const found = await browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount('<div id="host"></div>', []);
        await page.evalFn(() => {
            const root = document.getElementById('host').attachShadow({ mode: 'open' });
            root.innerHTML = '<span style="display: block; inline-size: 60px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis"><slot>A fallback label too long</slot></span>';
        });
        await page.settle(2);
        const { findings } = await page.eval(AUDIT);
        return findings.map((f) => `${f.kind}:${f.text}`);
    });
    assert.ok(found.includes('ellipsis:A fallback label too long'), found.join('\n'));
});

test('a label in a list that scrolls in its own block axis is not a cut', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => `<div>Row ${i}</div>`).join('');
    const found = await findingsFor(`<div style="block-size: 100px; overflow: auto">${rows}</div>`);
    assert.deepEqual(found, []);
});

test('only an ellipsis on the list of allowed cuts is allowed', () => {
    const where = 'app-root > settings-screen > settings-bespoke-leaf#bespoke > section#plugin-list > span.ui-caption.plugin-blurb';
    assert.ok(isAllowed({ kind: 'ellipsis', where }));
    assert.equal(isAllowed({ kind: 'overflow-x', where }), null);
    assert.equal(isAllowed({ kind: 'ellipsis', where: 'app-root > live-screen > span' }), null);
});

test('a text on screen is traced back to its catalog key', () => {
    const catalog = new Map([['Réglages', 'Settings'], ['Étape {n} sur {total}', 'Step {n} of {total}']]);
    assert.equal(keyFor(catalog, 'Réglages'), 'Settings');
    assert.equal(keyFor(catalog, 'Étape 2 sur 5'), 'Step {n} of {total}');
    assert.equal(keyFor(catalog, 'nothing like it'), null);
});
