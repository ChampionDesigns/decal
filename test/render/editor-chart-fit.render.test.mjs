import { test } from 'node:test';
import assert from 'node:assert/strict';

import { launch } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';
import { editorTab } from '../harness/editor.js';
import { CHART, PICK, USABLE_ID, chartShotData, mountChartApp, showChartTab } from '../harness/chart-ux.js';
import { convertedShot } from '../fixtures/chart-shots.js';
import { decodeExact, firstDifference, fitInput, fitNames, fitRecord, readGolden } from '../fixtures/fit-golden.js';

const GOLDEN = readGolden();
const FRAME_MS = 1000 / 60;
const row = (id) => `${CHART} >>> .shot-row[data-id="${id}"]`;

function fitData() {
    const data = chartShotData();
    const other = data.items.find((item) => !data.shots[item.id]).id;
    data.shots[other] = { ...convertedShot(USABLE_ID), id: other };
    data.other = other;
    return data;
}

const watchWorkers = (page) => page.evalFn(() => {
    const Real = window.Worker;
    window.__workers = [];
    window.Worker = class extends Real {
        constructor(...args) {
            super(...args);
            this.ended = false;
            window.__workers.push(this);
        }

        terminate() {
            this.ended = true;
            super.terminate();
        }
    };
});

const workers = (page) => page.evalFn(() => ({
    made: window.__workers.length,
    ended: window.__workers.filter((w) => w.ended).length,
}));

const layer = (page) => page.evalFn(() => {
    const root = __ux.chart().shadowRoot;
    const el = root.getElementById('fit-busy');
    if (!el) return null;
    const txt = (id) => root.getElementById(id)?.textContent.replace(/\s+/g, ' ').trim() ?? null;
    const bar = root.getElementById('fit-bar');
    const status = el.querySelector('[role="status"]');
    const box = el.getBoundingClientRect();
    const wrap = root.getElementById('chart-wrap').getBoundingClientRect();
    return {
        state: el.dataset.state,
        inWrap: el.parentElement.id === 'chart-wrap',
        covers: Math.abs(box.width - wrap.width) < 3 && Math.abs(box.height - wrap.height) < 3,
        status: status ? status.textContent.replace(/\s+/g, ' ').trim() : null,
        title: txt('fit-busy-t'),
        count: txt('fit-busy-c'),
        runs: txt('fit-runs'),
        bar: bar ? {
            role: bar.getAttribute('role'),
            max: bar.getAttribute('aria-valuemax'),
            now: Number(bar.getAttribute('aria-valuenow')),
            text: bar.getAttribute('aria-valuetext'),
        } : null,
        cancel: txt('fit-cancel'),
        again: txt('fit-again'),
        spin: getComputedStyle(el.querySelector('.spin') ?? el).animationName,
    };
});

const openPicker = async (page) => {
    await page.click(PICK);
    assert.equal(await page.evalFn(() => __ux.until('__ux.chart().shadowRoot.querySelectorAll(".shot-row").length > 0')), true);
    await page.evalFn(() => new Promise((r) => setTimeout(r, 300)));
};

const pickRow = async (page, id) => {
    await openPicker(page);
    await page.evalFn(async (rowId) => {
        __ux.chart().shadowRoot.querySelector(`.shot-row[data-id="${rowId}"]`).scrollIntoView({ block: 'center' });
        await __ux.settle();
    }, id);
    await page.click(row(id));
    await page.evalFn(() => __ux.until('!__ux.chart().pickerOpen'));
};

const fitsOf = async (page) => decodeExact(JSON.parse(await page.evalFn(() => JSON.stringify(
    __ux.chart().fitResult.fits,
    (k, v) => (Object.is(v, -0) ? { $exact: '-0' } : v),
))));

const timedClick = async (page, selector, rootExpr, settleExpr) => {
    await page.evalFn((rootSource, settleSource) => {
        const root = (0, eval)(rootSource);
        window.__timing = null;
        let delay = null;
        const first = (event) => {
            window.removeEventListener('click', first, true);
            delay = performance.now() - event.timeStamp;
        };
        const onClick = (event) => {
            root.removeEventListener('click', onClick);
            const at = event.timeStamp;
            (0, eval)(settleSource).then(() => {
                window.__timing = { delay, done: performance.now() - at };
            });
        };
        window.addEventListener('click', first, true);
        root.addEventListener('click', onClick);
    }, rootExpr, settleExpr);
    await page.click(selector);
    assert.equal(await page.evalFn(() => __ux.until('window.__timing !== null')), true);
    return page.evalFn(() => window.__timing);
};

test('the worker path in Chrome gives the golden fit exactly', async (t) => {
    const browser = await launch();
    const page = await browser.newPage({ geometry: TABLET });
    try {
        await page.mount('', ['/src/lib/puck-fit-runner.js']);
        for (const name of fitNames()) {
            const seen = await page.evalFn(async (input) => {
                const { startFit } = await import('/src/lib/puck-fit-runner.js');
                const t0 = performance.now();
                const job = startFit(input);
                const path = job.path;
                const r = await job.done;
                const ms = performance.now() - t0;
                const text = JSON.stringify(
                    { fits: r.fits, best: r.fits.indexOf(r.best), iterations: r.iterations, evals: r.evals },
                    (k, v) => (Object.is(v, -0) ? { $exact: '-0' } : v),
                );
                return { path, ms, text, cores: navigator.hardwareConcurrency };
            }, fitInput(name));
            const back = decodeExact(JSON.parse(seen.text));
            const record = fitRecord({ ...back, best: back.fits[back.best] });
            t.diagnostic(`${name}: worker path ${seen.ms.toFixed(0)} ms, ${seen.cores} cores`);
            assert.equal(seen.path, 'worker', name);
            assert.equal(firstDifference(record, GOLDEN.fits[name]), null, name);
        }
        assert.deepEqual(page.pageErrors, []);
    } finally {
        await browser.close();
    }
});

async function withFitApp(fn, { starts = 2, data = fitData() } = {}) {
    const browser = await launch();
    const page = await browser.newPage({ geometry: TABLET });
    try {
        const mounted = await mountChartApp(page, data, { starts });
        assert.equal(mounted.route, 'editor');
        await showChartTab(page);
        await page.evalFn(() => new Promise((r) => setTimeout(r, 300)));
        await fn(page, data);
        assert.deepEqual(page.pageErrors, []);
    } finally {
        await browser.close();
    }
}

test('the fit layer shows, updates and clears, and the picked row is busy', async (t) => {
    await withFitApp(async (page) => {
        await watchWorkers(page);

        await t.test('a pick shows the layer in the chart with a status, a bar, a count and Cancel', async () => {
            await pickRow(page, USABLE_ID);
            const seen = await layer(page);
            assert.equal(seen.state, 'running');
            assert.equal(seen.inWrap, true);
            assert.equal(seen.covers, true);
            assert.match(seen.status, /^Fitting the model to this shot [0-2] of 2 fits done$/);
            assert.equal(seen.bar.role, 'progressbar');
            assert.equal(seen.bar.max, '1');
            assert.match(seen.bar.text, /^[0-2] of 2 fits done$/);
            assert.equal(seen.cancel, 'Cancel');
            assert.equal(seen.spin, 'cp-spin');
            assert.equal(await page.evalFn(() => __ux.chart().fitPath), 'worker');
            assert.equal((await workers(page)).made, 2);
        });

        await t.test('the layer updates while the fit runs', async () => {
            const first = await layer(page);
            assert.equal(await page.evalFn(() => __ux.until(
                '(__ux.chart().fitProgress?.evals ?? 0) > 50 && __ux.chart().fitProgress.work > 0',
            )), true);
            const later = await layer(page);
            assert.equal(later.state, 'running');
            assert.notEqual(later.runs, first.runs);
            assert.match(later.runs, /^\d+ model runs$/);
            assert.ok(later.bar.now > first.bar.now, `${first.bar.now} to ${later.bar.now}`);
            assert.ok(later.bar.now < 1);
        });

        await t.test('the picked row shows the fit as busy', async () => {
            await openPicker(page);
            const busy = await page.evalFn((id) => {
                const r = __ux.chart().shadowRoot.querySelector(`.shot-row[data-id="${id}"]`);
                const others = [...__ux.chart().shadowRoot.querySelectorAll('.shot-row')].filter((x) => x !== r);
                return {
                    busy: r.getAttribute('aria-busy'),
                    tags: [...r.querySelectorAll('.tag')].map((x) => x.textContent.trim()),
                    others: others.every((x) => x.getAttribute('aria-busy') === 'false'),
                };
            }, USABLE_ID);
            assert.deepEqual(busy, { busy: 'true', tags: ['Loaded', 'Fitting'], others: true });
            await page.click(`${CHART} >>> #picker-close`);
            await page.evalFn(() => __ux.until('!__ux.chart().pickerOpen'));
        });

        await t.test('the layer clears at the end, the workers stop, and each start matches the golden fit', async () => {
            assert.equal(await page.evalFn(() => __ux.waitFit()), true);
            assert.equal(await layer(page), null);
            assert.deepEqual(await workers(page), { made: 2, ended: 2 });
            const fits = await fitsOf(page);
            const golden = GOLDEN.fits[USABLE_ID].fits;
            assert.equal(fits.length, 2);
            fits.forEach((f, i) => {
                const record = fitRecord({ fits: [f], best: f, iterations: 0, evals: 0 }).fits[0];
                assert.equal(firstDifference(record, golden[i]), null, `start ${i}`);
            });
            await openPicker(page);
            assert.equal(await page.evalFn((id) => __ux.chart().shadowRoot
                .querySelector(`.shot-row[data-id="${id}"]`).getAttribute('aria-busy'), USABLE_ID), 'false');
            await page.click(`${CHART} >>> #picker-close`);
            await page.evalFn(() => __ux.until('!__ux.chart().pickerOpen'));
        });
    });
});

test('the shaping preview keeps its runs until the fit, the grind or the block changes', async () => {
    await withFitApp(async (page) => {
        await pickRow(page, USABLE_ID);
        assert.equal(await page.evalFn(() => __ux.waitFit()), true);
        const seen = await page.evalFn(async () => {
            const c = __ux.chart();
            const block = { flow_tau: 2, pressure_tau: 0.5 };
            const a = c.shapingPreview(block);
            const b = c.shapingPreview({ ...block });
            const other = c.shapingPreview({ ...block, flow_tau: 0.5 });
            const back = c.shapingPreview(block);
            c._grind = 2;
            await c.updateComplete;
            const ground = c.shapingPreview(block);
            c._grind = 0;
            await c.updateComplete;
            const again = c.shapingPreview(block);
            const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
            return {
                sameSaved: a.saved === b.saved && a.saved === other.saved,
                sameEdited: a.edited === b.edited,
                otherEdited: !same(other.edited, a.edited),
                backEqual: same(back.edited, a.edited) && back.edited !== a.edited,
                groundNew: ground.saved !== a.saved && !same(ground.saved, a.saved),
                againEqual: same(again.saved, a.saved) && same(again.edited, a.edited),
            };
        });
        assert.deepEqual(seen, {
            sameSaved: true, sameEdited: true, otherEdited: true, backEqual: true, groundNew: true, againEqual: true,
        });
    }, { starts: 1 });
});

test('a Cancel, a second pick and a tab switch during the fit', async (t) => {
    await withFitApp(async (page, data) => {
        await watchWorkers(page);

        let idle = null;

        await t.test('a tab switch with no fit sets the baseline', async () => {
            idle = await timedClick(page, `app-root >>> ${editorTab(0)}`,
                '__ux.screen().shadowRoot', '__ux.screen().updateComplete');
            t.diagnostic(`tab switch with no fit: delay ${idle.delay.toFixed(1)} ms, done ${idle.done.toFixed(1)} ms`);
            assert.equal(await page.evalFn(() => __ux.screen().tab), 'steps');
            await showChartTab(page);
        });

        await t.test('a second pick cancels the fit and the workers of the first', async () => {
            await pickRow(page, USABLE_ID);
            assert.equal((await layer(page)).state, 'running');
            assert.deepEqual(await workers(page), { made: 2, ended: 0 });
            await pickRow(page, data.other);
            assert.equal(await page.evalFn(() => __ux.chart().loadedShot.id), data.other);
            const seen = await page.evalFn(() => window.__workers.map((w) => w.ended));
            assert.deepEqual(seen.slice(0, 2), [true, true]);
            assert.deepEqual(seen.slice(2), [false, false]);
            assert.equal((await layer(page)).state, 'running');
        });

        await t.test('a tab switch during the fit acts within one frame', async () => {
            const timing = await timedClick(page, `app-root >>> ${editorTab(0)}`,
                '__ux.screen().shadowRoot', '__ux.screen().updateComplete');
            t.diagnostic(`tab switch in the fit: delay ${timing.delay.toFixed(1)} ms, done ${timing.done.toFixed(1)} ms`);
            assert.equal(await page.evalFn(() => __ux.screen().tab), 'steps');
            assert.equal(await page.evalFn(() => __ux.chart().fitPath), 'worker');
            assert.ok(timing.delay < FRAME_MS, `delay ${timing.delay}`);
            assert.ok(timing.done < idle.done + FRAME_MS, `done ${timing.done}, ${idle.done} with no fit`);
            assert.equal(await page.evalFn(() => __ux.chart()._fitting), true);
            await showChartTab(page);
        });

        await t.test('Cancel ends the fit within one frame and stops its workers', async () => {
            assert.equal((await layer(page)).state, 'running');
            const timing = await timedClick(page, `${CHART} >>> #fit-cancel`,
                '__ux.chart().shadowRoot', '__ux.chart().updateComplete');
            t.diagnostic(`cancel in the fit: delay ${timing.delay.toFixed(1)} ms, done ${timing.done.toFixed(1)} ms`);
            assert.ok(timing.delay < FRAME_MS, `delay ${timing.delay}`);
            assert.ok(timing.done < FRAME_MS, `done ${timing.done}`);
            const seen = await layer(page);
            assert.equal(seen.state, 'cancelled');
            assert.equal(seen.title, 'The model fit was cancelled.');
            assert.equal(seen.again, 'Fit again');
            assert.equal(await page.evalFn(() => __ux.chart()._fitting), false);
            assert.equal(await page.evalFn(() => __ux.chart().fitResult), null);
            const w = await workers(page);
            assert.equal(w.ended, w.made);
        });

        await t.test('Fit again runs the fit to its end and clears the layer', async () => {
            await page.click(`${CHART} >>> #fit-again`);
            assert.equal((await layer(page)).state, 'running');
            assert.equal(await page.evalFn(() => __ux.waitFit()), true);
            assert.equal(await layer(page), null);
            assert.equal(await page.evalFn(() => __ux.chart().fitResult.fits.length), 2);
        });
    });
});

test('without Worker the panel fits on the main thread with the same result', async (t) => {
    await withFitApp(async (page) => {
        await page.evalFn(() => { window.Worker = undefined; });
        await pickRow(page, USABLE_ID);
        assert.equal(await page.evalFn(() => __ux.chart().fitPath), 'main');
        assert.equal((await layer(page)).state, 'running');
        assert.equal(await page.evalFn(() => __ux.waitFit()), true);
        assert.equal(await layer(page), null);
        const fits = await fitsOf(page);
        const record = fitRecord({ fits, best: fits[0], iterations: 0, evals: 0 }).fits[0];
        assert.equal(firstDifference(record, GOLDEN.fits[USABLE_ID].fits[0]), null);
        t.diagnostic('main-thread path matches start 0 of the golden fit');
    }, { starts: 1 });
});
