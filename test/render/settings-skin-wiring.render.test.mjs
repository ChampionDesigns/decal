import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-skin-wiring-fixture.js'];
const STAGE = '<div id="stage"></div>';
const TOKEN = 'rea_3c5e7a9b1d2f4a6c8e0b2d4f6a8c0e1b';
const SKIN_CHANGES = [
    /^PUT \/api\/v1\/webui\/skins\/default$/,
    /^POST \/api\/v1\/webui\/server\/(start|stop)$/,
];

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe('a skin switch through the settings model of the app boot', () => {
    let page;

    before(async () => {
        page = await browser.newPage({ geometry: BENCH });
        await page.mount(STAGE, MODULES);
        assert.deepEqual(page.pageErrors, [], 'the boot must assemble without throwing');
    });

    after(async () => { await page?.close(); });

    const skinChanges = async () => (await page.evalFn(() => window.__sw.calls()))
        .filter((call) => SKIN_CHANGES.some((route) => route.test(call.key)));

    test('with a good token, the switch goes out with the bearer', async () => {
        const started = await page.evalFn((token) => window.__sw.start({ token }), TOKEN);
        assert.equal(started.model, true);
        assert.equal(started.sharesPlugins, true, 'the settings model uses the plugin store of the boot');
        assert.equal(started.canManage, true, 'the skin store follows the plugin probe');

        const switched = await page.evalFn(() => window.__sw.switchTo('other'));
        assert.equal(switched.done, true);
        assert.equal(switched.chosen, 'other');
        assert.equal(switched.pending, 'other');
        assert.equal(switched.serving, 'decal', 'the app still serves this skin');
        assert.equal(switched.trusted, true, 'and still trusts this page');

        const sent = await skinChanges();
        assert.deepEqual(sent.map((call) => call.key), [
            'PUT /api/v1/webui/skins/default',
        ]);
        for (const call of sent) assert.equal(call.auth, `Bearer ${TOKEN}`, call.key);
        const reads = (await page.evalFn(() => window.__sw.calls())).filter((call) => call.key.startsWith('GET '));
        assert.ok(reads.some((call) => call.key === 'GET /api/v1/webui/skins'));
        for (const call of reads) assert.equal(call.auth, null, call.key);
    });

    test('with no token, no skin change is sent', async () => {
        const started = await page.evalFn((token) => window.__sw.start({ token, saved: null }), TOKEN);
        assert.equal(started.sharesPlugins, true);
        assert.equal(started.canManage, false);

        const switched = await page.evalFn(() => window.__sw.switchTo('other'));
        assert.equal(switched.done, false);
        assert.equal(switched.chosen, 'decal');
        assert.deepEqual(await skinChanges(), []);
    });
});
