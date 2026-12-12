/**
 * The plugin management token row on the Plugins page, against an app that requires
 * authorization for plugin changes.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, FLOOR } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const TOKEN = 'rea_7c1e9a2b4d6f8a0c2e4b6d8f0a1c3e5d';
const UNSCOPED = 'rea_3b5d7f9a1c3e5b7d9f1a3c5e7b9d1f3a';
const WRONG = 'rea_revoked_0000000000000000000000';
const MANAGEMENT = /^POST \/plugins\/[^/]+\/(enable|disable|settings)$/;
const BAD_NOTE = 'Decaid Lab did not accept the plugin management token, so this skin only shows the values. '
    + 'The token is not valid, or it was revoked. Make a new token in Decaid Lab, in Settings › Security › API tokens.';
const SCOPE_NOTE = 'The plugin management token does not have permission to change plugins, so this skin only '
    + 'shows the values. In Decaid Lab, make a token for extensions:manage in Settings › Security › API tokens.';
const HINT = 'A plugin management token can be added in Settings › Plugins.';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const readRow = () => {
    const root = window.__settings.bespokeEl().shadowRoot;
    const group = root.getElementById('plugin-token');
    const field = root.getElementById('plugin-token-field');
    const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right } : null;
    };
    return {
        present: !!group,
        heading: group?.querySelector('.ui-heading')?.textContent.trim() ?? null,
        help: group?.querySelector('.plugin-help')?.textContent.trim() ?? null,
        state: root.getElementById('plugin-token-state')?.textContent.trim() ?? null,
        token: root.getElementById('plugin-token-state')?.dataset.token ?? null,
        fieldType: field?.type ?? null,
        fieldValue: field?.value ?? null,
        save: root.getElementById('plugin-token-save')?.hasAttribute('disabled') ?? null,
        remove: !!root.getElementById('plugin-token-remove'),
        refusal: root.getElementById('plugin-token-refusal')?.textContent.trim() ?? null,
        note: root.getElementById('plugins-manage-elsewhere')?.textContent.trim() ?? null,
        reason: root.getElementById('plugins-manage-elsewhere')?.dataset.reason ?? null,
        hint: root.getElementById('plugins-manage-elsewhere-token')?.textContent.trim() ?? null,
        switchOff: root.querySelector('.plugin ui-switch')?.disabled ?? null,
        group: box(group),
        page: box(root.host),
        overflows: !!group && group.scrollWidth > group.clientWidth + 1,
        text: group?.textContent ?? '',
    };
};

for (const geometry of [TABLET, FLOOR]) {
    describe(`the plugin management token row @ ${geometry.name}`, () => {
        let page;
        let unsigned = 0;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(async (token, unscoped) => {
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
                window.__settings.protectPlugins({ token, unscoped });
                await window.__settings.mount();
                await window.__settings.selectCategory('extensions');
                await window.__settings.selectLeaf('extensions-plugins');
                return true;
            }, TOKEN, UNSCOPED);
            await page.settle();
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const read = async () => { await page.settle(); return page.evalFn(readRow); };

        const type = async (text) => {
            await page.evalFn((value) => {
                const field = window.__settings.bespokeEl().shadowRoot.getElementById('plugin-token-field');
                const input = field.shadowRoot.querySelector('input');
                input.value = value;
                input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
                return true;
            }, text);
            await page.settle();
        };

        const press = async (id) => {
            await page.evalFn(async (button) => {
                const el = window.__settings.bespokeEl();
                el.shadowRoot.getElementById(button).shadowRoot.querySelector('button').click();
                await new Promise((r) => { setTimeout(r, 200); });
                await el.updateComplete;
                return true;
            }, id);
            await page.settle();
        };

        test('with no token the row is empty and the note says where to add one', async () => {
            const row = await read();
            assert.equal(row.present, true);
            assert.equal(row.heading, 'Plugin management token');
            assert.match(row.help, /Settings › Security › API tokens/);
            assert.match(row.help, /change plugins/);
            assert.equal(row.state, 'No token is saved.');
            assert.equal(row.token, 'none');
            assert.equal(row.fieldType, 'password', 'the field hides what is typed');
            assert.equal(row.save, true, 'nothing to save yet');
            assert.equal(row.remove, false);
            assert.equal(row.reason, 'no-token');
            assert.equal(row.hint, HINT);
            assert.equal(row.switchOff, true);
            assert.equal(row.overflows, false);
            assert.ok(row.group.right <= row.page.right + 0.5, 'the row stays on the page');
            const wire = await page.evalFn(() => window.__settings.wire());
            unsigned = wire.filter((key) => MANAGEMENT.test(key)).length;
            assert.equal(unsigned, 1, 'one probe went out before a token was saved');
        });

        test('a wrong token is refused and the note says so', async () => {
            await type(WRONG);
            assert.equal((await read()).save, false, 'a typed token can be saved');
            await press('plugin-token-save');
            const row = await read();
            assert.equal(row.token, 'saved');
            assert.equal(row.reason, 'bad-token');
            assert.equal(row.note, BAD_NOTE);
            assert.equal(row.hint, null);
            assert.equal(row.fieldValue, '', 'the field is cleared after save');
            assert.ok(!row.text.includes(WRONG));
        });

        test('a token without the scope gets the permission note', async () => {
            await type(UNSCOPED);
            await press('plugin-token-save');
            const row = await read();
            assert.equal(row.reason, 'scope');
            assert.equal(row.note, SCOPE_NOTE);
        });

        test('the right token is saved, shown by its end only, and allows changes', async () => {
            await type(TOKEN);
            await press('plugin-token-save');
            const row = await read();
            assert.equal(row.state, `A token is saved. It ends in ${TOKEN.slice(-4)}.`);
            assert.equal(row.token, 'saved');
            assert.equal(row.remove, true);
            assert.equal(row.note, null, 'no refusal note when changes are allowed');
            assert.equal(row.switchOff, false);
            assert.ok(!row.text.includes(TOKEN.slice(0, -4)), 'the token is never shown whole');
        });

        test('with the token, a switch reaches the app and only plugin changes carry it', async () => {
            const done = await page.evalFn(async () => {
                const el = window.__settings.bespokeEl();
                const control = el.shadowRoot.querySelector('.plugin[data-plugin="visualizer.reaplugin"] ui-switch');
                control.click();
                await new Promise((r) => { setTimeout(r, 200); });
                await el.updateComplete;
                return { checked: control.checked, stored: window.__settings.stores().plugins.plugin('visualizer.reaplugin').autoLoad };
            });
            assert.equal(done.checked, done.stored);
            assert.equal(done.stored, false, 'the disable reached the app');
            const bearers = await page.evalFn(() => window.__settings.bearers());
            const plugin = bearers.filter((entry) => entry.auth !== 'Bearer fixture-bearer');
            assert.ok(plugin.length > 0);
            for (const entry of plugin) assert.match(entry.key, MANAGEMENT, entry.key);
            const wire = await page.evalFn(() => window.__settings.wire());
            const management = wire.filter((key) => MANAGEMENT.test(key));
            const isProbe = (key) => key.includes('decal-manage-probe');
            const writes = management.filter((key) => !isProbe(key));
            assert.ok(writes.length > 0);
            assert.equal(plugin.filter((entry) => !isProbe(entry.key)).length, writes.length,
                'every plugin change carried the token');
            const signedProbes = plugin.filter((entry) => isProbe(entry.key)).length;
            assert.ok(signedProbes > 0, 'a probe carried the token after the app refused one without it');
        });

        test('a support message never carries the plugin token', async () => {
            const sent = await page.evalFn(async () => {
                const support = window.__settings.stores().support;
                if (!support) return null;
                await support.send({ subject: 'Grinder', body: 'The shot ran fast.' });
                return { bearers: window.__settings.bearers(), sent: window.__settings.supportSent() };
            });
            assert.ok(sent, 'the support store is in the fixture');
            const text = JSON.stringify(sent.sent);
            for (const secret of [TOKEN, UNSCOPED, WRONG]) assert.ok(!text.includes(secret));
            const support = sent.bearers.filter((entry) => entry.key.includes('/account/proxy/support/'));
            assert.ok(support.length > 0);
            for (const entry of support) {
                assert.equal(entry.auth, 'Bearer fixture-bearer', 'support uses its own token');
                assert.ok(!String(entry.query).includes(TOKEN));
            }
        });

        test('remove clears the token and asks the app again', async () => {
            const probesBefore = (await page.evalFn(() => window.__settings.wire()))
                .filter((key) => key.includes('decal-manage-probe')).length;
            await press('plugin-token-remove');
            const row = await read();
            const probesAfter = (await page.evalFn(() => window.__settings.wire()))
                .filter((key) => key.includes('decal-manage-probe')).length;
            assert.equal(row.state, 'No token is saved.');
            assert.equal(row.remove, false);
            assert.equal(row.reason, 'no-token');
            assert.equal(row.hint, HINT);
            assert.equal(probesAfter, probesBefore + 1);
        });

        test('no console line held a token', async () => {
            const seen = await page.evalFn(() => window.__consoleSeen.join('\n'));
            for (const secret of [TOKEN, UNSCOPED, WRONG]) assert.ok(!seen.includes(secret));
        });
    });
}
