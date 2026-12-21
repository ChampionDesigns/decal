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
    canvasRatio: u.ctx.canvas.width / u.width,
    fontPx: state.labelFontPx,
    markers: state.labels.map((l) => ({ text: l.text, short: l.short ?? null, x: u.valToPos(l.x, 'x', true) })),
    steps: state.stepLabelLayout ?? null,
    marks: state.marks.map((m) => ({
      x: u.valToPos(m.x, 'x', true), y: u.valToPos(m.y, m.scale || 'y', true),
      r: ((m.size || state.strokeMinor * 3) / 2) * state.pixelRatio, text: m.text ?? null,
    })),
    markLabels: state.markLabelLayout ?? null,
    bands: (state.bands ?? []).map((band) => ({
      clearance: ((band.width || state.strokeMinor) * state.pixelRatio) / 2,
      line: (band.points ?? []).map((p) => (Number.isFinite(p.x) && Number.isFinite(p.y)
        ? { x: u.valToPos(p.x, 'x', true), y: u.valToPos(p.y, 'y', true) } : null)),
    })),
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
    const line = got.fontPx * got.canvasRatio * 2;
    got.steps.forEach((box, i) => {
        if (!box) return;
        assert.ok(box.height < line, `${what}: "${box.text}" is one horizontal line (${box.height} < ${line})`);
        const marker = got.markers[i].x;
        assert.ok(Math.abs(box.leader.x1 - marker) < 0.01, `${what}: "${box.text}" has a leader from its own marker`);
        assert.ok(Math.abs(box.leader.x2 - (box.x >= marker ? box.x : box.x + box.width)) < 0.01,
            `${what}: "${box.text}" has a leader that reaches its plate`);
        assert.ok(box.x >= marker || box.x + box.width <= marker,
            `${what}: "${box.text}" sits beside its marker, not across it`);
        assert.ok(/^[1-9][0-9]*$/.test(got.markers[i].short ?? ''),
            `${what}: "${got.markers[i].text}" carries its step number (${got.markers[i].short})`);
        assert.ok(box.text === got.markers[i].text || box.text === got.markers[i].short,
            `${what}: "${box.text}" is the whole name "${got.markers[i].text}" or its step number`);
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

const fitTo = (page, scale) => page.evalFn(async (k) => {
    document.documentElement.style.setProperty('--ui-app-scale', String(k));
    window.dispatchEvent(new CustomEvent('ui-app-fit'));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}, scale);

const drawnText = (page, cardExpr) => page.eval(`(async () => {
  const uPlot = (await import('/vendor/uPlot.esm.js')).default;
  const card = ${cardExpr};
  const ctx = card.plotHandle.raw.ctx;
  const calls = [];
  const fill = ctx.fillText;
  ctx.fillText = function (text, x, y, ...rest) {
    calls.push({ text: String(text), x, y, font: this.font });
    return fill.call(this, text, x, y, ...rest);
  };
  try { card.drawNow(); } finally { ctx.fillText = fill; }
  const state = card.plotHandle.state;
  const u = card.plotHandle.raw;
  const px = (font) => parseFloat(/([\\d.]+)px/.exec(font)[1]);
  const steps = (state.stepLabelLayout ?? []).filter(Boolean).map((spot) => {
    const call = calls.find((c) => c.text === spot.text
      && Math.abs(c.x - spot.textX) < 0.01 && Math.abs(c.y - spot.textY) < 0.01);
    return { text: spot.text, px: call ? px(call.font) : null };
  });
  return {
    vendor: uPlot.pxRatio,
    stateRatio: state.pixelRatio,
    canvasRatio: u.ctx.canvas.width / u.width,
    tickPx: px(u.axes[1].font[0] ?? u.axes[1].font),
    stepToken: parseFloat(getComputedStyle(card).getPropertyValue('--ui-chart-step-label')),
    tickToken: parseFloat(getComputedStyle(card).getPropertyValue('--ui-chart-tick')),
    steps,
  };
})()`);

function assertStepNamesAtTokenSize(got, what) {
    assert.ok(Math.abs(got.canvasRatio - got.stateRatio) < 0.01,
        `${what}: the canvas backing is at the plot's own ratio ${got.stateRatio} (${got.canvasRatio})`);
    assert.ok(got.steps.length > 0, `${what}: the plot draws step names`);
    for (const step of got.steps) {
        assert.notEqual(step.px, null, `${what}: "${step.text}" was drawn where its layout says`);
        assert.ok(Math.abs(step.px - got.stepToken * got.canvasRatio) < 0.6,
            `${what}: "${step.text}" is drawn at ${step.px}px, the token is `
            + `${got.stepToken}px at ${got.canvasRatio} canvas px per CSS px`);
        assert.ok(Math.abs(step.px / got.tickPx - got.stepToken / got.tickToken) < 0.03,
            `${what}: "${step.text}" keeps the token ratio to the axis ticks `
            + `(${step.px} against ${got.tickPx})`);
    }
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

        test('a Profiles preview name with no room shows its step number, never a cut name', async () => {
            const mock = await startMock();
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('<div id="stage" style="inline-size: 560px; block-size: 100dvh"></div>',
                    ['/test/fixtures/selector-loop-fixture.js']);
                await page.evalFn((port) => window.__sel.mount({ port }), mock.port);
                await page.setStyle('#stage', { 'inline-size': '560px' });
                await page.settle(4);
                const title = 'A-Flow / default-light';
                assert.ok(await page.evalFn((t) => window.__sel.selectByTitle(t), title), `${title} is listed`);
                await page.settle(8);
                const got = await readLabels(page,
                    "document.querySelector('selector-screen').shadowRoot.getElementById('preview')");
                assertStepLabels(got, title);
                const numbers = got.steps.filter((box, i) => box && box.text !== got.markers[i].text);
                assert.ok(numbers.length > 0, `${title}: a name with no room falls back to its step number `
                    + JSON.stringify(got.steps.map((box) => box?.text ?? null)));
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

        test('Live after a shot names its steps, or numbers a step with no room', async () => {
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('<div id="stage" style="inline-size: 100%; block-size: 100dvh">'
                    + '<live-screen></live-screen></div>', ['/src/screens/live-screen.js']);
                await page.settle(6);
                await page.evalFn(async (url) => {
                    const { r2MachineLimits } = await import('/src/data/adapters-r.js');
                    const { deriveFromRecord } = await import('/src/lib/shot-derivation.js');
                    const record = await fetch(url).then((r) => r.json());
                    const screen = window.__h.q('live-screen');
                    screen.limits = r2MachineLimits(['cupWarmer']).value;
                    Object.assign(screen, {
                        storedDerivation: deriveFromRecord(record), storedShot: record,
                        shotId: record.id, historyCount: 3,
                    });
                    await screen.updateComplete;
                    const card = screen.shadowRoot.getElementById('live-chart');
                    await card.ready;
                    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                    return true;
                }, SHOT_B);
                const got = await readLabels(page,
                    "window.__h.q('live-screen').shadowRoot.getElementById('live-chart')");
                assert.deepEqual(got.markers.map((m) => m.text), ['preinfusion', 'dynamic bloom', '6 bar'],
                    'Live hands the stored shot\'s step names to the chart');
                assertStepLabels(got, 'Live');
                assert.ok(got.steps.some((box) => box?.text === 'dynamic bloom'),
                    'Live: the step with room keeps its whole name');
                assert.equal(got.steps[0]?.text, 'preinfusion',
                    `Live: the first step has room for its name in the fitted app, got ${JSON.stringify(got.steps.map((b) => b?.text ?? null))}`);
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

        test('in the fitted app, History step names are drawn at their token size', async () => {
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('', ['/test/fixtures/history-route-fixture.js']);
                await page.evalFn(() => window.__history.mount());
                await page.evalFn(() => window.__history.open());
                for (const tab of ['flow', 'power']) {
                    await page.evalFn((p) => window.__history.stagePages({ page: p }), tab);
                    await page.settle(4);
                    const id = tab === 'flow' ? 'plot-top' : 'plot-derived';
                    const got = await drawnText(page, "document.querySelector('app-root').shadowRoot"
                        + ".querySelector('history-screen')"
                        + `.querySelector('history-${tab}-page').renderRoot.getElementById('${id}')`);
                    assert.ok(Math.abs(got.stateRatio - got.vendor) > 0.01,
                        'the shell fit is in force, so the card ratio is not the platform ratio');
                    assertStepNamesAtTokenSize(got, `History ${id}`);
                    await page.evalFn(async () => {
                        const screen = document.querySelector('app-root').shadowRoot.querySelector('history-screen');
                        for (const el of [...screen.querySelectorAll('[slot="page"]')]) el.remove();
                        await screen.updateComplete;
                    });
                }
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
            }
        });

        test('in the fitted app, History time ticks over 13 seconds keep the token gap', async () => {
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('', ['/test/fixtures/history-route-fixture.js']);
                await page.evalFn(() => window.__history.mount());
                await page.evalFn(() => window.__history.open());
                await page.evalFn(() => window.__history.stagePages({ page: 'flow' }));
                await page.settle(4);
                const got = await page.evalFn(async () => {
                    const card = document.querySelector('app-root').shadowRoot
                        .querySelector('history-screen')
                        .querySelector('history-flow-page').renderRoot.getElementById('plot-top');
                    const u = card.plotHandle.raw;
                    u.setScale('x', { min: 0, max: 13 });
                    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                    const splits = u.axes[0]._splits ?? [];
                    const xs = splits.map((v) => u.valToPos(v, 'x'));
                    const gaps = xs.slice(1).map((x, i) => x - xs[i]);
                    return {
                        gaps,
                        token: parseFloat(getComputedStyle(card).getPropertyValue('--ui-chart-tick-gap')),
                    };
                });
                assert.ok(got.gaps.length > 0, 'the time axis has at least two ticks');
                for (const gap of got.gaps) {
                    assert.ok(gap >= got.token - 0.5,
                        `time ticks are ${gap.toFixed(1)}px apart, the token gap is ${got.token}px`);
                }
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
            }
        });

        test('in the fitted app, the Profiles preview names are drawn at their token size', async () => {
            const mock = await startMock();
            const page = await browser.newPage({ geometry });
            try {
                await page.mount('<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>',
                    ['/test/fixtures/selector-loop-fixture.js']);
                await page.evalFn((port) => window.__sel.mount({ port }), mock.port);
                assert.ok(await page.evalFn((t) => window.__sel.selectByTitle(t), 'Default'), 'Default is listed');
                await fitTo(page, await page.fitScale());
                await page.settle(8);
                const got = await drawnText(page,
                    "document.querySelector('selector-screen').shadowRoot.getElementById('preview')");
                assertStepNamesAtTokenSize(got, 'Profiles preview');
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
                mock.stop();
            }
        });

        test('in the fitted app, the editor preview names are drawn at their token size', async () => {
            const page = await browser.newPage({ geometry });
            try {
                await mountEditing(page);
                await selectPanel(page, 'review');
                await fitTo(page, await page.fitScale());
                await page.settle(6);
                const got = await drawnText(page,
                    "window.__h.q('editor-preview').renderRoot.querySelector('ui-chart-card')");
                assertStepNamesAtTokenSize(got, 'editor preview');
                assert.deepEqual(page.pageErrors, []);
            } finally {
                await page.close();
            }
        });

        test('History trajectory times stay clear of each other and of the curve on its steep part', async () => {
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
                const times = got.markLabels.filter(Boolean);
                assert.equal(times.length, labelled.length, 'every timed mark keeps its time');
                for (const band of got.bands) {
                    assertLinesClear({ ...got, steps: times, lines: [band.line], clearance: band.clearance },
                        'plot-pq trajectory');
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
