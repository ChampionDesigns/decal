import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"><live-screen></live-screen></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

async function mountSteam(page, scale) {
    await page.mount(STAGE, ['/src/screens/live-screen.js']);
    await page.evalFn(async (k) => {
        document.documentElement.style.setProperty('--ui-app-scale', String(k));
        window.dispatchEvent(new CustomEvent('ui-app-fit'));
        const { createLiveStores, FEED } = await import('/src/stores/live-stores.js');
        const live = createLiveStores({ sockets: { channel() { throw new Error('no socket in this test'); } } });
        live.feed(FEED.CONNECTION).accept({
            devices: [{ id: 'bench', name: 'Bench', type: 'machine', state: 'connected', available: true }],
            scanning: false,
            connectionStatus: { phase: 'ready', foundMachines: [], foundScales: [], pendingAmbiguity: null },
        });
        const screen = document.querySelector('live-screen');
        screen.boot = { live };
        screen.shot = live.shot;
        await screen.updateComplete;
        await screen.renderRoot.getElementById('live-chart').ready;
        window.__steam = { live, FEED, screen, stampMs: Date.now() };
    }, scale);
    await page.settle(4);
}

const feed = (page, state, substate, count) => page.evalFn(async (st, sub, n) => {
    const s = window.__steam;
    const machine = s.live.feed(s.FEED.MACHINE);
    for (let i = 0; i < n; i += 1) {
        await new Promise((r) => setTimeout(r, 1000 / 15));
        s.stampMs += 1000 / 15;
        const pouring = sub === 'pouring';
        machine.accept({
            timestamp: new Date(s.stampMs).toISOString(),
            state: { state: st, substate: sub },
            pressure: pouring ? 1.6 : 0,
            flow: pouring ? 1.8 : 0,
            targetFlow: 1.8,
            groupTemperature: 92,
            mixTemperature: 93,
            targetGroupTemperature: 93,
            targetMixTemperature: 93,
            steamTemperature: 140 + i / 100,
        });
    }
}, state, substate, count);

const drawnEndLabels = (page) => page.evalFn(async () => {
    const { screen } = window.__steam;
    await screen.updateComplete;
    const card = screen.renderRoot.getElementById('live-chart');
    const u = card.plotHandle.raw;
    const ctx = u.ctx;
    const names = (card.plotHandle.state.endLabels ?? []).map((l) => l.text);
    const calls = [];
    const fill = ctx.fillText;
    ctx.fillText = function (text, x, y, ...rest) {
        const t = String(text);
        if (names.includes(t)) {
            const m = this.measureText(t);
            calls.push({ text: t, x, right: x + Math.max(m.width, m.actualBoundingBoxRight), font: this.font });
        }
        return fill.call(this, text, x, y, ...rest);
    };
    try { card.drawNow(); } finally { ctx.fillText = fill; }
    return {
        mode: screen.chartMode,
        names,
        calls,
        canvasWidth: ctx.canvas.width,
        canvasRatio: ctx.canvas.width / u.width,
        token: parseFloat(getComputedStyle(card).getPropertyValue('--ui-chart-legend')),
    };
});

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`Live steam chart end labels (${geometry.name})`, () => {
        for (const scale of [1, 0.6675]) {
            test(`at app fit ${scale}, each end label is drawn at its token size and ends inside the canvas`,
                () => browser.withPage({ geometry }, async (page) => {
                    await mountSteam(page, scale);
                    await feed(page, 'steam', 'pouring', 30);
                    await feed(page, 'idle', 'idle', 3);
                    await page.settle(6);
                    const got = await drawnEndLabels(page);
                    assert.equal(got.mode, 'steam', 'the chart shows the steam session');
                    assert.ok(got.names.includes('Pressure'), `the end labels include Pressure: ${got.names}`);
                    assert.ok(got.calls.length >= got.names.length, 'every end label was drawn');
                    for (const call of got.calls) {
                        const px = parseFloat(/([\d.]+)px/.exec(call.font)[1]);
                        assert.ok(Math.abs(px - got.token * got.canvasRatio) < 0.6,
                            `"${call.text}" is drawn at ${px}px, the token is ${got.token}px `
                            + `at ${got.canvasRatio} canvas px per CSS px`);
                        assert.ok(call.right <= got.canvasWidth + 0.01,
                            `"${call.text}" ends at ${call.right.toFixed(1)}px, past the canvas edge `
                            + `at ${got.canvasWidth}px`);
                    }
                    assert.deepEqual(page.pageErrors, []);
                }));
        }
    });
}
