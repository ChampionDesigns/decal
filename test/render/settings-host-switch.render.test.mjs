/**
 * Display › Skin inside the app: a tap asks the app to switch skins itself, and
 * the app's close call gets its own row. Outside the app the page is as before.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, FLOOR } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const TOKEN = 'rea_2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a0c';
const SKIN_CHANGES = [
    /^PUT \/webui\/skins\/default$/,
    /^POST \/webui\/skins\/update$/,
    /^DELETE \/webui\/skins\/[^/]+$/,
    /^POST \/webui\/server\/(start|stop)$/,
];
const OTHER = 'rea_6e8a0c2e4b6d8f0a2c4e6b8d0f1a3c5e';
const HINT = 'A plugin management token can be added in Settings › Plugins.';
const BAD_TOKEN = 'Decaid Lab did not accept the plugin management token, so you cannot change skins here. '
    + 'The token is not valid, or it was revoked. Make a new token in Decaid Lab, in Settings › Security › API tokens.';
const HOST_LINE = 'Tap a skin to open it. Decaid Lab switches to it at once.';
const NO_TOKEN = 'Decaid Lab requires authorization for skin changes, so you cannot change skins here. '
    + 'Change them in Decaid Lab.';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readSkinLeaf = () => {
    const root = window.__settings.bespokeEl().shadowRoot;
    const leaf = window.__settings.leafEl()?.shadowRoot ?? null;
    const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim() ?? null;
    const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right } : null;
    };
    const close = leaf?.querySelector('[data-row="display-skin-close-app"]') ?? null;
    return {
        hostLine: text(root.getElementById('skins-host')),
        hostBox: box(root.getElementById('skins-host')),
        page: box(root.host),
        refused: text(root.getElementById('skins-refused')),
        hint: text(root.getElementById('skins-refused-token')),
        pending: text(root.getElementById('skin-pending')),
        stalled: text(root.getElementById('skin-host-stalled')),
        stalledBox: box(root.getElementById('skin-host-stalled')),
        presses: root.querySelectorAll('.skin-press').length,
        switching: [...root.querySelectorAll('.skin-card')].filter((card) => /Switching/.test(card.textContent)).length,
        close: Boolean(close),
        closeName: close?.querySelector('ui-button')?.textContent.trim() ?? null,
        leave: Boolean(leaf?.querySelector('[data-row="display-skin-leave"]')),
    };
};

for (const geometry of [TABLET, FLOOR]) {
    describe(`Display › Skin with the app's switch and close calls @ ${geometry.name}`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(async (token) => {
                window.__settings.protectPlugins({ token });
                await window.__settings.mount({ skinAccess: true });
                return true;
            }, TOKEN);
            await page.settle();
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const host = async (answer) => {
            await page.evalFn((said) => {
                window.__asked = [];
                window.__closed = 0;
                if (said === null) {
                    delete window.__DECENT_HOST__;
                    delete window.decentApp;
                    return true;
                }
                window.__DECENT_HOST__ = true;
                window.decentApp = {
                    exitToDashboard() {},
                    switchSkin(id) { window.__asked.push(id); return said; },
                    exitApp() { window.__closed += 1; return true; },
                };
                return true;
            }, answer);
        };

        const show = async () => {
            await page.evalFn(async () => {
                await window.__settings.selectCategory('display');
                await window.__settings.selectLeaf('display-skin');
                window.__settings.leafEl()?.requestUpdate?.();
                window.__settings.bespokeEl()?.requestUpdate?.();
                await window.__settings.leafEl()?.updateComplete;
                await window.__settings.bespokeEl()?.updateComplete;
                return true;
            });
            await page.settle();
            return page.evalFn(readSkinLeaf);
        };

        const press = async (script) => {
            await page.evalFn(async (body) => {
                new Function('root', 'leaf', body)(
                    window.__settings.bespokeEl().shadowRoot,
                    window.__settings.leafEl().shadowRoot,
                );
                await new Promise((r) => { setTimeout(r, 150); });
                await window.__settings.bespokeEl().updateComplete;
                return true;
            }, script);
            await page.settle();
            return page.evalFn(readSkinLeaf);
        };

        const skinChanges = async () => (await page.evalFn(() => window.__settings.wire()))
            .filter((key) => SKIN_CHANGES.some((route) => route.test(key)));

        test('outside the app: no token means no tiles to press and no close row', async () => {
            await host(null);
            const leaf = await show();
            assert.equal(leaf.refused, NO_TOKEN);
            assert.equal(leaf.hostLine, null);
            assert.equal(leaf.presses, 0);
            assert.equal(leaf.close, false, 'no close row without the hook');
            assert.equal(leaf.leave, true);
        });

        test('inside the app the tiles can be pressed without a token, and the line says the switch is at once', async () => {
            await host(true);
            const leaf = await show();
            assert.equal(leaf.hostLine, HOST_LINE);
            assert.ok(leaf.hostBox.right <= leaf.page.right + 0.5, 'the line stays on the page');
            assert.equal(leaf.refused, null, 'the no-token note is not about switching here');
            assert.equal(leaf.presses, 2, 'every skin but the active one');
            assert.equal(leaf.close, true);
            assert.equal(leaf.closeName, 'Close');
        });

        test('a host that takes it: one call with the id, no PUT, no restart note', async () => {
            await host(true);
            await show();
            const before_ = (await skinChanges()).length;
            const leaf = await press('root.querySelector(".skin-press").click();');
            const asked = await page.evalFn(() => window.__asked);
            assert.equal(asked.length, 1);
            assert.ok(['beanie', 'NSX-skin'].includes(asked[0]), asked[0]);
            assert.equal((await skinChanges()).length, before_);
            assert.equal(leaf.pending, null, 'no note that the skin opens after a restart');
            assert.equal(leaf.switching, 1, 'the pressed tile says it is switching');
        });

        test('a host that took it but kept this page: the tiles come back with a note', async () => {
            assert.equal(await page.evalFn(() => window.__settings.endHostWait()), 1);
            await page.settle();
            const leaf = await page.evalFn(readSkinLeaf);
            assert.equal(leaf.switching, 0);
            assert.match(leaf.stalled ?? '', /^Decaid Lab did not open (Beanie|NSX)\. It still serves the skin you are looking at\.$/);
            assert.ok(leaf.stalledBox.right <= leaf.page.right + 0.5, 'the note stays on the page');
            assert.equal(leaf.pending, null);
            assert.equal(leaf.presses, 2);
        });

        test('the close row asks the app once and navigates nowhere', async () => {
            await host(true);
            await show();
            const before_ = await page.evalFn(() => window.location.href);
            await press('leaf.querySelector(\'[data-row="display-skin-close-app"] ui-button\').click();');
            assert.equal(await page.evalFn(() => window.__closed), 1);
            assert.equal(await page.evalFn(() => window.location.href), before_);
            await host(null);
            assert.equal((await show()).close, false, 'the row goes when the hook goes');
        });

        test('a host that refuses: no PUT without a token, and the token note and hint come back', async () => {
            await host(false);
            await show();
            const before_ = (await skinChanges()).length;
            const leaf = await press('root.querySelector(".skin-press").click();');
            assert.equal((await page.evalFn(() => window.__asked)).length, 1);
            assert.equal((await skinChanges()).length, before_, 'no token, so no PUT either');
            assert.equal(leaf.pending, null);
            assert.equal(leaf.switching, 0);
            assert.equal(leaf.hostLine, null, 'the page no longer says the switch is at once');
            assert.equal(leaf.refused, NO_TOKEN);
            assert.equal(leaf.hint, HINT);
            assert.equal(leaf.presses, 0, 'the tiles are inert again, as without the app');
        });

        test('after a refusal, a token and a refused PUT show the refusal note', async () => {
            await page.evalFn(async (token) => {
                await window.__settings.stores().plugins.saveToken(token);
                return true;
            }, TOKEN);
            const ready = await show();
            assert.ok(ready.presses > 0, 'with the token the tiles can be pressed');
            assert.equal(ready.hostLine, null);
            await page.evalFn((other) => { window.__asked = []; window.__settings.protectPlugins({ token: other }); return true; }, OTHER);
            const leaf = await press('root.querySelector(".skin-press").click();');
            assert.equal((await page.evalFn(() => window.__asked)).length, 0, 'the host is not asked again');
            assert.equal(leaf.refused, BAD_TOKEN);
            assert.equal(leaf.pending, null);
        });
    });
}

describe('the settings bundle hands the window to the skins store and the close row', () => {
    let page;
    before(async () => {
        page = await browser.newPage({ geometry: TABLET });
        await page.mount(STAGE, []);
    });
    after(async () => { await page?.close(); });

    test('both read the boot window at each use', async () => {
        const seen = await page.evalFn(async () => {
            const { settingsBespokeFor, settingsModelFor } = await import('/src/screens/settings-model.js');
            const { createStorageRouter } = await import('/src/lib/storage-router.js');
            const { createMemoryBackend } = await import('/src/lib/storage-backends.js');
            const { LAYERS } = await import('/src/lib/storage-routes.js');
            const storage = createStorageRouter({
                backends: { [LAYERS.local]: createMemoryBackend(), [LAYERS.session]: createMemoryBackend() },
            });
            const transport = {
                socketUrl: () => 'ws://test',
                url: (path) => `http://test${path}`,
                request: async () => ({ ok: false, status: 503 }),
            };
            const win = { __DECENT_HOST__: true, decentApp: { switchSkin: () => true, exitApp: () => true } };
            const boot = { storage, transport, host: win };
            const closeShown = () => settingsModelFor(boot).rows('display-skin')
                .some((view) => view.id === 'display-skin-close-app');
            const out = { inside: settingsBespokeFor(boot).skins.hostSwitch, closeInside: closeShown() };
            delete win.__DECENT_HOST__;
            out.outside = settingsBespokeFor(boot).skins.hostSwitch;
            out.closeOutside = closeShown();
            return out;
        });
        assert.deepEqual(seen, { inside: true, closeInside: true, outside: false, closeOutside: false });
    });
});
