/**
 * Render tests for the History chart pages over two different shots: each shot keeps its
 * own trace on the canvas, and Shot B alone is drawn with no empty state over it.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/src/screens/history-flow-page.js', '/src/screens/history-power-page.js'];

const SHOT_A = '/tools/rea-fixtures/api__v1__shots__cd020a51-f353-4ffb-8389-72c931640181.json';
const SHOT_B = '/tools/rea-fixtures/api__v1__shots__d5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3.json';

const stage = (tag) => `
<div id="stage" style="inline-size: 900px; block-size: 760px; display: grid;
     grid-template-rows: minmax(0,1fr); grid-template-columns: minmax(0,1fr)">
  <${tag} id="page-under-test"></${tag}>
</div>`;

const FEED = ({ tag, a, stepBackMs = 0, afterPoured = 50 }) => `(async () => {
  const { deriveFromRecord } = await import('/src/lib/shot-derivation.js');
  const { isPouring } = await import('/src/data/machine-state.js');
  const load = (url) => fetch(url).then((r) => r.json());
  const stepped = (record, afterPoured, backMs) => {
    let poured = 0;
    return { ...record, measurements: record.measurements.map((row) => {
      const late = poured >= afterPoured;
      if (isPouring(row.machine.state.state, row.machine.state.substate)) poured += 1;
      const ms = Date.parse(row.machine.timestamp + 'Z') - (late ? backMs : 0);
      return { ...row, machine: { ...row.machine,
        timestamp: new Date(ms).toISOString().replace('Z', '') } };
    }) };
  };
  const gate = (p, f, v) => ((f >= 0.3 && p >= 0.3 && Number.isFinite(v)) ? v : null);
  const upgrade = (record) => ({ ...record, measurements: record.measurements.map((m) => {
    const machine = m.machine; const p = machine && machine.pressure; const f = machine && machine.flow;
    if (typeof p !== 'number' || typeof f !== 'number') return m;
    const next = { ...machine };
    const R = gate(p, f, p / (f * f)); const Z = gate(p, f, p / f);
    if (R !== null) next.puckResistanceDerived = R;
    if (Z !== null) next.loadImpedanceDerived = Z;
    return { ...m, machine: next };
  }) });
  const page = document.querySelector('${tag}');
  const a = ${a ? `deriveFromRecord(stepped(await load('${SHOT_A}'), ${afterPoured}, ${stepBackMs}))` : 'null'};
  const b = deriveFromRecord(upgrade(await load('${SHOT_B}')));
  page.derivationA = a;
  page.derivationB = b;
  page.offset = 0;
  await page.updateComplete;
  const cards = [...page.renderRoot.querySelectorAll('ui-chart-card')];
  await Promise.all(cards.map((c) => c.ready));
  for (let i = 0; i < 4; i += 1) await new Promise((r) => requestAnimationFrame(r));
  return { a: Boolean(a && a.ok), b: Boolean(b && b.ok), steppedBack: a ? a.counts.steppedBack : 0,
    placed: a ? a.counts.inShot : 0 };
})()`;

/** Per series on the live uPlot instance: x order, and direction changes of its y. */
const READ_TRACES = (tag, id) => `(() => {
  const page = document.querySelector('${tag}');
  const card = page.renderRoot.getElementById('${id}');
  const u = card.plotHandle.raw;
  const xs = u.data[0];
  let back = -1;
  for (let i = 1; i < xs.length; i += 1) if (xs[i] < xs[i - 1]) { back = i; break; }
  const turns = (ys) => {
    let n = 0; let last = 0; let prev = null;
    for (const y of ys) {
      if (typeof y !== 'number') continue;
      if (prev !== null) {
        const d = Math.sign(y - prev);
        if (d && last && d !== last) n += 1;
        if (d) last = d;
      }
      prev = y;
    }
    return n;
  };
  const jump = (ys) => {
    let most = 0; let prev = null;
    for (const y of ys) {
      if (typeof y !== 'number') continue;
      if (prev !== null) most = Math.max(most, Math.abs(y - prev));
      prev = y;
    }
    return most;
  };
  const series = {};
  u.series.slice(1).forEach((s, i) => {
    const ys = u.data[i + 1] || [];
    series[s.label] = { turns: turns(ys), jump: jump(ys), drawn: ys.filter((y) => typeof y === 'number').length };
  });
  return { back, slots: xs.length, series };
})()`;

/** What a reader sees on each card: the empty state, its words, and the foot line. */
const READ_CARDS = (tag) => `(() => {
  const page = document.querySelector('${tag}');
  return [...page.renderRoot.querySelectorAll('ui-chart-card')].map((card) => {
    const state = card.querySelector('ui-empty-state');
    const overlay = card.renderRoot.querySelector('.empty');
    const prompt = card.querySelector('.prompt');
    const box = prompt ? prompt.getBoundingClientRect() : null;
    const plot = card.renderRoot.querySelector('.plot').getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    const u = card.plotHandle?.raw;
    let drawn = 0;
    if (u) for (const ys of u.data.slice(1)) drawn += (ys || []).filter((y) => typeof y === 'number').length;
    return {
      id: card.id,
      empty: card.empty,
      emptyState: Boolean(state),
      overlay: Boolean(overlay && overlay.getBoundingClientRect().height > 0),
      heading: state ? state.getAttribute('heading') : null,
      body: state ? state.getAttribute('body') : null,
      prompt: prompt ? prompt.textContent.replace(/\\s+/g, ' ').trim() : '',
      promptShown: Boolean(box && box.height > 0 && box.width > 0
        && getComputedStyle(prompt).visibility === 'visible'),
      promptBelowPlot: Boolean(box && box.top >= plot.bottom - 0.5 && box.bottom <= cardBox.bottom + 0.5),
      drawn,
    };
  });
})()`;

const traceOf = (records) => {
    const out = {};
    for (const [label, row] of Object.entries(records)) out[label] = row.turns;
    return out;
};

describe('History charts — two different shots each keep their own trace', () => {
    let browser;
    before(async () => { browser = await launch({ geometry: BENCH }); });
    after(async () => { await browser?.close(); });

    const read = (stepBackMs, afterPoured = 50) => browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount(stage('history-flow-page'), MODULES);
        const fed = await page.eval(FEED({ tag: 'history-flow-page', a: true, stepBackMs, afterPoured }));
        assert.equal(fed.a && fed.b, true, 'both shots must derive');
        return {
            fed,
            top: await page.eval(READ_TRACES('history-flow-page', 'plot-top')),
            temp: await page.eval(READ_TRACES('history-flow-page', 'plot-temp')),
        };
    });

    test('a clock that steps back in A adds no direction changes to any trace', async () => {
        const clean = await read(0);
        const stepped = await read(2800);
        assert.ok(stepped.fed.steppedBack > 0, 'the stepped record must exercise the rule');
        for (const plot of ['top', 'temp']) {
            assert.equal(clean[plot].back, -1, `${plot}: the clean pair's x goes back`);
            assert.equal(stepped[plot].back, -1, `${plot}: the stepped pair's x goes back`);
            const before = traceOf(clean[plot].series);
            const after = traceOf(stepped[plot].series);
            for (const [label, turns] of Object.entries(after)) {
                assert.ok(turns <= before[label] + 2,
                    `${plot} ${label}: ${turns} direction changes against ${before[label]} on the clean pair`);
            }
        }
    });
    test('a clock that steps back in A keeps every reading and draws no jump', async () => {
        const clean = await read(0);
        const stepped = await read(1650, 28);
        assert.ok(stepped.fed.steppedBack > 0, 'the stepped record must exercise the rule');
        assert.equal(stepped.fed.placed, clean.fed.placed, 'every sample of A is placed');
        for (const plot of ['top', 'temp']) {
            assert.equal(stepped[plot].back, -1, `${plot}: the stepped pair's x goes back`);
            for (const [label, row] of Object.entries(stepped[plot].series)) {
                const was = clean[plot].series[label];
                assert.ok(row.jump <= was.jump + 1e-9,
                    `${plot} ${label}: largest jump ${row.jump} against ${was.jump} on the clean pair`);
            }
        }
    });
});

describe('History charts — Shot B alone', () => {
    let browser;
    before(async () => { browser = await launch({ geometry: BENCH }); });
    after(async () => { await browser?.close(); });

    for (const tag of ['history-flow-page', 'history-power-page']) {
        test(`${tag} draws Shot B with a prompt to choose Shot A and no empty state over it`, () => (
            browser.withPage({ geometry: BENCH }, async (page) => {
                await page.mount(stage(tag), MODULES);
                const fed = await page.eval(FEED({ tag, a: false }));
                assert.equal(fed.a, false);
                assert.equal(fed.b, true);
                const cards = await page.eval(READ_CARDS(tag));
                assert.ok(cards.length >= 2, `${tag} has its chart cards`);
                for (const card of cards) {
                    assert.equal(card.emptyState, false, `${card.id}: ${card.heading} covers Shot B`);
                    assert.equal(card.overlay, false, `${card.id}: an overlay covers Shot B`);
                    assert.equal(card.empty, false, `${card.id} still says it is empty`);
                }
                const time = cards.filter((card) => card.id !== 'plot-pq');
                for (const card of time) {
                    assert.ok(card.drawn > 0, `${card.id} draws no Shot B samples`);
                    assert.match(card.prompt, /Shot B alone/, `${card.id} prompt: "${card.prompt}"`);
                    assert.match(card.prompt, /Shot A list/, `${card.id} names the picker: "${card.prompt}"`);
                    assert.equal(card.promptShown, true, `${card.id}: the prompt is not on screen`);
                    assert.equal(card.promptBelowPlot, true, `${card.id}: the prompt is not under the plot`);
                }
            })
        ));

        test(`${tag} shows why Shot A failed to load while Shot B is drawn`, () => (
            browser.withPage({ geometry: BENCH }, async (page) => {
                await page.mount(stage(tag), MODULES);
                await page.eval(FEED({ tag, a: false }));
                await page.evalFn(async (name) => {
                    const el = document.querySelector(name);
                    el.failure = { ok: false, status: 500, message: 'Shot not found' };
                    await el.updateComplete;
                    for (let i = 0; i < 4; i += 1) await new Promise((r) => requestAnimationFrame(r));
                }, tag);
                const cards = await page.eval(READ_CARDS(tag));
                for (const card of cards) {
                    assert.equal(card.emptyState, true, `${card.id} has no refusal`);
                    assert.equal(card.overlay, true, `${card.id}: the refusal is not on screen`);
                    assert.equal(card.heading, 'Shot not found', card.id);
                    assert.match(card.body, /500/, card.id);
                    assert.equal(card.prompt, '', `${card.id} asks for Shot A over a refusal`);
                }
            })
        ));

        test(`${tag} with no shot at all names the Shot A list in its empty state`, () => (
            browser.withPage({ geometry: BENCH }, async (page) => {
                await page.mount(stage(tag), MODULES);
                await page.evalFn(async (name) => {
                    const el = document.querySelector(name);
                    el.derivationA = null;
                    el.derivationB = null;
                    await el.updateComplete;
                }, tag);
                const cards = await page.eval(READ_CARDS(tag));
                for (const card of cards) {
                    assert.equal(card.emptyState, true, `${card.id} has no empty state`);
                    assert.match(card.heading, /No shot selected/);
                    assert.match(card.body, /Shot A list/, `${card.id}: "${card.body}"`);
                }
            })
        ));
    }
});
