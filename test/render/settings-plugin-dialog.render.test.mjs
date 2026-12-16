/**
 * The plugin settings dialog: its body, its footer, one row for each kind of setting, the
 * limits of a number, and the switch that the app refuses.
 */
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch } from '../harness/index.js';
import { PHONE, TABLET } from '../harness/geometry.js';
import {
    FIELD_KINDS_PLUGIN, FIELD_KINDS_VALUES, NO_SETTINGS_PLUGIN,
} from '../fixtures/plugin-field-kinds.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const KINDS = FIELD_KINDS_PLUGIN.id;
const QUIET = NO_SETTINGS_PLUGIN.id;
const NOTE = 'Decaid Lab requires authorization for plugin changes, so this skin only shows the values. '
    + 'Change them on the Plugins page of Decaid Lab.';

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const openPage = async (geometry, canManage) => {
    const page = await browser.newPage({ geometry });
    await page.mount(STAGE, MODULES);
    await page.evalFn(async (manage, kinds, values, quiet) => {
        await window.__settings.mount({ canManage: manage });
        window.__settings.addPlugin(kinds, values);
        window.__settings.addPlugin(quiet, {});
        await window.__settings.stores().plugins.refresh();
        await window.__settings.selectCategory('extensions');
        await window.__settings.selectLeaf('extensions-plugins');
        return true;
    }, canManage, FIELD_KINDS_PLUGIN, FIELD_KINDS_VALUES, NO_SETTINGS_PLUGIN);
    await page.settle();
    assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
    return page;
};

const openDialog = async (page, id) => {
    const opened = await page.evalFn(async (plugin) => {
        const el = window.__settings.bespokeEl();
        const gear = el.shadowRoot.querySelector(`.plugin[data-plugin="${plugin}"] .plugin-settings`);
        if (gear) gear.click();
        else el._pluginSettingsFor = plugin;
        await el.updateComplete;
        await new Promise((r) => { setTimeout(r, 120); });
        await el.updateComplete;
        return !!el.shadowRoot.getElementById('plugin-settings-dialog');
    }, id);
    assert.equal(opened, true, `the dialog for ${id} must open`);
    await page.settle();
};

const closeDialog = async (page) => {
    await page.evalFn(async () => {
        const el = window.__settings.bespokeEl();
        el.shadowRoot.getElementById('plugin-settings-dialog')
            ?.dispatchEvent(new CustomEvent('open-change', { detail: { open: false } }));
        await el.updateComplete;
        window.__settings.stores().plugins.discardDrafts();
        return true;
    });
    await page.settle();
};

const readDialog = (root) => {
    const dialog = root.getElementById('plugin-settings-dialog');
    const box = (el) => {
        const r = el?.getBoundingClientRect();
        return r ? { left: r.left, right: r.right, top: r.top, bottom: r.bottom } : null;
    };
    const body = [...dialog.children].find((c) => c.slot === 'body');
    const rows = [...dialog.querySelectorAll('.plugin-row')].map((row) => {
        const label = row.querySelector('.sw-label');
        const value = row.querySelector('[data-read-only]');
        const field = row.querySelector('ui-text-field');
        return {
            key: row.dataset.field ?? 'enable',
            control: row.dataset.control ?? null,
            heading: label?.querySelector('.ui-heading')?.textContent.trim() ?? null,
            help: label?.querySelector('.plugin-help')?.textContent.trim() ?? null,
            limits: label?.querySelector('.plugin-limits')?.textContent.trim() ?? null,
            unit: field?.querySelector('[slot="trail"]')?.textContent.trim() ?? null,
            switches: row.querySelectorAll('ui-switch').length,
            fields: row.querySelectorAll('ui-text-field').length,
            invalid: field?.hasAttribute('invalid') ?? false,
            error: row.querySelector('.plugin-field-error')?.textContent.trim() ?? null,
            row: box(row),
            label: box(label),
            value: box(value),
            labelOverflows: !!label && label.scrollWidth > label.clientWidth + 1,
        };
    });
    const buttons = [...dialog.children]
        .filter((c) => c.slot === 'actions' && c.localName === 'ui-button')
        .map((c) => ({
            id: c.id,
            text: c.textContent.trim(),
            disabled: c.hasAttribute('disabled'),
            box: box(c),
        }));
    const sections = [...dialog.querySelectorAll('.plugin-editor > .group')].map((group) => {
        const style = getComputedStyle(group);
        return {
            id: group.id,
            borderTop: parseFloat(style.borderTopWidth),
            paddingTop: parseFloat(style.paddingTop),
        };
    });
    const note = dialog.querySelector('#plugin-save-note');
    return {
        bodyWraps: !!body?.querySelector('[data-plugin-form]'),
        closeLabel: dialog.getAttribute('close-label'),
        headerClose: !!dialog.shadowRoot?.getElementById('close-action'),
        buttons,
        note: note?.textContent.replace(/\s+/g, ' ').trim() ?? null,
        noteBox: box(note),
        sections,
        rows,
        noSettings: dialog.querySelector('#plugin-no-settings')?.textContent.trim() ?? null,
        settingsGroup: !!dialog.querySelector('#plugin-settings'),
        manageNote: dialog.querySelector('#plugin-manage-elsewhere')?.textContent.trim() ?? null,
        dialogBox: box(body),
        bodyOverflows: !!body && body.scrollWidth > body.clientWidth + 1,
    };
};

const read = (page) => page.evalFn(
    (fn) => (0, eval)(`(${fn})`)(window.__settings.bespokeEl().shadowRoot),
    readDialog.toString(),
);

const typeIn = async (page, key, text) => {
    const done = await page.evalFn((field, value) => {
        const el = window.__settings.bespokeEl();
        const row = el.shadowRoot.querySelector(`#plugin-settings-dialog [data-field="${field}"]`);
        const control = row?.querySelector('ui-text-field');
        if (!control) return false;
        control.value = value;
        control.dispatchEvent(new CustomEvent('change', { bubbles: true, composed: true }));
        return true;
    }, key, text);
    assert.equal(done, true, `the ${key} field must be in the dialog`);
    await page.settle();
};

const draft = (page, id) => page.evalFn(
    (plugin) => window.__settings.stores().plugins.draftFor(plugin) ?? {},
    id,
);

for (const geometry of [TABLET, PHONE]) {
    describe(`the plugin settings dialog when this skin can change plugins @ ${geometry.name}`, () => {
        let page;

        before(async () => { page = await openPage(geometry, true); });
        after(async () => { await page?.close(); });

        test('the form sits in the body, with Cancel and Save in the footer', async () => {
            await openDialog(page, KINDS);
            const drawn = await read(page);
            await closeDialog(page);

            assert.equal(drawn.bodyWraps, true, 'the form is in the body slot');
            assert.equal(drawn.closeLabel, 'Close');
            assert.equal(drawn.headerClose, true, 'the header has its own close button');
            assert.deepEqual(drawn.buttons.map((b) => [b.id, b.text]),
                [['plugin-settings-cancel', 'Cancel'], ['plugin-save', 'Save']]);
            assert.equal(drawn.buttons[1].disabled, true, 'nothing to save before an edit');
            assert.match(drawn.note, /Saving reloads the plugin\./);
            assert.ok(drawn.noteBox.bottom > drawn.buttons[1].box.top - 64,
                'the note is next to Save, not far above it');
            assert.deepEqual(drawn.sections.map((s) => s.id), ['plugin-state', 'plugin-settings']);
            assert.ok(drawn.sections[1].borderTop > 0, 'a line divides Enable from Settings');
            assert.ok(drawn.sections[1].paddingTop >= 12, 'with space above the settings');
            assert.equal(drawn.manageNote, null, 'no refusal note when the skin can change plugins');
        });

        test('each kind of setting has its label, help and control', async () => {
            await openDialog(page, KINDS);
            const drawn = await read(page);
            await closeDialog(page);
            const row = Object.fromEntries(drawn.rows.map((r) => [r.key, r]));

            assert.equal(row.enable.switches, 1, 'the Enable row has a switch');
            assert.equal(row.Upload.control, 'switch');
            assert.equal(row.Upload.switches, 1);
            assert.equal(row.Upload.help, FIELD_KINDS_PLUGIN.settings.Upload.description);
            assert.equal(row.Grinder.control, 'field');
            assert.equal(row.Grinder.fields, 1);
            assert.equal(row.Grinder.help, 'The name that the shot record shows.');
            assert.equal(row.Interval.fields, 1);
            assert.equal(row.Interval.unit, 's', 'the unit is beside the number');
            assert.equal(row.Interval.limits, 'From 60 to 3600 s.');
            assert.equal(row.ApiKey.fields, 1);
            for (const r of drawn.rows) {
                assert.equal(r.labelOverflows, false, `${r.key}: the label wraps, it is not cut`);
                assert.ok(r.row.right <= drawn.dialogBox.right + 0.5,
                    `${r.key}: the row stays inside the dialog`);
            }
            assert.equal(drawn.bodyOverflows, false, 'nothing scrolls sideways');
        });

        test('a number outside its limits is refused at the field', async () => {
            await openDialog(page, KINDS);
            await typeIn(page, 'Interval', '5000');
            const high = await read(page);
            const highDraft = await draft(page, KINDS);
            await typeIn(page, 'Interval', 'soon');
            const word = await read(page);
            await typeIn(page, 'Interval', '120');
            const good = await read(page);
            const goodDraft = await draft(page, KINDS);
            await closeDialog(page);

            const at = (drawn) => drawn.rows.find((r) => r.key === 'Interval');
            const save = (drawn) => drawn.buttons.find((b) => b.id === 'plugin-save');
            assert.equal(at(high).invalid, true, 'the field shows the error style');
            assert.equal(at(high).error, 'Enter a value from 60 to 3600 s.');
            assert.equal(Object.hasOwn(highDraft, 'Interval'), false, 'nothing is staged');
            assert.equal(save(high).disabled, true, 'Save is off while a field is wrong');
            assert.equal(at(word).error, 'Enter a number.');
            assert.equal(at(good).invalid, false);
            assert.equal(at(good).error, null);
            assert.equal(goodDraft.Interval, 120, 'a value inside the limits is staged');
            assert.equal(save(good).disabled, false);
        });

        test('a number that the field cannot read is refused, not taken as a clear', async () => {
            await openDialog(page, KINDS);
            const focused = await page.evalFn(() => {
                const row = window.__settings.bespokeEl().shadowRoot
                    .querySelector('#plugin-settings-dialog [data-field="Interval"]');
                const input = row?.querySelector('ui-text-field')?.shadowRoot?.querySelector('input');
                if (!input) return false;
                input.focus();
                input.select();
                return true;
            });
            assert.equal(focused, true, 'the Interval entry takes focus');
            await page.send('Input.insertText', { text: '1e' });
            const native = await page.evalFn(() => {
                const row = window.__settings.bespokeEl().shadowRoot
                    .querySelector('#plugin-settings-dialog [data-field="Interval"]');
                const input = row.querySelector('ui-text-field').shadowRoot.querySelector('input');
                const seen = { type: input.type, value: input.value };
                input.blur();
                return seen;
            });
            await page.settle();
            const drawn = await read(page);
            const staged = await draft(page, KINDS);
            await closeDialog(page);

            assert.deepEqual(native, { type: 'text', value: '1e' }, 'the entry keeps the text as typed');
            const at = drawn.rows.find((r) => r.key === 'Interval');
            assert.equal(at.error, 'Enter a number.');
            assert.equal(at.invalid, true);
            assert.equal(Object.hasOwn(staged, 'Interval'), false, 'nothing is staged');
            assert.equal(drawn.buttons.find((b) => b.id === 'plugin-save').disabled, true, 'Save stays off');
        });

        test('Cancel drops the draft and closes the dialog', async () => {
            await openDialog(page, KINDS);
            await typeIn(page, 'Grinder', 'dropped');
            const shut = await page.evalFn(async () => {
                const el = window.__settings.bespokeEl();
                el.shadowRoot.getElementById('plugin-settings-cancel')
                    .shadowRoot.querySelector('button').click();
                await el.updateComplete;
                await new Promise((r) => { setTimeout(r, 60); });
                return !el.shadowRoot.getElementById('plugin-settings-dialog');
            });
            assert.equal(shut, true);
            assert.deepEqual(await draft(page, KINDS), {});
            const server = await page.evalFn((id) => window.__settings.pluginSettings(id), KINDS);
            assert.equal(server.Grinder, FIELD_KINDS_VALUES.Grinder, 'nothing was written');
        });

        test('Save writes the draft and closes the dialog', async () => {
            await openDialog(page, KINDS);
            await typeIn(page, 'Grinder', 'Kinu');
            await page.evalFn(() => {
                window.__settings.bespokeEl().shadowRoot.getElementById('plugin-save')
                    .shadowRoot.querySelector('button').click();
                return true;
            });
            await sleep(150);
            await page.settle();
            const after_ = await page.evalFn((id) => ({
                server: window.__settings.pluginSettings(id),
                open: !!window.__settings.bespokeEl().shadowRoot.getElementById('plugin-settings-dialog'),
            }), KINDS);
            assert.equal(after_.server.Grinder, 'Kinu');
            assert.equal(after_.open, false);
        });

        test('an edit made while Save is on the wire is kept and the dialog stays open', async () => {
            await openDialog(page, KINDS);
            await typeIn(page, 'Grinder', 'first');
            await page.evalFn((id) => {
                window.__settings.bespokeEl().shadowRoot.getElementById('plugin-save')
                    .shadowRoot.querySelector('button').click();
                window.__settings.stores().plugins.stageSetting(id, 'Interval', 900);
                return true;
            }, KINDS);
            await sleep(150);
            await page.settle();
            const after_ = await page.evalFn((id) => ({
                server: window.__settings.pluginSettings(id),
                draft: window.__settings.stores().plugins.draftFor(id),
                open: !!window.__settings.bespokeEl().shadowRoot.getElementById('plugin-settings-dialog'),
            }), KINDS);
            await closeDialog(page);
            assert.equal(after_.server.Grinder, 'first', 'the sent value landed');
            assert.deepEqual(after_.draft, { Interval: 900 }, 'the later edit is still a draft');
            assert.equal(after_.open, true, 'the dialog stays open with the edit to save');
        });

        const pressSave = (p) => p.evalFn(() => {
            window.__settings.holdPluginSettings(true);
            window.__settings.bespokeEl().shadowRoot.getElementById('plugin-save')
                .shadowRoot.querySelector('button').click();
            return true;
        });
        const release = async (p) => {
            await p.evalFn(() => {
                window.__settings.holdPluginSettings(false);
                return window.__settings.releasePluginSettings();
            });
            await sleep(150);
            await p.settle();
        };

        test('text typed while Save is on the wire, and not yet left, keeps the dialog open with the text', async () => {
            await openDialog(page, KINDS);
            await typeIn(page, 'Grinder', 'held');
            await pressSave(page);
            await sleep(80);
            assert.equal(await page.evalFn(() => window.__settings.heldPluginSettings()), 1, 'the write is on the wire');
            const focused = await page.evalFn(() => {
                const input = window.__settings.bespokeEl().shadowRoot
                    .querySelector('#plugin-settings-dialog [data-field="Interval"] ui-text-field')
                    ?.shadowRoot?.querySelector('input');
                if (!input) return false;
                input.focus();
                input.select();
                return true;
            });
            assert.equal(focused, true);
            await page.send('Input.insertText', { text: '900' });
            await release(page);
            const after_ = await page.evalFn((id) => {
                const root = window.__settings.bespokeEl().shadowRoot;
                return {
                    server: window.__settings.pluginSettings(id),
                    open: !!root.getElementById('plugin-settings-dialog'),
                    typed: root.querySelector('#plugin-settings-dialog [data-field="Interval"] ui-text-field')
                        ?.shadowRoot?.querySelector('input')?.value ?? null,
                };
            }, KINDS);
            await closeDialog(page);
            assert.equal(after_.server.Grinder, 'held', 'the sent value landed');
            assert.equal(after_.open, true, 'the dialog stays open');
            assert.equal(after_.typed, '900', 'the typed text is still in the field');
        });

        test('Cancel is off while Save is on the wire, and on again after it', async () => {
            await openDialog(page, KINDS);
            await typeIn(page, 'Grinder', 'waiting');
            await typeIn(page, 'Interval', '600');
            await pressSave(page);
            await sleep(80);
            await page.settle();
            const during = await read(page);
            await page.evalFn((id) => window.__settings.stores().plugins.stageSetting(id, 'Interval', 700), KINDS);
            await release(page);
            const after_ = await read(page);
            await closeDialog(page);
            const cancel = (drawn) => drawn.buttons.find((b) => b.id === 'plugin-settings-cancel');
            assert.equal(cancel(during).disabled, true, 'Cancel cannot drop a draft that is being written');
            assert.equal(cancel(after_).disabled, false);
        });

        test('an entry outside the limits drops the value staged before it, so no other Save can send it', async () => {
            const before_ = await page.evalFn((id) => window.__settings.pluginSettings(id).Interval, KINDS);
            await openDialog(page, KINDS);
            await typeIn(page, 'Interval', '120');
            assert.equal((await draft(page, KINDS)).Interval, 120);
            await typeIn(page, 'Interval', '5000');
            const staged = await draft(page, KINDS);
            await page.evalFn(() => window.__settings.stores().plugins.commitDrafts());
            await page.settle();
            const server = await page.evalFn((id) => window.__settings.pluginSettings(id), KINDS);
            await closeDialog(page);
            assert.equal(Object.hasOwn(staged, 'Interval'), false, 'the earlier value is no longer staged');
            assert.notEqual(before_, 120);
            assert.equal(server.Interval, before_, 'the earlier value was not written');
        });

        test('a plugin with no settings says so and has nothing to save', async () => {
            await openDialog(page, QUIET);
            const drawn = await read(page);
            await closeDialog(page);
            assert.equal(drawn.noSettings, 'This plugin has no settings.');
            assert.equal(drawn.settingsGroup, false, 'no empty settings group');
            assert.deepEqual(drawn.buttons.map((b) => [b.id, b.text]), [['plugin-settings-close', 'Done']]);
            assert.equal(drawn.note, null);
        });

        test('a refused switch in the dialog goes back to the stored state', async () => {
            await openDialog(page, KINDS);
            const states = await page.evalFn(async (id) => {
                window.__settings.failRoute(`POST /plugins/${id}/disable`, true);
                const el = window.__settings.bespokeEl();
                const control = el.shadowRoot
                    .querySelector('#plugin-settings-dialog #plugin-state ui-switch');
                control.click();
                const flipped = control.checked;
                await new Promise((r) => { setTimeout(r, 150); });
                await el.updateComplete;
                window.__settings.failRoute(`POST /plugins/${id}/disable`, false);
                return { flipped, after: control.checked };
            }, KINDS);
            await closeDialog(page);
            assert.equal(states.flipped, false);
            assert.equal(states.after, true);
        });
    });

    describe(`the plugin settings dialog when this skin cannot change plugins @ ${geometry.name}`, () => {
        let page;

        before(async () => { page = await openPage(geometry, false); });
        after(async () => { await page?.close(); });

        test('the dialog has one Done button and the note in its body', async () => {
            await openDialog(page, KINDS);
            const drawn = await read(page);
            await closeDialog(page);

            assert.deepEqual(drawn.buttons.map((b) => [b.id, b.text]), [['plugin-settings-close', 'Done']]);
            assert.equal(drawn.note, null, 'no reload note without Save');
            assert.equal(drawn.manageNote, NOTE);
            for (const r of drawn.rows) {
                assert.equal(r.control, 'value', `${r.key}: read only`);
                assert.ok(r.value.left >= r.label.right - 0.5, `${r.key}: the value is right of the label`);
                assert.equal(r.labelOverflows, false, `${r.key}: the label wraps, it is not cut`);
            }
            assert.equal(drawn.bodyOverflows, false, 'nothing scrolls sideways');
        });

        test('Done closes the dialog', async () => {
            await openDialog(page, KINDS);
            const shut = await page.evalFn(async () => {
                const el = window.__settings.bespokeEl();
                el.shadowRoot.getElementById('plugin-settings-close')
                    .shadowRoot.querySelector('button').click();
                await el.updateComplete;
                await new Promise((r) => { setTimeout(r, 60); });
                return !el.shadowRoot.getElementById('plugin-settings-dialog');
            });
            assert.equal(shut, true);
        });
    });
}
