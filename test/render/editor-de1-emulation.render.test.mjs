import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import {
    EDITOR, mountEditor, seatProfile, editingProfile, selectPanel, editorCalls,
} from '../harness/editor.js';

const geometry = GATE_A_GEOMETRIES[0];

const OLD_KEY = Object.freeze({ ...editingProfile(), de1_emulation: true });

const settingsRows = (page) => page.evalFn((sel) => {
    const screen = window.__h.need(sel);
    const rows = [...screen.renderRoot.querySelectorAll('ui-settings-row')];
    const shaping = screen.renderRoot.querySelector('[data-row="native-shaping"]');
    const inside = shaping?.renderRoot ?? shaping?.shadowRoot ?? null;
    const box = shaping?.getBoundingClientRect() ?? null;
    return {
        rows: rows.map((r) => r.dataset.row),
        emulation: Boolean(screen.renderRoot.querySelector('#field-de1-emulation')),
        shaping: Boolean(shaping) && box.width > 0 && box.height > 0,
        shapingText: (inside?.textContent ?? '').replace(/\s+/g, ' ').trim(),
        edit: Boolean(screen.renderRoot.querySelector('#shaping-edit-settings')),
    };
}, EDITOR.screen);

const titleOf = (page) => page.evalFn((sel) => {
    const screen = window.__h.need(sel);
    return {
        name: (screen.renderRoot.querySelector('#editor-title')?.textContent ?? '').trim(),
        field: screen.renderRoot.querySelector('#rename-field')?.value ?? null,
    };
}, EDITOR.screen);

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe('the Settings tab has no DE1 emulation row', () => {
    const staged = (opts, fn) => browser.withPage({ geometry }, async (page) => {
        await mountEditor(page, { matrix: null, fields: 0 });
        await seatProfile(page, opts);
        await selectPanel(page, 'settings');
        return fn(page);
    });

    for (const [why, profile] of [['a profile with the old key true', OLD_KEY], ['a profile without the key', editingProfile()]]) {
        test(`on a Bengle, ${why} shows the native shaping row and no DE1 emulation row`,
            () => staged({ machineClass: 'bengle', profile }, async (page) => {
                const seen = await settingsRows(page);
                assert.equal(seen.emulation, false);
                assert.equal(seen.rows.includes('de1-emulation'), false, seen.rows.join(','));
                assert.ok(seen.rows.includes('tank_temperature'), seen.rows.join(','));
                assert.equal(seen.shaping, true, 'the native shaping row is on the glass');
                assert.equal(seen.edit, true);
                assert.equal(/DE1/.test(seen.shapingText), false, seen.shapingText);
            }));
    }

    for (const [why, machineClass] of [['is a DE1', 'de1'], ['is not known yet', null]]) {
        test(`neither row is drawn when the machine ${why}`, () => staged(
            { machineClass, profile: OLD_KEY },
            async (page) => {
                const seen = await settingsRows(page);
                assert.equal(seen.emulation, false);
                assert.equal(seen.shaping, false);
                assert.ok(seen.rows.includes('tank_temperature'), seen.rows.join(','));
            },
        ));
    }
});

describe('the editor follows a capability answer that arrives after it is drawn', () => {
    test('a late Bengle answer draws the native shaping row and no prefix, and a forget takes the row away',
        () => browser.withPage({ geometry }, async (page) => {
            await mountEditor(page, { matrix: null, fields: 0 });
            await seatProfile(page, { machineClass: 'bengle', late: true, profile: OLD_KEY });
            await selectPanel(page, 'settings');
            assert.equal((await settingsRows(page)).shaping, false);
            await page.evalFn(() => window.__machine.load());
            await page.settle(6);
            const after = await settingsRows(page);
            assert.equal(after.shaping, true, 'the row is drawn after the answer');
            assert.equal(after.emulation, false);
            assert.equal((await titleOf(page)).name, 'Morning ristretto');
            await page.evalFn(() => window.__machine.forget());
            await page.settle(6);
            assert.equal((await settingsRows(page)).shaping, false);
        }));
});

describe('the editor header has no DE1 prefix', () => {
    test('a profile with the old key true on a Bengle shows the plain title',
        () => browser.withPage({ geometry }, async (page) => {
            await mountEditor(page, { matrix: null, fields: 0 });
            await seatProfile(page, { machineClass: 'bengle', profile: OLD_KEY });
            const seen = await titleOf(page);
            assert.equal(seen.name, 'Morning ristretto');
            assert.equal(seen.field, 'Morning ristretto');
        }));
});

describe('a save of a profile with the old key', () => {
    const savedRecord = (over = {}) => ({
        id: 'profile:saved',
        profile: editingProfile(),
        metadataHash: 'meta-1',
        compoundHash: 'compound-1',
        parentId: 'profile:seated',
        visibility: 'visible',
        isDefault: false,
        createdAt: '2026-08-22T00:00:00.000Z',
        updatedAt: '2026-08-22T00:00:00.000Z',
        metadata: null,
        ...over,
    });

    const notices = (page) => page.evalFn((sel) => [...window.__h.need(sel).children]
        .map((n) => ({ tone: n.getAttribute('tone'), text: n.textContent.trim() })), EDITOR.notice);

    const editAndSave = async (page, answers) => {
        await mountEditor(page, { matrix: null, fields: 0 });
        await seatProfile(page, { machineClass: 'bengle', profile: OLD_KEY, answers });
        await page.evalFn((sel) => {
            const screen = window.__h.need(sel);
            screen._draft = { ...screen._draft, target_weight: (screen._draft.target_weight ?? 36) + 2 };
        }, EDITOR.screen);
        await page.settle(4);
        await page.click(EDITOR.save);
        await page.settle(8);
    };

    const STILL_HIDDEN = 'The saved version is still hidden, so favourites stay on the version you opened.';

    test('the request carries no DE1 emulation key and no warning follows',
        () => browser.withPage({ geometry }, async (page) => {
            await editAndSave(page, {
                'POST /profiles': { ok: true, status: 201, data: savedRecord() },
            });
            const calls = await editorCalls(page);
            assert.equal(calls[0].method, 'POST');
            assert.equal(Object.hasOwn(calls[0].body.profile, 'de1_emulation'), false);
            assert.equal(calls[0].body.profile.target_weight, editingProfile().target_weight + 2);
            const said = await notices(page);
            assert.equal(said.some((n) => /DE1/.test(n.text)), false, JSON.stringify(said));
            assert.equal(said.some((n) => n.tone === 'warn'), false, JSON.stringify(said));
        }));

    test('a save that returns a hidden record whose un-hide fails says the favourites stay',
        () => browser.withPage({ geometry }, async (page) => {
            await editAndSave(page, {
                'POST /profiles': {
                    ok: true,
                    status: 201,
                    data: savedRecord({
                        visibility: 'hidden', profile: { ...editingProfile(), de1_emulation: true },
                    }),
                },
                'PUT /profiles/profile%3Asaved/visibility': {
                    ok: false, status: 500, message: 'unavailable', data: null,
                },
            });
            const calls = await editorCalls(page);
            assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`),
                ['POST /profiles', 'PUT /profiles/profile%3Asaved/visibility'],
                'the edited record is not hidden');
            const said = await notices(page);
            assert.deepEqual(said.filter((n) => n.text === STILL_HIDDEN),
                [{ tone: 'warn', text: STILL_HIDDEN }], JSON.stringify(said));
            assert.equal(said.some((n) => /DE1/.test(n.text)), false, JSON.stringify(said));
        }));
});
