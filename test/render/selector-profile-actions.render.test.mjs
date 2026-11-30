import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { mountSelectorApp } from '../harness/selector-ux.js';

const S = 'app-root >>> selector-screen';

const channels = (colour) => {
    const parts = String(colour).match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
    const scale = String(colour).startsWith('color(') ? 1 : 255;
    return parts.slice(0, 3).map((v) => v / scale);
};
const luminance = (colour) => {
    const [r, g, b] = channels(colour).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
};

const select = (page, id) => page.evalFn(async (id) => {
    __ux.boot.library.select(id);
    await __ux.settle();
}, id);

const userProfile = (page) => page.evalFn(() => __ux.boot.library.get().listable
    .find((record) => record.isDefault !== true
        && __ux.screen().shadowRoot.getElementById('opt-' + record.id))?.id ?? null);

const rowMenuItems = (page, id) => page.evalFn((id) => {
    const row = __ux.screen().shadowRoot.getElementById('opt-' + id);
    return (row?.querySelector('ui-menu')?.items ?? []).map((item) => ({
        id: item.id ?? null, label: item.label ?? null,
        selected: Boolean(item.selected), disabled: Boolean(item.disabled),
    }));
}, id);

const until = (page, predicate) => page.evalFn(async (source) => {
    for (let i = 0; i < 250; i++) {
        if (Function(`return (${source})`)()) { await __ux.settle(); return true; }
        await new Promise((r) => setTimeout(r, 20));
    }
    return false;
}, predicate);

const search = (page, value) => page.evalFn(async (value) => {
    const filter = __ux.screen().shadowRoot.getElementById('filter');
    filter.value = value;
    filter.dispatchEvent(new CustomEvent('search', { detail: { value }, bubbles: true, composed: true }));
    await __ux.settle();
}, value);

const manageIds = (page) => page.evalFn(() => __ux.screen().shadowRoot.getElementById('manage')
    .items.map((item) => item.id ?? null));

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`profile selector actions @ ${geometry.name}`, () => {
        let browser;
        let page;
        let mounted;

        before(async () => {
            browser = await launch();
            page = await browser.newPage({ geometry });
            mounted = await mountSelectorApp(page);
            assert.equal(mounted.route, 'selector');
        });
        after(async () => { await browser?.close(); });

        test('a bundled profile offers Hide and no Delete', async () => {
            await select(page, mounted.selected);
            assert.equal(await page.evalFn((id) => __ux.boot.library.recordFor(id).isDefault, mounted.selected), true);
            const manage = await manageIds(page);
            assert.ok(manage.includes('hide'));
            assert.ok(!manage.includes('remove'));
            const row = (await rowMenuItems(page, mounted.selected)).map((item) => item.id);
            assert.ok(row.includes('hide'));
            assert.ok(!row.includes('remove'));
        });

        test('a user profile offers Delete', async () => {
            const id = await userProfile(page);
            assert.ok(id, 'the fixture must hold a user profile');
            await select(page, id);
            assert.ok((await manageIds(page)).includes('remove'));
            assert.ok((await rowMenuItems(page, id)).some((item) => item.id === 'remove'));
            await select(page, mounted.selected);
        });

        test('the share code Import is enabled while the person types', async () => {
            await page.evalFn(async () => {
                const menu = __ux.screen().shadowRoot.getElementById('add');
                menu.dispatchEvent(new CustomEvent('select', { detail: { id: 'share-code' } }));
                await __ux.settle();
            });
            const importButton = () => page.evalFn(() => __ux.screen().shadowRoot
                .getElementById('share-import').disabled);
            assert.equal(await importButton(), true);
            await page.evalFn(() => __ux.screen().shadowRoot.getElementById('share-input').focus());
            await page.send('Input.insertText', { text: '   ' });
            await page.settle(2);
            assert.equal(await importButton(), true, 'blank text must not enable Import');
            await page.send('Input.insertText', { text: 'abc123 ' });
            await page.settle(2);
            assert.equal(await page.evalFn(() => __ux.screen().shadowRoot.activeElement?.id), 'share-input',
                'the field must keep focus, so no change event has fired');
            assert.equal(await importButton(), false);
            const sent = await page.evalFn(async () => {
                const library = __ux.boot.library;
                const original = library.importShareCode;
                let seen = null;
                library.importShareCode = (code) => { seen = code; return library.get(); };
                __ux.screen().shadowRoot.getElementById('share-import').click();
                await __ux.settle();
                library.importShareCode = original;
                __ux.screen().shadowRoot.getElementById('share-code').hide('cancel');
                await __ux.settle();
                return seen;
            });
            assert.equal(sent, 'abc123');
        });

        test('Previous versions has a visible labelled Close', async () => {
            await page.evalFn(async () => {
                const menu = __ux.screen().shadowRoot.getElementById('manage');
                menu.dispatchEvent(new CustomEvent('select', { detail: { id: 'versions' } }));
                await __ux.settle();
            });
            const shown = await page.evalFn(() => {
                const dialog = __ux.screen().shadowRoot.getElementById('versions');
                const close = dialog.shadowRoot.getElementById('close-action');
                const box = close?.getBoundingClientRect();
                return { open: dialog.open, text: close?.textContent.trim() ?? null,
                    visible: Boolean(box && box.width > 0 && box.height > 0) };
            });
            assert.deepEqual(shown, { open: true, text: 'Close', visible: true });
            await page.click(`${S} >>> #versions >>> #close-action`);
            await page.settle(3);
            assert.equal(await page.evalFn(() => __ux.screen().shadowRoot.getElementById('versions').open), false);
            assert.equal(await page.evalFn(() => __ux.boot.library.get().versions.status), 'idle');
        });

        for (const theme of ['light', 'dark']) {
            test(`the More actions dots on a selected row reach 3:1 in ${theme}`, async () => {
                await page.setTheme(theme);
                await select(page, mounted.selected);
                const colours = await page.evalFn((id) => {
                    const row = __ux.screen().shadowRoot.getElementById('opt-' + id);
                    const dots = row.querySelector('.row-dots');
                    return { selected: row.getAttribute('aria-selected') === 'true',
                        ink: getComputedStyle(dots).color, face: getComputedStyle(row).backgroundColor };
                }, mounted.selected);
                assert.equal(colours.selected, true);
                const ratio = contrast(colours.ink, colours.face);
                assert.ok(ratio >= 3, `dots ${colours.ink} on ${colours.face}: ${ratio.toFixed(2)}:1`);
            });
        }

        test('the toolbar button names the bundled profiles and fits the toolbar', async () => {
            await page.setTheme('light');
            const shown = await page.evalFn(() => {
                const root = __ux.screen().shadowRoot;
                const button = root.getElementById('restore-open');
                const toolbar = root.querySelector('.toolbar');
                const a = button?.getBoundingClientRect();
                const b = toolbar.getBoundingClientRect();
                return { text: button?.textContent.trim() ?? null,
                    inside: Boolean(a) && a.left >= b.left - 0.5 && a.right <= b.right + 0.5,
                    overflow: toolbar.scrollWidth - toolbar.clientWidth };
            });
            assert.equal(shown.text, 'Restore bundled profiles');
            assert.equal(shown.inside, true);
            assert.ok(shown.overflow <= 0, `the toolbar overflows by ${shown.overflow}px`);
        });

        test('the Hidden view is labelled and gives the main selection back', async () => {
            await select(page, mounted.selected);
            await page.click(`${S} >>> #hidden-toggle`);
            await page.settle(3);
            const inside = await page.evalFn(() => {
                const root = __ux.screen().shadowRoot;
                return { tree: root.getElementById('rows').getAttribute('aria-label'),
                    filter: root.getElementById('filter').getAttribute('label'),
                    selected: __ux.boot.library.get().selectedId };
            });
            assert.deepEqual(inside, { tree: 'Hidden profiles', filter: 'Filter hidden profiles', selected: null });
            const empty = await page.evalFn(async () => {
                const filter = __ux.screen().shadowRoot.getElementById('filter');
                filter.value = 'zzzz no such profile';
                filter.dispatchEvent(new CustomEvent('search', { detail: { value: filter.value }, bubbles: true, composed: true }));
                await __ux.settle();
                const text = __ux.screen().shadowRoot.getElementById('list-empty')?.textContent.trim() ?? null;
                filter.value = '';
                filter.dispatchEvent(new CustomEvent('search', { detail: { value: '' }, bubbles: true, composed: true }));
                await __ux.settle();
                return text;
            });
            assert.equal(empty, 'No hidden profiles match this filter.');
            await page.click(`${S} >>> #hidden-toggle`);
            await page.settle(3);
            const back = await page.evalFn((id) => {
                const root = __ux.screen().shadowRoot;
                const row = root.getElementById('opt-' + id)?.getBoundingClientRect();
                const list = root.getElementById('list-pane').shadowRoot.getElementById('list').getBoundingClientRect();
                return { selected: __ux.boot.library.get().selectedId,
                    title: root.getElementById('detail-title').textContent.trim(),
                    tree: root.getElementById('rows').getAttribute('aria-label'),
                    revealed: Boolean(row) && row.top >= list.top - 1 && row.bottom <= list.bottom + 1 };
            }, mounted.selected);
            const title = await page.evalFn((id) => __ux.boot.library.recordFor(id).profile.title, mounted.selected);
            assert.deepEqual(back, { selected: mounted.selected, title, tree: 'Profiles', revealed: true });
        });

        test('the main selection survives an edit made from the Hidden view', async () => {
            await select(page, mounted.selected);
            await page.click(`${S} >>> #hidden-toggle`);
            await page.settle(3);
            await select(page, await page.evalFn(() => __ux.boot.library.get().hidden[0].id));
            await page.click(`${S} >>> #act-edit`);
            assert.equal(await until(page, '__ux.root.route === "editor"'), true);
            await page.click('app-root >>> editor-screen >>> #band >>> #cancel');
            assert.equal(await until(page, '__ux.root.route === "selector"'), true);
            assert.equal(await page.evalFn(() => __ux.screen().shadowRoot.getElementById('hidden-toggle')
                .getAttribute('aria-pressed')), 'true');
            await page.click(`${S} >>> #hidden-toggle`);
            await page.settle(3);
            assert.equal(await page.evalFn(() => __ux.boot.library.get().selectedId), mounted.selected);
        });

        test('a filter that hides the last selection leaves the main list with none', async () => {
            await select(page, mounted.selected);
            await page.click(`${S} >>> #hidden-toggle`);
            await page.settle(3);
            await search(page, 'zzzz no such profile');
            await page.click(`${S} >>> #hidden-toggle`);
            await page.settle(3);
            try {
                assert.equal(await page.evalFn(() => __ux.boot.library.get().selectedId), null);
            } finally {
                await search(page, '');
            }
        });

        test('Enter on a folder at the top edge brings its header into the list viewport', async () => {
            const headState = (folder) => page.evalFn((folder) => {
                const root = __ux.screen().shadowRoot;
                const head = root.getElementById('opt-folder:' + folder);
                const list = root.getElementById('list-pane').shadowRoot.getElementById('list').getBoundingClientRect();
                const box = head.getBoundingClientRect();
                return { expanded: head.getAttribute('aria-expanded'),
                    inside: box.top >= list.top - 1 && box.bottom <= list.bottom + 1,
                    clipped: box.top < list.top - 1 && box.bottom > list.top + 1 };
            }, folder);
            const picked = await page.evalFn(async () => {
                const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                const screen = __ux.screen();
                const root = screen.shadowRoot;
                const list = root.getElementById('list-pane').shadowRoot.getElementById('list');
                const rows = [...root.querySelectorAll('ui-list-row')];
                for (const head of rows.filter((row) => row.dataset.folder && row.getAttribute('aria-expanded') === 'false')) {
                    const below = rows.slice(rows.indexOf(head) + 1)
                        .find((row) => !row.dataset.folder && row.id.startsWith('opt-'));
                    if (!below) continue;
                    __ux.boot.library.select(below.id.slice(4));
                    await __ux.settle();
                    await frames();
                    await __ux.settle();
                    screen._activeId = 'folder:' + head.dataset.folder;
                    await __ux.settle();
                    root.getElementById('rows').focus({ preventScroll: true });
                    for (let i = 0; i < 5; i++) {
                        const box = list.getBoundingClientRect();
                        const lift = head.getBoundingClientRect();
                        list.scrollTop += (lift.top - box.top + lift.height / 2) * (list.clientHeight / box.height);
                        await frames();
                    }
                    return { folder: head.dataset.folder, selected: below.id.slice(4) };
                }
                return null;
            });
            assert.ok(picked, 'the fixture must show a selected profile below a shut folder');
            try {
                assert.deepEqual(await headState(picked.folder), { expanded: 'false', inside: false, clipped: true });
                await page.press('Enter');
                await page.settle(6);
                assert.deepEqual(await headState(picked.folder), { expanded: 'true', inside: true, clipped: false });
                await page.press('Enter');
                await page.settle(6);
                assert.deepEqual(await headState(picked.folder), { expanded: 'false', inside: true, clipped: false });
            } finally {
                await select(page, mounted.selected);
            }
        });

        test('a favourite row menu marks its own slot and offers no refused slot', async () => {
            const items = (await rowMenuItems(page, mounted.loaded))
                .filter((item) => String(item.id).startsWith('assign:'));
            assert.equal(items.length, 5);
            assert.deepEqual(items[0], { id: 'assign:1', label: 'Favourite 1 — this profile', selected: true, disabled: true });
            assert.ok(items.every((item) => item.disabled), 'every slot the skin refuses is disabled');
            assert.ok(!items.some((item) => /replace/.test(item.label) && item.selected));
            const rendered = await page.evalFn(async (id) => {
                const menu = __ux.screen().shadowRoot.getElementById('opt-' + id).querySelector('ui-menu');
                menu.show({ reason: 'keyboard' });
                await __ux.settle();
                const button = menu.shadowRoot.querySelector('button[data-index="0"]');
                const seen = { text: button?.textContent.trim() ?? null,
                    disabled: button?.getAttribute('aria-disabled') ?? null };
                menu.hide?.('cancel');
                await __ux.settle();
                return seen;
            }, mounted.loaded);
            assert.deepEqual(rendered, { text: 'Favourite 1 — this profile', disabled: 'true' });
            const free = (await rowMenuItems(page, mounted.selected))
                .filter((item) => String(item.id).startsWith('assign:'));
            assert.ok(free.every((item) => !item.disabled && !item.selected));
            assert.match(free[0].label, /^Favourite 1 — replace /);
        });
    });
}
