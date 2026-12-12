/**
 * A plugin switch that the app refuses goes back to the state that the app holds.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const VISUALIZER = 'visualizer.reaplugin';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of [BENCH, FLOOR]) {
    describe(`a refused plugin switch @ ${geometry.name}`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(async () => {
                await window.__settings.mount({ canManage: true });
                await window.__settings.selectCategory('extensions');
                await window.__settings.selectLeaf('extensions-plugins');
                return true;
            });
            await page.settle();
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const press = (id, route, answer) => page.evalFn(async (plugin, key, said) => {
            window.__settings.failRoute(key, true, said);
            const el = window.__settings.bespokeEl();
            const control = el.shadowRoot.querySelector(`.plugin[data-plugin="${plugin}"] ui-switch`);
            const before_ = control.checked;
            control.click();
            const flipped = control.checked;
            await new Promise((r) => { setTimeout(r, 150); });
            await el.updateComplete;
            window.__settings.failRoute(key, false);
            return {
                before_,
                flipped,
                after: control.checked,
                pending: control.pending === true,
                stored: window.__settings.stores().plugins.plugin(plugin)?.autoLoad ?? null,
            };
        }, id, route, answer);

        test('a refused disable puts the switch back on', async () => {
            const states = await press(VISUALIZER, `POST /plugins/${VISUALIZER}/disable`, null);
            assert.equal(states.before_, true);
            assert.equal(states.flipped, false, 'the press moved the switch');
            assert.equal(states.after, true, 'the refusal put it back');
            assert.equal(states.stored, true, 'and that is the state the app holds');
            assert.equal(states.pending, false, 'the switch is not left busy');
        });

        test('a disable refused for authorization puts the switch back on', async () => {
            const states = await press(VISUALIZER, `POST /plugins/${VISUALIZER}/disable`,
                { status: 401, body: { error: 'Missing or malformed bearer token' } });
            assert.equal(states.flipped, false);
            assert.equal(states.after, true);
            assert.equal(states.pending, false);
        });
    });
}

describe('a refused plugin change line shows no server text', () => {
    for (const [name, answer] of [
        ['a server error', { status: 500, body: { error: 'plugin host crashed at /data/plugins/visualizer' } }],
        ['an authorization refusal', { status: 401, body: { error: 'Invalid token' } }],
    ]) {
        test(name, async () => {
            const page = await browser.newPage({ geometry: BENCH });
            try {
                await page.mount(STAGE, MODULES);
                const line = await page.evalFn(async (plugin, said) => {
                    await window.__settings.mount({ canManage: true });
                    await window.__settings.selectCategory('extensions');
                    await window.__settings.selectLeaf('extensions-plugins');
                    const key = `POST /plugins/${plugin}/disable`;
                    window.__settings.failRoute(key, true, said);
                    const el = window.__settings.bespokeEl();
                    el.shadowRoot.querySelector(`.plugin[data-plugin="${plugin}"] ui-switch`).click();
                    await new Promise((r) => { setTimeout(r, 150); });
                    await el.updateComplete;
                    window.__settings.failRoute(key, false);
                    return el.shadowRoot.getElementById('plugins-refusal')?.textContent.replace(/\s+/g, ' ').trim() ?? null;
                }, VISUALIZER, answer);
                assert.deepEqual(page.pageErrors, []);
                assert.ok(line, 'the refused change line is shown');
                assert.ok(!line.includes(answer.body.error), `the line holds the server text: ${line}`);
                assert.equal(line, `That change was not saved. Decaid Lab answered ${answer.status}.`);
            } finally {
                await page.close();
            }
        });
    }
});
