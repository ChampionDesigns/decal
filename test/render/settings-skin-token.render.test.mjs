/**
 * Skin changes against an app that requires authorization for them: the plugin
 * management token goes on each change, and a refusal shows a fixed note for its reason.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, FLOOR } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const TOKEN = 'rea_2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a0c';
const OTHER = 'rea_6e8a0c2e4b6d8f0a2c4e6b8d0f1a3c5e';
const ORIGIN = 'Extension management is not allowed from this browser origin';
const SKIN_CHANGES = [
    /^PUT \/webui\/skins\/default$/,
    /^POST \/webui\/skins\/update$/,
    /^DELETE \/webui\/skins\/[^/]+$/,
    /^POST \/webui\/server\/(start|stop)$/,
];
const NOTE = {
    'no-token': 'Decaid Lab requires authorization for skin changes, so you cannot change skins here. '
        + 'Change them in Decaid Lab.',
    'bad-token': 'Decaid Lab did not accept the plugin management token, so you cannot change skins here. '
        + 'The token is not valid, or it was revoked. Make a new token in Decaid Lab, in Settings › Security › API tokens.',
    scope: 'The plugin management token does not have permission to change skins, so you cannot change skins here. '
        + 'In Decaid Lab, make a token for extensions:manage in Settings › Security › API tokens.',
    origin: 'Decaid Lab does not accept skin changes from this page address, so you cannot change skins here. '
        + 'Open this skin from Decaid Lab to change them here.',
};
const HINT = 'A plugin management token can be added in Settings › Plugins.';
const SERVER_TEXT = ['Missing or malformed bearer token', 'Invalid token', 'Token is not scoped', ORIGIN];

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readLeaf = (prefix) => {
    const root = window.__settings.bespokeEl().shadowRoot;
    const note = root.getElementById(`${prefix}-refused`);
    const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right } : null;
    };
    return {
        note: note?.textContent.replace(/\s+/g, ' ').trim() ?? null,
        reason: note?.dataset.reason ?? null,
        hint: root.getElementById(`${prefix}-refused-token`)?.textContent.trim() ?? null,
        elsewhere: !!root.getElementById(`${prefix}-manage-elsewhere`),
        presses: root.querySelectorAll('.skin-press').length,
        removes: root.querySelectorAll('.skin-remove').length,
        removable: [...root.querySelectorAll('.update-row')]
            .filter((row) => row.querySelector('.skin-remove')).map((row) => row.dataset.skin),
        update: root.getElementById('skins-update')?.hasAttribute('disabled') ?? null,
        switchFailed: !!root.getElementById('skin-failed'),
        updateFailed: !!root.getElementById('updates-failed'),
        removeFailed: !!root.getElementById('skin-remove-failed'),
        switched: !!root.getElementById('skin-switched'),
        pending: root.getElementById('skin-pending')?.textContent.replace(/\s+/g, ' ').trim() ?? null,
        noteBox: box(note),
        page: box(root.host),
        text: root.textContent,
    };
};

for (const geometry of [TABLET, FLOOR]) {
    describe(`skin changes with the plugin management token @ ${geometry.name}`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(async (token) => {
                window.__consoleSeen = [];
                for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
                    const own = console[name].bind(console);
                    console[name] = (...parts) => {
                        window.__consoleSeen.push(parts.map((part) => {
                            try { return typeof part === 'string' ? part : JSON.stringify(part); } catch { return String(part); }
                        }).join(' '));
                        own(...parts);
                    };
                }
                window.__settings.protectPlugins({ token });
                await window.__settings.mount({ skinAccess: true });
                return true;
            }, TOKEN);
            await page.settle();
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

        const read = async (prefix) => { await page.settle(); return page.evalFn(readLeaf, prefix); };

        const skinChanges = async () => (await page.evalFn(() => window.__settings.wire()))
            .filter((key) => SKIN_CHANGES.some((route) => route.test(key)));

        const act = async (script, ...args) => {
            await page.evalFn(async (body, ...rest) => {
                const stores = window.__settings.stores();
                const run = new Function('stores', 'root', 'args', `return (async () => { ${body} })();`);
                await run(stores, window.__settings.bespokeEl().shadowRoot, rest);
                await new Promise((r) => { setTimeout(r, 150); });
                await window.__settings.bespokeEl().updateComplete;
                return true;
            }, script, ...args);
            await page.settle();
        };

        const assertNote = (leaf, reason) => {
            assert.equal(leaf.reason, reason);
            assert.equal(leaf.note, NOTE[reason]);
            assert.equal(leaf.elsewhere, false);
            for (const said of SERVER_TEXT) assert.ok(!leaf.note.includes(said), `server text in the note: ${said}`);
            assert.ok(leaf.noteBox.right <= leaf.page.right + 0.5, 'the note stays on the page');
        };

        test('with no token, both skin pages say why and offer no change', async () => {
            await show('display', 'display-skin');
            const display = await read('skins');
            assertNote(display, 'no-token');
            assert.equal(display.hint, HINT);
            assert.equal(display.presses, 0, 'no card is a button');

            await show('updates', 'updates-skin-app');
            const updates = await read('updates');
            assertNote(updates, 'no-token');
            assert.equal(updates.hint, HINT);
            assert.equal(updates.update, true, 'Update all skins is off');
            assert.equal(updates.removes, 0);
            assert.deepEqual(await skinChanges(), []);
        });

        test('with the token saved, a switch sends it on each skin change', async () => {
            await act('await stores.plugins.saveToken(args[0]);', TOKEN);
            await show('display', 'display-skin');
            const ready = await read('skins');
            assert.equal(ready.note, null);
            assert.equal(ready.elsewhere, false);
            assert.ok(ready.presses > 0, 'the cards can be pressed');
            await act('root.querySelector(".skin-press").click();');
            const after_ = await read('skins');
            assert.equal(after_.switched, false, 'nothing says the skin changed');
            assert.match(after_.pending ?? '', /is now the default skin\. Decaid Lab opens it when it starts its skin server again/);
            const sent = (await page.evalFn(() => window.__settings.bearers()))
                .filter((entry) => SKIN_CHANGES.some((route) => route.test(entry.key)));
            assert.deepEqual(sent.map((entry) => entry.key), ['PUT /webui/skins/default']);
            const server = await page.evalFn(() => window.__settings.server());
            assert.equal(server.skinServing, 'decal', 'the app still serves this skin');
            assert.equal(server.pageTrusted, true, 'and still trusts this page');
            for (const entry of sent) assert.equal(entry.auth, `Bearer ${TOKEN}`, entry.key);
            const reads = (await page.evalFn(() => window.__settings.bearers()))
                .filter((entry) => entry.key.startsWith('GET /webui/'));
            assert.deepEqual(reads, [], 'no skin read carries the token');
        });

        test('after the switch, the skin that this page is has no Remove, though it is no longer the default', async () => {
            await show('updates', 'updates-skin-app');
            const server = await page.evalFn(() => window.__settings.server());
            assert.equal(server.skinServing, 'decal');
            const leaf = await read('updates');
            assert.equal(leaf.update, false, 'the page can change skins');
            assert.deepEqual(leaf.removable, []);
        });

        test('a revoked token: a refused remove shows the token note, not a failure', async () => {
            await act('window.__settings.installSkin({ id: "spare", name: "Spare", version: "1.0.0", isBundled: false });'
                + ' await stores.skins.refresh();');
            await show('updates', 'updates-skin-app');
            assert.deepEqual((await read('updates')).removable, ['spare']);
            await act('window.__settings.protectPlugins({ token: args[0] });', OTHER);
            await act('root.querySelector(".skin-remove").shadowRoot.querySelector("button").click();');
            const leaf = await read('updates');
            assertNote(leaf, 'bad-token');
            assert.equal(leaf.hint, null);
            assert.equal(leaf.removeFailed, false, 'the generic failure line is not shown for a refusal');
            assert.equal(leaf.removes, 0, 'the page is read only now');
        });

        test('a token without the scope: a refused update shows the scope note', async () => {
            await act('window.__settings.protectPlugins({ token: args[0] }); await stores.plugins.saveToken(args[0]);', TOKEN);
            await show('updates', 'updates-skin-app');
            assert.equal((await read('updates')).update, false, 'Update all skins is on again');
            await act('window.__settings.protectPlugins({ token: args[1], unscoped: args[0] });', TOKEN, OTHER);
            await act('root.getElementById("skins-update").shadowRoot.querySelector("button").click();');
            const leaf = await read('updates');
            assertNote(leaf, 'scope');
            assert.equal(leaf.updateFailed, false);
            await show('display', 'display-skin');
            assertNote(await read('skins'), 'scope');
        });

        test('a page address the app refuses shows the origin note', async () => {
            await act('window.__settings.protectPlugins(null); window.__settings.pluginProbe(403, { error: args[0] });'
                + ' await stores.plugins.saveToken(args[1]);', ORIGIN, TOKEN);
            await show('display', 'display-skin');
            const leaf = await read('skins');
            assertNote(leaf, 'origin');
            assert.equal(leaf.hint, null);
            assert.equal(leaf.presses, 0);
        });

        test('the token is in no text on the page and in no console line', async () => {
            const seen = await page.evalFn(() => ({
                console: window.__consoleSeen.join('\n'),
                text: window.__settings.bespokeEl().shadowRoot.textContent,
                skins: JSON.stringify(window.__settings.stores().skins.get()),
                plugins: JSON.stringify(window.__settings.stores().plugins.get()),
            }));
            for (const secret of [TOKEN, OTHER]) {
                for (const [where, text] of Object.entries(seen)) {
                    assert.ok(!text.includes(secret), `the token is in ${where}`);
                }
            }
        });
    });
}
