/**
 * The cursor's other half, on the two History pages.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';
import { accessibleNames } from '../harness/editor.js';
import { FLOW_PLOTS } from '../../src/lib/history-series.js';

const SHOT_A = '/tools/rea-fixtures/api__v1__shots__5fc3f631-6b18-471b-9800-00d552dbbecb.json';
const SHOT_B = '/tools/rea-fixtures/api__v1__shots__d5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3.json';

/** One page, at a height that keeps BOTH plots on the glass (above the branch). */
const pageStage = (tag, h = 700) => `
<div id="stage" style="inline-size: 1100px; block-size: ${h}px; display: grid;
     grid-template-rows: minmax(0,1fr); grid-template-columns: minmax(0,1fr)">
  <${tag} id="page-under-test"></${tag}>
</div>`;

const FEED = (tag) => `(async () => {
  const { deriveFromRecord } = await import('/src/lib/shot-derivation.js');
  const gate = (p, f, v) => ((f >= 0.3 && p >= 0.3 && Number.isFinite(v)) ? v : null);
  const upgrade = (record) => ({ ...record, measurements: record.measurements.map((m) => {
    const machine = m.machine; const p = machine && machine.pressure; const f = machine && machine.flow;
    if (typeof p !== 'number' || typeof f !== 'number') return m;
    const next = { ...machine };
    const R = gate(p, f, p / (f * f)); const Z = gate(p, f, p / f); const W = gate(p, f, 0.1 * p * f);
    if (R !== null) next.puckResistanceDerived = R;
    if (Z !== null) next.loadImpedanceDerived = Z;
    if (W !== null) next.hydraulicPowerDerived = W;
    return { ...m, machine: next };
  }) });
  const [a, b] = await Promise.all([
    fetch('${SHOT_A}').then((r) => r.json()),
    fetch('${SHOT_B}').then((r) => r.json()),
  ]);
  const page = document.querySelector('${tag}');
  page.derivationA = deriveFromRecord(upgrade(a));
  page.derivationB = deriveFromRecord(upgrade(b));
  page.offset = 0;
  await page.updateComplete;
  const cards = [...page.renderRoot.querySelectorAll('ui-chart-card')];
  await Promise.all(cards.map((c) => c.ready));
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
  return { ok: page.derivationA.ok, cards: cards.length };
})()`;

/** Everything one card is SAYING right now, read raw through the shadow boundary. */
const READ = (tag, id) => `(() => {
  const page = document.querySelector('${tag}');
  const card = page.renderRoot.getElementById('${id}');
  const legend = card.querySelector('ui-chart-legend');
  const foot = card.querySelector('[slot="foot"]');
  const cursorEl = card.renderRoot.querySelector('.cursor');
  return {
    values: legend ? { ...(legend.values ?? {}) } : null,
    chips: legend
      ? [...legend.renderRoot.querySelectorAll('.value')].map((n) => n.textContent.trim())
      : null,
    foot: foot ? foot.textContent.trim() : null,
    footBox: foot ? +foot.getBoundingClientRect().height.toFixed(2) : null,
    cursor: { ...card.cursor, values: { ...card.cursor.values } },
    hidden: cursorEl.hidden,
    shape: cursorEl.dataset.shape ?? null,
    x: cursorEl.style.getPropertyValue('--_ui-chart-cursor-x'),
  };
})()`;

let browser;
before(async () => { browser = await launch({ geometry: BENCH }); });
after(async () => { await browser.close(); });

const mounted = (tag, fn, h = 700) => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(pageStage(tag, h), [`/src/screens/${tag}.js`]);
    const fed = await page.eval(FEED(tag));
    assert.equal(fed.ok, true, 'the fixture must derive, or nothing below is about a chart');
    await fn(page);
});

/** Sweep the pointer across a well and read the card at every stop. */
async function sweep(page, wellSelector, readExpr, stops = 5) {
    const box = await page.box(wellSelector);
    const out = [];
    for (let i = 1; i <= stops; i += 1) {
        const x = box.left + (box.width * i) / (stops + 1);
        const y = box.top + box.height / 2;
        await page.mouse('mouseMoved', x, y);
        out.push(await page.eval(readExpr));
    }
    return out;
}

describe('the History cursor readout', () => {
    describe('the flow page\'s two time charts (F-032)', () => {
        for (const plot of FLOW_PLOTS) {
            test(`${plot.id}: a scrub names the numbers the chart drew, and clears on leave`,
                () => mounted('history-flow-page', async (page) => {
                    const card = `#page-under-test >>> #plot-${plot.id}`;
                    const read = READ('history-flow-page', `plot-${plot.id}`);

                    const resting = await page.eval(read);
                    assert.deepEqual(resting.values, {},
                        'before the drag the card names no cursor value');
                    assert.equal(resting.foot, '');

                    const readings = await sweep(page, `${card} >>> .well`, read);

                    assert.ok(readings.every((r) => r.cursor.active),
                        `the cursor must be live at every swept point: ${
                            JSON.stringify(readings.map((r) => r.cursor.idx))}`);

                    for (const r of readings) {
                        assert.ok(Object.keys(r.values).length > 0,
                            `legend.values is still empty at idx ${r.cursor.idx}`);
                        assert.ok(r.chips.length > 0,
                            'and the chips must actually print them, not merely hold them');
                        assert.ok(r.foot.length > 0, 'the foot names the reading');
                        assert.match(r.foot, /\d s$/, 'ending in the second it belongs to');
                    }

                    /* AND THEY TRACK. Same claim as the index: a readout that never
                     * changed would be a readout of the first sample, forever. */
                    const printed = readings.map((r) => JSON.stringify(r.values));
                    assert.ok(new Set(printed).size > 1,
                        `the values must change as the pointer moves: ${printed.join(' | ')}`);

                    /* THE ANNOUNCED STRIP COSTS NO LAYOUT — it is a live region, not a
                     * row: a visible foot would take its height out of the plot under
                     * the finger reading it. */
                    assert.equal(readings[0].footBox, 0);

                    /* LIFTING THE POINTER CLEARS IT (the intent's own second half). */
                    const box = await page.box(`${card} >>> .well`);
                    await page.mouse('mouseMoved', box.left - 40, box.top - 40);
                    const after = await page.eval(read);
                    assert.equal(after.cursor.active, false);
                    assert.deepEqual(after.values, {});
                    assert.equal(after.foot, '');
                }));
        }

        test('a chip turned OFF stops naming a number, and turning it back on restores it (F-006)',
            () => mounted('history-flow-page', async (page) => {
                const card = '#page-under-test >>> #plot-top';
                const chip = `${card} ui-chart-legend >>> #chip-pressure`;
                const read = READ('history-flow-page', 'plot-top');
                const box = await page.box(`${card} >>> .well`);
                const scrub = async () => {
                    await page.mouse('mouseMoved',
                        box.left + box.width / 2, box.top + box.height / 2);
                    return page.eval(read);
                };

                const before = await scrub();
                assert.ok(Object.hasOwn(before.values, 'pressure'),
                    'the chart draws pressure, so the reading names it');
                const named = Object.keys(before.values).length;
                assert.ok(named > 1, 'and it names more than the one channel');

                await page.click(chip);
                await page.settle();
                const off = await scrub();
                assert.equal(Object.hasOwn(off.values, 'pressure'), false,
                    'a channel the plot is no longer drawing must not still be named — '
                    + '"the same numbers the chart drew" would stop being true');
                assert.equal(Object.keys(off.values).length, named - 1,
                    'and ONLY that channel drops out');

                await page.click(chip);
                await page.settle();
                const back = await scrub();
                assert.ok(Object.hasOwn(back.values, 'pressure'),
                    'showing the trace again brings its number back');
            }));
    });

    describe('the power page', () => {
        test('the derived chart names R and Z in their REAL units, not the log the axis is in',
            () => mounted('history-power-page', async (page) => {
                const read = READ('history-power-page', 'plot-derived');
                const readings = await sweep(
                    page, '#page-under-test >>> #plot-derived >>> .well', read);
                const named = readings.filter((r) => Object.keys(r.values).length > 0);
                assert.ok(named.length > 0,
                    `the derived chart named nothing anywhere: ${
                        JSON.stringify(readings.map((r) => r.cursor.idx))}`);
                for (const r of named) {
                    for (const [key, text] of Object.entries(r.values)) {
                        const value = Number(text);
                        assert.ok(Number.isFinite(value), `${key} read as ${text}`);
                        assert.ok(value >= 0,
                            `${key} read ${text} — that is the log10 the axis is in, not `
                            + 'the number the machine reported');
                    }
                }
            }));

        test('the trajectory well answers the gesture at all, and names three things (F-034)',
            () => mounted('history-power-page', async (page) => {
                const read = READ('history-power-page', 'plot-pq');
                const resting = await page.eval(read);
                assert.equal(resting.hidden, true, 'no pointer, no mark');
                assert.match(resting.foot, /^Pressure \(bar\) ↑ · Flow \(mL\/s\) →/);
                assert.match(resting.foot, /A wide.*B narrow; both measured/);
                assert.ok(resting.footBox > 0,
                    'the reading strip reserves its height at rest, so text appearing on '
                    + 'pointerdown does not take it out of the plot under the finger');

                const readings = await sweep(
                    page, '#page-under-test >>> #plot-pq >>> .well', read);

                assert.ok(readings.every((r) => r.cursor.active),
                    'the press used to be swallowed entirely: the card\'s whole shadow '
                    + 'markup was byte-identical across the gesture');
                assert.ok(readings.every((r) => r.hidden === false),
                    'and the cursor must be shown, not merely computed');
                assert.ok(readings.every((r) => r.shape === 'point'),
                    'a chart whose x is flow marks a POINT, not a vertical instant');

                for (const r of readings) {
                    const parts = r.foot.split('· A wide')[0].trim().split('·').map((s) => s.trim());
                    assert.equal(parts.length, 6,
                        `paired pressure, flow and time — got ${JSON.stringify(r.foot)}`);
                    assert.match(parts[0], /^A Pressure \d+(\.\d+)? bar$/);
                    assert.match(parts[1], /^Flow \d+(\.\d+)? mL\/s$/);
                    assert.match(parts[2], /^\d+(\.\d+)? s$/);
                    assert.match(parts[3], /^B Pressure \d+(\.\d+)? bar$/);
                    assert.match(parts[4], /^Flow \d+(\.\d+)? mL\/s$/);
                    assert.match(parts[5], /^\d+(\.\d+)? s$/);
                }

                const idxs = readings.map((r) => r.cursor.idx);
                assert.ok(new Set(idxs).size > 1,
                    `the mark must follow the pointer, not sit on one point: ${idxs}`);
                const xs = readings.map((r) => r.x);
                assert.ok(new Set(xs).size > 1,
                    `and its painted position must move with it: ${xs.join(' | ')}`);
            }));

        test('the trajectory cursor names A\'s OWN points, not a position it invented',
            () => mounted('history-power-page', async (page) => {
                const box = await page.box('#page-under-test >>> #plot-pq >>> .well');
                await page.mouse('mouseMoved',
                    box.left + box.width * 0.5, box.top + box.height * 0.5);
                const got = await page.eval(`(() => {
                  const p = document.querySelector('history-power-page');
                  const card = p.renderRoot.getElementById('plot-pq');
                  const point = card.cursor.point;
                  const source = card.cursorPoints[card.cursor.idx];
                  return { point, source, count: card.cursorPoints.length };
                })()`);
                assert.ok(got.count > 0, 'the page must have fed the card its path');
                assert.deepEqual(got.point, got.source,
                    'the mark stands on the point at that index of the drawn path');
            }));
    });

    describe('the scrub cue and the painted time', () => {
        const LINE = (tag, id) => `(() => {
          const page = document.querySelector('${tag}');
          const card = page.renderRoot.getElementById('${id}');
          const line = card.renderRoot.getElementById('scrub-line');
          if (!line) return null;
          const style = getComputedStyle(line);
          const box = line.getBoundingClientRect();
          const own = card.getBoundingClientRect();
          return {
            text: line.textContent.trim(),
            visible: style.visibility === 'visible' && style.display !== 'none'
              && Number(style.opacity) > 0.5,
            width: box.width,
            height: box.height,
            inside: box.left >= own.left - 0.5 && box.right <= own.right + 0.5
              && box.top >= own.top - 0.5 && box.bottom <= own.bottom + 0.5,
            clipped: line.scrollWidth > line.clientWidth + 0.5
              || line.scrollHeight > line.clientHeight + 0.5,
            t: card.cursor.active ? card.cursor.t : null,
          };
        })()`;

        const seen = (r, what) => {
            assert.ok(r, `${what}: the card paints no scrub line`);
            assert.ok(r.visible, `${what}: the line is not painted`);
            assert.ok(r.width > 0 && r.height > 0, `${what}: the line is ${r.width}x${r.height}`);
            assert.ok(r.inside, `${what}: the line falls outside its card`);
            assert.equal(r.clipped, false, `${what}: "${r.text}" is cut off`);
        };

        for (const [tag, id] of [
            ['history-flow-page', 'plot-top'],
            ['history-flow-page', 'plot-temp'],
            ['history-power-page', 'plot-derived'],
        ]) {
            for (const h of [700, 420]) {
                test(`${tag} ${id} at ${h} px: a cue at rest, the whole time while inspecting`,
                    () => mounted(tag, async (page) => {
                        const read = LINE(tag, id);
                        const resting = await page.eval(read);
                        seen(resting, 'at rest');
                        assert.match(resting.text, /drag/i, 'the cue does not say how to read the chart');

                        const before = resting.height;
                        const lines = await sweep(page, `#page-under-test >>> #${id} >>> .well`, read, 3);
                        for (const r of lines) {
                            seen(r, 'while inspecting');
                            assert.ok(Number.isFinite(r.t), 'the premise: the cursor is live');
                            assert.equal(r.text, `Time ${r.t.toFixed(1)} s`);
                            assert.equal(r.height, before, 'the line changes height under the finger');
                        }

                        const box = await page.box(`#page-under-test >>> #${id} >>> .well`);
                        await page.mouse('mouseMoved', box.left - 40, box.top - 40);
                        assert.equal((await page.eval(read)).text, resting.text,
                            'the cue does not come back when the pointer leaves');
                    }, h));
            }
        }

        test('the time follows the pointer on the other flow chart too', () => mounted('history-flow-page',
            async (page) => {
                const box = await page.box('#page-under-test >>> #plot-top >>> .well');
                await page.mouse('mouseMoved', box.left + box.width / 2, box.top + box.height / 2);
                const top = await page.eval(LINE('history-flow-page', 'plot-top'));
                const temp = await page.eval(LINE('history-flow-page', 'plot-temp'));
                assert.match(top.text, /^Time \d+\.\d s$/);
                assert.equal(temp.text, top.text, 'the two charts name different seconds');
            }));

        test('the trajectory shows the cue at rest and leaves the time to its own reading',
            () => mounted('history-power-page', async (page) => {
                const read = LINE('history-power-page', 'plot-pq');
                const resting = await page.eval(read);
                seen(resting, 'at rest');
                assert.match(resting.text, /drag/i);
                const lines = await sweep(page, '#page-under-test >>> #plot-pq >>> .well', read, 2);
                for (const r of lines) assert.doesNotMatch(r.text, /^Time /);
            }));
    });

    describe('the plot wells are named (F-016 rows 3-6)', () => {
        for (const [tag, ids] of [
            ['history-flow-page', ['plot-top', 'plot-temp']],
            ['history-power-page', ['plot-derived', 'plot-pq']],
        ]) {
            test(`${tag}: every well carries a non-empty accessible name`,
                () => mounted(tag, async (page) => {
                    const names = await accessibleNames(page);
                    const groups = names.filter((n) => n.role === 'group').map((n) => n.name);
                    for (const id of ids) {
                        const label = await page.evalFn((sel) => {
                            const el = window.__h.need(sel);
                            return { role: el.getAttribute('role'), name: el.getAttribute('aria-label') };
                        }, `#page-under-test >>> #${id} >>> .well`);
                        assert.equal(label.role, 'group',
                            'a bare div maps to `generic`, a role that takes no name at all');
                        assert.ok(label.name && label.name.length > 0,
                            `${id}'s well has no name`);
                        assert.ok(groups.includes(label.name),
                            `${id}'s name never reached the accessibility tree: `
                            + `${JSON.stringify(groups)}`);
                        assert.match(label.name, / scrub$/,
                            'and it names the CONTROL — the scrub — not just the chart');
                        assert.doesNotMatch(label.name, /— chart scrub$/,
                            'the long form is retired, not merely tolerated');
                    }
                }));
        }
    });
});
