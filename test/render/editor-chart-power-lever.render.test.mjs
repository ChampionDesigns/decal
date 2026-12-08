import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { launch } from '../harness/index.js';
import { FLOOR, TABLET } from '../harness/geometry.js';
import {
    CHART, PICK, USE, USABLE_ID, chartShotData, mountChartApp, showChartTab,
} from '../harness/chart-ux.js';
import { convertedShot, RECORDED_SHOT_IDS, withProfile } from '../fixtures/chart-shots.js';

const LEVER_ROW = 3;

const powerShot = () => withProfile(convertedShot(USABLE_ID), (profile) => ({
    ...profile,
    steps: profile.steps.map((step, i) => {
        if (i !== 2) return step;
        const { pressure, ...rest } = step;
        return { ...rest, name: 'power', pump: 'power', power: 2, limiter: { value: 9, range: 0.6 } };
    }),
}));

function data() {
    const out = chartShotData();
    out.shots[USABLE_ID] = powerShot();
    out.leverId = out.items[LEVER_ROW].id;
    out.shots[out.leverId] = { ...convertedShot(RECORDED_SHOT_IDS[1]), id: out.leverId };
    return out;
}

const evidence = process.env.DECAL_REVIEW_OUT;
async function capture(page, name) {
    if (!evidence) return;
    await fs.mkdir(evidence, { recursive: true });
    await fs.writeFile(path.join(evidence, name + '.png'), await page.screenshot());
}

async function load(page, id) {
    await page.click(PICK);
    await page.evalFn(() => __ux.until('__ux.chart().shadowRoot.querySelectorAll(".shot-row").length > 0'));
    await page.evalFn(async (rowId) => {
        __ux.chart().shadowRoot.querySelector(`.shot-row[data-id="${rowId}"]`).scrollIntoView({ block: 'center' });
        await __ux.settle();
    }, id);
    await page.click(`${CHART} >>> .shot-row[data-id="${id}"]`);
    await page.evalFn(() => __ux.until('!__ux.chart().pickerOpen'));
    await page.click(USE);
    await page.evalFn(() => __ux.until('!__ux.chart().shadowRoot.getElementById("use-shot-profile")'));
    assert.equal(await page.evalFn(() => __ux.waitFit()), true);
}

const view = (page) => page.evalFn(() => {
    const c = __ux.chart().shadowRoot;
    const line = [...c.querySelectorAll('#main-chart path[data-run="edited"][data-series="tP"]')][0];
    const ys = (line?.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)?.filter((_, i) => i % 2 === 1) ?? [];
    return {
        noModel: c.getElementById('no-model')?.dataset.reason ?? null,
        targetLevels: new Set(ys).size,
        loaded: __ux.chart().loadedShot?.id ?? null,
    };
});

const steppers = async (page) => {
    await page.click(`${CHART} >>> #steps-entry`);
    await page.evalFn(() => __ux.until('__ux.chart().shadowRoot.getElementById("steps-sheet").open'));
    return page.evalFn(() => [...__ux.chart().shadowRoot.querySelectorAll('.step-block')].map((b) => {
        const s = b.querySelector('.step-target');
        return s ? { label: s.getAttribute('label'), unit: s.getAttribute('unit'), value: s.value } : null;
    }));
};

const closeSheet = async (page) => {
    await page.click(`${CHART} >>> #steps-close`);
    await page.evalFn(() => __ux.until('!__ux.chart().shadowRoot.getElementById("steps-sheet").open'));
};

async function withApp(geometry, fn) {
    const browser = await launch();
    const page = await browser.newPage({ geometry });
    try {
        const served = data();
        await mountChartApp(page, served);
        await showChartTab(page);
        await fn(page, served);
        assert.deepEqual(page.pageErrors, []);
    } finally {
        await browser.close();
    }
}

for (const geometry of [TABLET, FLOOR]) {
    const size = `${geometry.width}x${geometry.height}`;

    test(`a profile with a power step gives a model run at ${size}`, async (t) => {
        await withApp(geometry, async (page) => {
            await load(page, USABLE_ID);

            await t.test('the edited run draws a pressure target that follows the flow', async () => {
                const v = await view(page);
                assert.equal(v.loaded, USABLE_ID);
                assert.equal(v.noModel, null);
                assert.ok(v.targetLevels > 10, `target levels ${v.targetLevels}`);
                await capture(page, `chart-power-${size}`);
            });

            await t.test('the power step has a target in W, and the stepper writes the power key', async () => {
                const rows = await steppers(page);
                assert.deepEqual(rows[2], { label: 'Step 3 target, W', unit: 'W', value: 2 });
                await page.click(`${CHART} >>> .step-block[data-step="2"] .step-target >>> #increment`);
                await page.evalFn(() => __ux.settle());
                const step = await page.evalFn(() => __ux.screen()._draft.steps[2]);
                assert.ok(Math.abs(step.power - 2.1) < 1e-9, `power ${step.power}`);
                assert.equal(step.pressure, undefined);
                await closeSheet(page);
                assert.equal((await view(page)).noModel, null);
            });
        });
    });

    test(`a profile with a lever step gives a model run at ${size}`, async (t) => {
        await withApp(geometry, async (page, served) => {
            await load(page, served.leverId);

            await t.test('the edited run draws a pressure target that falls from P0', async () => {
                const v = await view(page);
                assert.equal(v.loaded, served.leverId);
                assert.equal(v.noModel, null);
                assert.ok(v.targetLevels > 10, `target levels ${v.targetLevels}`);
                await capture(page, `chart-lever-${size}`);
            });

            await t.test('the lever step has its P0 as a target in bar', async () => {
                const rows = await steppers(page);
                assert.deepEqual(rows, [
                    { label: 'Step 1 target, mL/s', unit: 'mL/s', value: 12 },
                    { label: 'Step 2 target, bar', unit: 'bar', value: 9 },
                ]);
                await closeSheet(page);
            });
        });
    });
}
