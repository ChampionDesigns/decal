import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, BENCH, FLOOR } from '../harness/index.js';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const build = (page, own) => page.eval(`(async () => {
    const uPlot = (await import('/vendor/uPlot.esm.js')).default;
    const host = document.createElement('div');
    host.style.cssText = 'width:400px;height:200px';
    document.body.append(host);
    const opts = {
        width: 400,
        height: 200,
        legend: { show: false },
        scales: { x: { time: false } },
        axes: [{ font: '10px sans-serif' }, { font: '10px sans-serif' }],
        series: [{}, { stroke: 'red', width: 2 }],
        ...(${own} > 0 ? { pxRatio: ${own} } : {}),
    };
    const plot = new uPlot(opts, [[0, 1, 2], [0, 1, 0]], host);
    await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
    const ctx = plot.ctx;
    const stroke = ctx.stroke;
    const widths = [];
    ctx.stroke = function (...args) { widths.push(this.lineWidth); return stroke.apply(this, args); };
    try { plot.redraw(false, true); plot.batch(() => {}); } finally { ctx.stroke = stroke; }
    const got = {
        platform: window.devicePixelRatio,
        vendor: uPlot.pxRatio,
        plot: plot.pxRatio,
        canvas: [plot.ctx.canvas.width, plot.ctx.canvas.height],
        font: plot.axes[1].font[1],
        widths: [...new Set(widths)],
    };
    plot.destroy();
    host.remove();
    return got;
})()`);

for (const geometry of [BENCH, FLOOR]) {
    describe(`uPlot per-plot pixel ratio @ ${geometry.name}`, () => {
        test('a plot without the option keeps the platform ratio', () => browser.withPage({ geometry }, async (page) => {
            await page.mount('', []);
            const got = await build(page, 0);
            const dpr = geometry.deviceScaleFactor ?? 1;
            assert.equal(got.platform, dpr);
            assert.equal(got.vendor, dpr);
            assert.equal(got.plot, dpr);
            assert.deepEqual(got.canvas, [Math.round(400 * dpr), Math.round(200 * dpr)]);
            assert.equal(got.font, Math.round(10 * dpr));
        }));

        test('a plot with its own ratio sizes, writes and strokes at that ratio only', () => browser.withPage({ geometry }, async (page) => {
            await page.mount('', []);
            const own = 0.55;
            const got = await build(page, own);
            const dpr = geometry.deviceScaleFactor ?? 1;
            assert.equal(got.vendor, dpr, 'the module ratio stays the platform ratio');
            assert.equal(got.plot, own);
            assert.deepEqual(got.canvas, [Math.round(400 * own), Math.round(200 * own)]);
            assert.equal(got.font, 10 * own, 'the axis font keeps a tenth of a canvas px');
            assert.ok(got.widths.some((w) => Math.abs(w - 2 * own) < 1e-6), `the series stroke is ${got.widths.join(', ')}`);
        }));

        test('two plots on one page keep their own ratios', () => browser.withPage({ geometry }, async (page) => {
            await page.mount('', []);
            const got = await page.eval(`(async () => {
                const uPlot = (await import('/vendor/uPlot.esm.js')).default;
                const make = (extra) => {
                    const host = document.createElement('div');
                    document.body.append(host);
                    return new uPlot({
                        width: 400, height: 200, legend: { show: false }, scales: { x: { time: false } },
                        series: [{}, { stroke: 'red' }], ...extra,
                    }, [[0, 1], [0, 1]], host);
                };
                const a = make({ pxRatio: 0.6675 });
                const b = make({});
                a.setSize({ width: 300, height: 100 });
                b.setSize({ width: 300, height: 100 });
                await new Promise((d) => requestAnimationFrame(() => requestAnimationFrame(d)));
                const out = { a: [a.ctx.canvas.width, a.ctx.canvas.height], b: [b.ctx.canvas.width, b.ctx.canvas.height] };
                a.destroy();
                b.destroy();
                return out;
            })()`);
            const dpr = geometry.deviceScaleFactor ?? 1;
            assert.deepEqual(got.a, [Math.round(300 * 0.6675), Math.round(100 * 0.6675)]);
            assert.deepEqual(got.b, [Math.round(300 * dpr), Math.round(100 * dpr)]);
        }));
    });
}
