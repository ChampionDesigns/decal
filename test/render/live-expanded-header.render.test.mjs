/**
 * The expanded chart's header and value axes stay readable: no header text prints over
 * another, none runs past the screen edge, and no two tick numbers on a value axis meet.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR } from '../harness/index.js';
import { RECORDED_SHOT_IDS } from '../fixtures/chart-shots.js';

const MODULE = ['/src/screens/live-screen.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"><live-screen></live-screen></div>';

const SCREEN = 'live-screen';
const WELL = `${SCREEN} >>> ui-chart-card >>> .well`;
const OVERLAY = `${SCREEN} >>> live-expanded-chart`;

const feed = (id) => `(async () => {
    const { createShotBuffer } = await import('/src/stores/shot-buffer.js');
    const record = await (await fetch('/tools/rea-fixtures/api__v1__shots__${id}.json')).json();
    const screen = document.querySelector('live-screen');
    await screen.updateComplete;
    const card = screen.shadowRoot.querySelector('ui-chart-card');
    await card.ready;
    const buffer = createShotBuffer({});
    buffer.open(record.id, {});
    for (const row of record.measurements) buffer.addSample(row);
    screen.shot = buffer;
    await screen.updateComplete;
    await card.updateComplete;
    card.drawNow();
    return card.derivation.ok;
})()`;

/** Every piece of header text, by the box its glyphs fill, not by the box of its element. */
const HEADER_TEXT = `(() => {
    const overlay = document.querySelector('live-screen').shadowRoot.querySelector('live-expanded-chart');
    const head = overlay.shadowRoot.getElementById('head');
    const pieces = [];
    const walk = (root, owner) => {
        for (const node of root.childNodes) {
            if (node.nodeType === Node.TEXT_NODE) {
                const text = node.textContent.trim();
                if (!text) continue;
                const range = document.createRange();
                range.selectNodeContents(node);
                const r = range.getBoundingClientRect();
                const el = node.parentElement;
                const style = getComputedStyle(el);
                let boxed = el;
                while (boxed && boxed.getBoundingClientRect().width === 0) {
                    boxed = boxed.parentElement ?? boxed.getRootNode().host ?? null;
                }
                const box = boxed.getBoundingClientRect();
                pieces.push({
                    owner,
                    text,
                    left: r.left, right: r.right, top: r.top, bottom: r.bottom,
                    boxLeft: box.left,
                    boxRight: box.right,
                    clamped: style.webkitLineClamp !== 'none',
                });
                continue;
            }
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            const id = node.getAttribute('data-term') ?? node.id ?? '';
            walk(node, id ? (owner ? owner + '/' + id : id) : owner);
            if (node.shadowRoot) walk(node.shadowRoot, owner + '/' + node.tagName.toLowerCase());
        }
    };
    walk(head, '');
    const h = head.getBoundingClientRect();
    return { pieces, head: { left: h.left, right: h.right }, viewport: innerWidth };
})()`;

/** The drawn tick labels of each value axis, in CSS px, with the height of their glyphs measured. */
const VALUE_TICKS = `(() => {
    const overlay = document.querySelector('live-screen').shadowRoot.querySelector('live-expanded-chart');
    const out = [];
    for (const card of overlay.shadowRoot.querySelectorAll('ui-chart-card')) {
        const u = card.plotHandle?.raw;
        if (!u) continue;
        u.axes.forEach((axis, i) => {
            if (i === 0 || axis.show === false || !Array.isArray(axis._splits)) return;
            const ratio = u.bbox.height / u.over.clientHeight;
            const ctx = u.ctx;
            ctx.save();
            ctx.font = axis.font[0];
            const ticks = [];
            axis._splits.forEach((v, k) => {
                const label = axis._values?.[k];
                if (label == null || label === '') return;
                const m = ctx.measureText(String(label));
                const height = (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent) / ratio;
                ticks.push({ value: v, label: String(label), y: u.valToPos(v, axis.scale), height });
            });
            ctx.restore();
            out.push({ plot: card.dataset.plot, ticks });
        });
    }
    return out;
})()`;

const overlaps = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5
    && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of [BENCH, FLOOR]) {
    describe(`the expanded chart header and value axes @ ${geometry.name}`, () => {
        const opened = (id, fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULE);
            await page.settle(4);
            assert.equal(await page.eval(feed(id)), true, 'the premise: there is a shot to expand');
            await page.focusVisible(WELL);
            await page.press('Enter');
            await page.settle(4);
            assert.equal(await page.evalFn((s) => window.__h.need(s).open === true, OVERLAY), true,
                'the premise: Enter opens the expanded chart');
            assert.deepEqual(page.pageErrors, [], 'the screen must run without throwing');
            await fn(page);
        });

        for (const id of RECORDED_SHOT_IDS) {
            const shot = id.slice(0, 8);

            test(`shot ${shot}: no two header texts print over each other`, () => opened(id, async (page) => {
                const { pieces } = await page.eval(HEADER_TEXT);
                for (const term of ['time', 'pressure', 'flow', 'compliance']) {
                    assert.ok(pieces.some((p) => p.owner.includes(term)),
                        `the premise: the summary shows the ${term} term`);
                }
                for (let i = 0; i < pieces.length; i += 1) {
                    for (let j = i + 1; j < pieces.length; j += 1) {
                        assert.ok(!overlaps(pieces[i], pieces[j]),
                            `"${pieces[i].text}" (${pieces[i].owner}) overlaps "${pieces[j].text}" (${pieces[j].owner}): `
                            + JSON.stringify([pieces[i], pieces[j]]));
                    }
                }
            }));

            test(`shot ${shot}: every header text is shown whole`, () => opened(id, async (page) => {
                const { pieces, head, viewport } = await page.eval(HEADER_TEXT);
                for (const p of pieces) {
                    assert.ok(p.left >= Math.max(0, head.left) - 0.5 && p.right <= Math.min(viewport, head.right) + 0.5,
                        `"${p.text}" (${p.owner}) runs past the header edge: ${JSON.stringify({ p, head, viewport })}`);
                    if (p.clamped) continue;
                    assert.ok(p.left >= p.boxLeft - 0.5 && p.right <= p.boxRight + 0.5,
                        `"${p.text}" (${p.owner}) is wider than its own box, so it spills onto a neighbour: `
                        + JSON.stringify(p));
                }
            }));

            test(`shot ${shot}: adjacent tick numbers on a value axis do not meet`, () => opened(id, async (page) => {
                const axes = await page.eval(VALUE_TICKS);
                assert.ok(axes.some((a) => a.plot === 'temp'), 'the premise: the temperature axis is drawn');
                for (const { plot, ticks } of axes) {
                    assert.ok(ticks.length >= 2, `${plot}: at least two tick numbers are drawn`);
                    const byY = [...ticks].sort((a, b) => a.y - b.y);
                    for (let k = 1; k < byY.length; k += 1) {
                        const gap = Math.abs(byY[k].y - byY[k - 1].y);
                        const need = (byY[k].height + byY[k - 1].height) / 2;
                        assert.ok(gap >= need,
                            `${plot}: "${byY[k - 1].label}" and "${byY[k].label}" are ${gap.toFixed(1)} px apart, `
                            + `their labels need ${need.toFixed(1)} px`);
                    }
                }
            }));
        }

        test('with no shot and nothing to summarise, the header keeps one row', () => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULE);
            await page.settle(4);
            const C_OBSERVED_BIT = await page.eval(`import('/src/lib/expanded-summary.js').then((m) => m.C_OBSERVED_BIT)`);
            const rows = await page.evalFn((s, bit) => {
                const overlay = window.__h.need(s);
                overlay.compliance = { compliance: 1.2, flags: bit };
                overlay.open = true;
                return overlay.updateComplete.then(() => {
                    const head = overlay.shadowRoot.getElementById('head');
                    const style = getComputedStyle(head);
                    const inner = head.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
                    const scale = window.__screenFit?.scale() ?? 1;
                    const tallest = Math.max(...[...head.children].map((c) => c.getBoundingClientRect().height)) / scale;
                    return {
                        inner,
                        tallest,
                        empty: Boolean(overlay.shadowRoot.getElementById('empty')),
                        summary: Boolean(overlay.shadowRoot.getElementById('summary')),
                    };
                });
            }, OVERLAY, C_OBSERVED_BIT);
            assert.equal(rows.summary, false, 'the premise: there is no summary term to show');
            assert.equal(rows.empty, true, 'the premise: the overlay shows its empty state');
            assert.ok(Math.abs(rows.inner - rows.tallest) < 0.5,
                `the header is taller than its tallest cell: ${JSON.stringify(rows)}`);
        }));

        test('a value scale without a finite end draws no ticks and does not hang', () => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULE);
            const out = await page.eval(`(async () => {
                const { EVEN_TICKS } = await import('/src/screens/live-expanded-chart.js');
                const u = { ctx: null, axes: [], bbox: { height: 100 } };
                return [
                    EVEN_TICKS.splits(u, 1, 0, Infinity),
                    EVEN_TICKS.splits(u, 1, -Infinity, 10),
                    EVEN_TICKS.splits(u, 1, NaN, 10),
                    EVEN_TICKS.splits(u, 1, 60, 90).length > 0,
                ];
            })()`);
            assert.deepEqual(out, [[], [], [], true]);
        }));
    });
}
