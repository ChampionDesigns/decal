import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

const SUPERSEDED = Object.freeze({
    status: 409,
    body: {
        error: 'Machine write was superseded',
        message: 'MachineStateRequestSupersededException: an idle request superseded the queued request; it was not sent to the machine',
    },
});
const BUSY = Object.freeze({ status: 409, body: { error: 'Machine is busy' } });

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of [BENCH, FLOOR]) {
    describe(`a superseded maintenance request @ ${geometry.name}`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__settings.mount({ canManage: true }).then(() => true));
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const show = async (categoryId, leafId) => {
            await page.evalFn(async (c, l) => {
                await window.__settings.selectCategory(c);
                await window.__settings.selectLeaf(l);
                return true;
            }, categoryId, leafId);
            await page.settle();
        };

        const revisit = async (leafId) => {
            await show('maintenance', leafId === 'maintenance-transport-mode'
                ? 'maintenance-machine-descaling' : 'maintenance-transport-mode');
            await show('maintenance', leafId);
        };

        const machineIs = async (state) => {
            await page.evalFn((s) => window.__settings.machineState(s).then(() => true), state);
            await page.settle();
        };

        const steamIs = async (celsius) => {
            await page.evalFn((c) => window.__settings.steamTemperature(c).then(() => true), celsius);
            await page.settle();
        };

        const answer = (route, reply) => page.evalFn((r, a) => {
            window.__settings.failRoute(r, a !== null, a);
            return true;
        }, route, reply);

        const reportOf = (procedure) => page.evalFn((id) => {
            const root = window.__settings.bespokeEl().shadowRoot;
            const text = (el) => (el ? el.textContent.trim() : null);
            const start = root.getElementById(`${id}-start`);
            return {
                action: text(start),
                startDisabled: start ? start.disabled === true : null,
                status: text(root.getElementById(`${id}-status`)),
                refusal: text(root.getElementById(`${id}-refusal`)),
            };
        }, procedure);

        const startProcedure = async (procedure) => {
            await page.evalFn(async (id) => {
                const root = window.__settings.bespokeEl().shadowRoot;
                root.getElementById(`${id}-start`).click();
                await new Promise((r) => setTimeout(r, 0));
                root.getElementById(`${id}-confirm`)
                    .dispatchEvent(new CustomEvent('confirm', { bubbles: true, composed: true }));
                await new Promise((r) => setTimeout(r, 40));
                return true;
            }, procedure);
            await page.settle();
        };

        const wireSince = async (count, key) => {
            const wire = await page.evalFn(() => window.__settings.wire());
            return wire.slice(count).filter((entry) => entry === key).length;
        };
        const wireCount = async () => (await page.evalFn(() => window.__settings.wire())).length;

        const steamWrites = async () => (await page.evalFn(() => window.__settings.server().workflowPatches))
            .filter((patch) => 'steamTargetTemperature' in patch)
            .map((patch) => patch.steamTargetTemperature);

        const until = async (what, check, ms = 3000) => {
            const end = Date.now() + ms;
            let last = null;
            while (Date.now() < end) {
                last = await check();
                if (last.ok) return last;
                await new Promise((r) => setTimeout(r, 25));
            }
            assert.fail(`${what}: ${JSON.stringify(last)}`);
        };

        test('Transport Mode shows no refusal for a superseded request', async () => {
            await machineIs('idle');
            await answer('PUT /machine/state/airPurge', SUPERSEDED);
            try {
                await revisit('maintenance-transport-mode');
                const from = await wireCount();
                await startProcedure('air-purge');
                await until('the request went out', async () => ({
                    ok: (await wireSince(from, 'PUT /machine/state/airPurge')) === 1,
                }));
                await new Promise((r) => setTimeout(r, 200));
                await page.settle();
                const report = await reportOf('air-purge');
                assert.equal(report.refusal, null);
                assert.equal(report.status, null);
                assert.equal(report.startDisabled, false);
            } finally {
                await answer('PUT /machine/state/airPurge', null);
            }
        });

        test('Transport Mode still shows the refusal for any other 409', async () => {
            await machineIs('idle');
            await answer('PUT /machine/state/airPurge', BUSY);
            try {
                await revisit('maintenance-transport-mode');
                await startProcedure('air-purge');
                const shown = await until('the refusal shows', async () => {
                    const report = await reportOf('air-purge');
                    return { ok: /machine refused/i.test(report.refusal ?? ''), report };
                });
                assert.match(shown.report.refusal, /machine refused/i);
            } finally {
                await answer('PUT /machine/state/airPurge', null);
            }
        });

        test('Descaling shows no refusal for a superseded request and turns the heater back on', async () => {
            await page.evalFn((e) => window.__settings.capabilities(e).then(() => true), []);
            await page.settle();
            await machineIs('idle');
            await steamIs(30);
            await answer('PUT /machine/state/descaling', SUPERSEDED);
            try {
                await revisit('maintenance-machine-descaling');
                const steamFrom = (await steamWrites()).length;
                const from = await wireCount();
                await startProcedure('descale');
                await until('off, the request, then on again', async () => {
                    const steam = (await steamWrites()).slice(steamFrom);
                    const sent = await wireSince(from, 'PUT /machine/state/descaling');
                    return { ok: sent === 1 && JSON.stringify(steam) === JSON.stringify([0, 160]), steam, sent };
                });
                await page.settle();
                const report = await reportOf('descale');
                assert.equal(report.refusal, null);
                assert.equal(report.status, null);
                assert.equal(report.action, 'Start');
                assert.equal(report.startDisabled, false);
            } finally {
                await answer('PUT /machine/state/descaling', null);
                await steamIs(null);
            }
        });
    });
}
