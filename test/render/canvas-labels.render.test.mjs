/**
 * Text drawn into the plot canvases stays inside the plot and clear of other text.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { mountEditing, selectPanel } from '../harness/editor.js';

const REPO = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));
const SHOT_A = '/tools/rea-fixtures/api__v1__shots__5fc3f631-6b18-471b-9800-00d552dbbecb.json';
const SHOT_B = '/tools/rea-fixtures/api__v1__shots__d5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3.json';

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

async function startMock() {
    const port = await freePort();
    const child = spawn('python3', ['tools/mock_rea.py', '--port', String(port)],
        { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (b) => { stderr += b; });
    child.stdout.resume();
    const deadline = Date.now() + 20000;
    for (;;) {
        if (child.exitCode !== null) throw new Error(`mock exited ${child.exitCode}: ${stderr}`);
        try {
            const res = await fetch(`http://127.0.0.1:${port}/api/v1/info`);
            if (res.ok) { await res.arrayBuffer(); break; }
        } catch { /* not up yet */ }
        if (Date.now() > deadline) throw new Error(`mock never came up: ${stderr}`);
        await new Promise((r) => setTimeout(r, 60));
    }
    return { port, stop: () => child.kill('SIGKILL') };
}

const pageStage = (tag) => `
<div id="stage" style="inline-size: 900px; block-size: 760px; display: grid;
     grid-template-rows: minmax(0,1fr); grid-template-columns: minmax(0,1fr)">
  <${tag}></${tag}>
</div>`;

const FEED = (tag) => `(async () => {
  const { deriveFromRecord } = await import('/src/lib/shot-derivation.js');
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
  const [a, b] = await Promise.all([
    fetch('${SHOT_A}').then((r) => r.json()),
    fetch('${SHOT_B}').then((r) => r.json()),
  ]);
  const page = document.querySelector('${tag}');
  page.derivationA = deriveFromRecord(upgrade(a));
  page.derivationB = deriveFromRecord(upgrade(b));
  await page.updateComplete;
  const cards = [...page.renderRoot.querySelectorAll('ui-chart-card')];
  await Promise.all(cards.map((c) => c.ready));
  await new Promise((r) => requestAnimationFrame(r));
  await new Promise((r) => requestAnimationFrame(r));
  return true;
})()`;

/** A card's plot box, its step labels and its mark labels, all in canvas pixels. */
const readLabels = (page, cardExpr) => page.eval(`(() => {
  const card = ${cardExpr};
  card.drawNow();
  const u = card.plotHandle.raw;
  const state = card.plotHandle.state;
  return {
    plot: { x: u.bbox.left, y: u.bbox.top, width: u.bbox.width, height: u.bbox.height },
    pixelRatio: state.pixelRatio,
    fontPx: state.labelFontPx,
    markers: state.labels.map((l) => ({ text: l.text, x: u.valToPos(l.x, 'x', true) })),
    steps: state.stepLabelLayout ?? null,
    marks: state.marks.map((m) => ({
      x: u.valToPos(m.x, 'x', true), y: u.valToPos(m.y, m.scale || 'y', true),
      r: ((m.size || state.strokeMinor * 3) / 2) * state.pixelRatio, text: m.text ?? null,
    })),
    markLabels: state.markLabelLayout ?? null,
    clearance: (Math.max(state.strokeMinor, ...u.series.slice(1).map((s) => s.width || 0)) * state.pixelRatio) / 2,
    lines: u.series.slice(1).map((s, i) => (s.show === false ? [] : u.data[0].map((x, k) => {
      const y = u.data[i + 1][k];
      return x == null || y == null ? null
        : { x: u.valToPos(x, 'x', true), y: u.valToPos(y, s.scale || 'y', true) };
    }))),
  };
})()`);

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height;
const inside = (box, plot) => box.x >= plot.x - 0.01 && box.y >= plot.y - 0.01
    && box.x + box.width <= plot.x + plot.width + 0.01
    && box.y + box.height <= plot.y + plot.height + 0.01;

function assertClear(boxes, plot, what) {
    const placed = boxes.filter(Boolean);
    for (const box of placed) {
        assert.ok(inside(box, plot), `${what}: "${box.text}" leaves the plot ${JSON.stringify({ box, plot })}`);
    }
    for (let i = 0; i < placed.length; i += 1) {
        for (let j = i + 1; j < placed.length; j += 1) {
            assert.equal(overlap(placed[i], placed[j]), false,
                `${what}: "${placed[i].text}" and "${placed[j].text}" overlap`);
        }
    }
}

function assertStepLabels(got, what) {
    assert.ok(Array.isArray(got.steps), `${what}: the plot records where it put its step labels`);
    assert.equal(got.steps.length, got.markers.length, `${what}: one entry per step label`);
    assertClear(got.steps, got.plot, what);
    const line = got.fontPx * got.pixelRatio * 2;
    got.steps.forEach((box, i) => {
        if (!box) return;
        assert.ok(box.height < line, `${what}: "${box.text}" is one horizontal line (${box.height} < ${line})`);
        const marker = got.markers[i].x;
        assert.ok(Math.abs(box.leader.x1 - marker) < 0.01, `${what}: "${box.text}" has a leader from its own marker`);
        assert.ok(Math.abs(box.leader.x2 - (box.x >= marker ? box.x : box.x + box.width)) < 0.01,
            `${what}: "${box.text}" has a leader that reaches its plate`);
        assert.ok(box.x >= marker || box.x + box.width <= marker,
            `${what}: "${box.text}" sits beside its marker, not across it`);
    });
}

function assertLinesClear(got, what) {
    assert.ok(Array.isArray(got.steps), `${what}: the plot records where it put its step labels`);
    const boxes = got.steps.filter(Boolean);
    let samples = 0;
    for (const line of got.lines) {
        for (let k = 1; k < line.length; k += 1) {
            const a = line[k - 1];
            const b = line[k];
            if (!a || !b) continue;
            const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
            for (let j = 0; j <= n; j += 1) {
                const p = { x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n };
                if (p.x < got.plot.x || p.x > got.plot.x + got.plot.width
                    || p.y < got.plot.y || p.y > got.plot.y + got.plot.height) continue;
                samples += 1;
                for (const box of boxes) {
                    const c = got.clearance;
                    assert.ok(!(p.x > box.x - c && p.x < box.x + box.width + c
                        && p.y > box.y - c && p.y < box.y + box.height + c),
                        `${what}: "${box.text}" covers the curve at ${JSON.stringify(p)}`);
                }
            }
        }
    }
    assert.ok(samples > 0, `${what}: the preview draws a curve`);
}

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`canvas labels @ ${geometry.name}`, () => {
        test('the Profiles preview names each step on one horizontal line, clear of the others', async () => {
            const mock = await startMock();
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>',
                    ['/test/fixtures/selector-loop-fixture.js']);
                await page.evalFn((port) => window.__sel.mount({ port }), mock.port);
                const titles = ['Default', 'Extractamundo Dos! (2)', 'Classic Italian espresso'];
                for (const title of titles) {
                    assert.ok(await page.evalFn((t) => window.__sel.selectByTitle(t), title), `${title} is listed`);
                    await page.settle(8);
                    const got = await readLabels(page,
                        "document.querySelector('selector-screen').shadowRoot.getElementById('preview')");
                    assert.ok(got.markers.length > 0, `${title}: the preview has named steps`);
                    assertStepLabels(got, title);
                    if (title === 'Default') {
                        assert.equal(got.steps.filter(Boolean).length, got.markers.length,
                            'Default: every step keeps a name');
                    }
                }
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
                mock.stop();
            }
        });

        test('the Profiles preview names never cover a curve', async () => {
            const mock = await startMock();
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>',
                    ['/test/fixtures/selector-loop-fixture.js']);
                await page.evalFn((port) => window.__sel.mount({ port }), mock.port);
                for (const title of ['Default', 'Extractamundo Dos! (2)', 'Classic Italian espresso']) {
                    assert.ok(await page.evalFn((t) => window.__sel.selectByTitle(t), title), `${title} is listed`);
                    await page.settle(8);
                    const got = await readLabels(page,
                        "document.querySelector('selector-screen').shadowRoot.getElementById('preview')");
                    assertLinesClear(got, title);
                    assert.equal(got.steps.filter(Boolean).length, got.markers.length,
                        `${title}: every step keeps a name`);
                }
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
                mock.stop();
            }
        });

        test('the editor preview names its steps clear of the curves', async () => {
            const page = await browser.newPage({ geometry });
            try {
                await mountEditing(page);
                await selectPanel(page, 'review');
                await page.settle(6);
                const got = await readLabels(page,
                    "window.__h.q('editor-preview').renderRoot.querySelector('ui-chart-card')");
                assert.ok(got.markers.length > 0, 'the preview has named steps');
                assertStepLabels(got, 'editor preview');
                assertLinesClear(got, 'editor preview');
                assert.equal(got.steps.filter(Boolean).length, got.markers.length,
                    'editor preview: every step keeps a name');
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
            }
        });

        test('History step numerals sit inside the top and left of the plot', async () => {
            for (const [tag, id] of [['history-flow-page', 'plot-top'], ['history-flow-page', 'plot-temp'],
                ['history-power-page', 'plot-derived']]) {
                const page = await browser.newPage({ geometry });
                try {
                    await page.mount(pageStage(tag), ['/src/screens/history-screen.js', `/src/screens/${tag}.js`]);
                    await page.settle(4);
                    await page.eval(FEED(tag));
                    await page.settle(4);
                    const got = await readLabels(page,
                        `document.querySelector('${tag}').renderRoot.getElementById('${id}')`);
                    assert.ok(got.markers.length > 0, `${id}: the plot has step numerals`);
                    assertStepLabels(got, id);
                    assertLinesClear(got, id);
                    if (id !== 'plot-temp') {
                        assert.equal(got.steps.filter(Boolean).length, got.markers.length,
                            `${id}: every step keeps its numeral`);
                    }
                    for (const box of got.steps.filter(Boolean)) {
                        assert.ok(box.y > got.plot.y, `${id}: "${box.text}" has a top inset`);
                        assert.ok(box.x > got.plot.x, `${id}: "${box.text}" has a left inset`);
                    }
                    assert.deepEqual(page.pageErrors, []);
                } finally {
                    await page.close();
                }
            }
        });

        test('History trajectory times do not collide on the steep part of the curve', async () => {
            const page = await browser.newPage({ geometry });
            try {
                await page.mount(pageStage('history-power-page'),
                    ['/src/screens/history-screen.js', '/src/screens/history-power-page.js']);
                await page.settle(4);
                await page.eval(FEED('history-power-page'));
                await page.settle(4);
                const got = await readLabels(page,
                    "document.querySelector('history-power-page').renderRoot.getElementById('plot-pq')");
                const labelled = got.marks.filter((m) => m.text);
                assert.ok(labelled.length >= 2, 'the trajectory has timed marks');
                assert.ok(Array.isArray(got.markLabels), 'the plot records where it put its times');
                assertClear(got.markLabels, got.plot, 'plot-pq');
                for (const box of got.markLabels.filter(Boolean)) {
                    for (const m of got.marks) {
                        const dot = { x: m.x - m.r, y: m.y - m.r, width: 2 * m.r, height: 2 * m.r };
                        assert.equal(overlap(box, dot), false, `"${box.text}" covers a mark`);
                    }
                }
                const xs = labelled.map((m) => m.x);
                assert.ok(Math.max(...xs) - Math.min(...xs) < 20,
                    'the fixture pair is the near-vertical case this test is for');
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
            }
        });
    });
}
