import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { EDITOR, mountEditor, editingProfile, selectPanel } from '../harness/editor.js';

const GEOMETRY = GATE_A_GEOMETRIES[0];
const WEIGHT_UP = 'editor-screen >>> #field-target-weight >>> #increment';
const NAME_FIELD = 'editor-screen >>> #field-title';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const bundled = (profile) => ({
    id: 'profile:bundled',
    profile,
    parentId: null,
    metadata: null,
    visibility: 'visible',
    isDefault: true,
    metadataHash: 'meta-0',
    compoundHash: 'compound-0',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
});

const seat = (page, seated) => page.evalFn(async (payload) => {
    const [storeMod, adapters] = await Promise.all([
        import('/src/stores/profile-editor-store.js'),
        import('/src/data/adapters-r.js'),
    ]);
    const calls = [];
    window.__calls = calls;
    const transport = {
        async request(path, options = {}) {
            const call = { path, method: options.method ?? 'GET', body: options.body ?? null };
            calls.push(call);
            if (call.method === 'POST' && call.path === '/profiles') {
                const title = call.body.profile.title;
                return {
                    ok: true,
                    status: 201,
                    data: {
                        ...payload.seated,
                        id: 'profile:made',
                        parentId: call.body.parentId ?? null,
                        isDefault: false,
                        profile: { ...call.body.profile, title: title === '' ? 'Unknown profile' : title },
                    },
                };
            }
            return { ok: true, status: 200, data: payload.seated };
        },
    };
    const editor = storeMod.createProfileEditorStore({ transport });
    const screen = window.__h.need('editor-screen');
    window.__editorStore = editor;
    window.__left = 0;
    screen.addEventListener('navigate', () => { window.__left += 1; });
    screen.boot = {
        profileEditor: editor,
        capabilities: { machineLimits: () => adapters.r2MachineLimits(payload.capabilities) },
        logger: null,
    };
    editor.open(payload.seated);
    await screen.updateComplete;
}, { seated, capabilities: [{ id: 'machine' }] });

async function typeName(page, value) {
    await page.evalFn((sel, v) => {
        const host = window.__h.need(sel);
        const input = host.renderRoot.querySelector('input, textarea');
        input.value = v;
        input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
    }, NAME_FIELD, value);
    await page.settle(4);
}

async function saveNamed(page, name) {
    await mountEditor(page, { matrix: null, fields: 0 });
    await seat(page, bundled(editingProfile()));
    await page.settle(6);
    assert.equal(await selectPanel(page, 'settings'), 'settings');
    await typeName(page, name);
    await page.click(WEIGHT_UP);
    await page.settle(4);
    await page.click(EDITOR.save);
    await page.settle(8);
}

const notice = (page) => page.evalFn((s) => (window.__h.q(s)?.textContent ?? '').trim(), EDITOR.notice);
const sent = (page) => page.evalFn(() => window.__calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`));
const state = (page) => page.evalFn(() => {
    const s = window.__editorStore.get();
    return { save: s.save, id: s.record?.id ?? null, left: window.__left };
});
const nameInvalid = (page) => page.evalFn((s) => window.__h.need(s).hasAttribute('invalid'), NAME_FIELD);

describe('a bundled profile saved with no name', () => {
    for (const [label, name] of [['an empty name', ''], ['a name of only spaces', '   ']]) {
        test(`${label} sends nothing, says why and keeps the editor open`,
            () => browser.withPage({ geometry: GEOMETRY }, async (page) => {
                await saveNamed(page, name);
                assert.equal(await notice(page), 'A profile needs a name.');
                assert.deepEqual(await sent(page), []);
                assert.deepEqual(await state(page), { save: 'refused', id: 'profile:bundled', left: 0 });
                assert.equal(await nameInvalid(page), true);
                assert.match(await page.evalFn(
                    (s) => (window.__h.q(s)?.textContent ?? '').trim(), EDITOR.save,
                ), /^Save \(\d+\)$/, 'the changes are still there to save');
            }));
    }

    test('a name saves a new profile from the bundled one and the field is not marked',
        () => browser.withPage({ geometry: GEOMETRY }, async (page) => {
            await mountEditor(page, { matrix: null, fields: 0 });
            await seat(page, bundled(editingProfile()));
            await page.settle(6);
            assert.equal(await selectPanel(page, 'settings'), 'settings');
            assert.equal(await nameInvalid(page), false);
            await typeName(page, 'My copy');
            await page.click(WEIGHT_UP);
            await page.settle(4);
            await page.click(EDITOR.save);
            await page.settle(8);
            assert.deepEqual(await sent(page), ['POST /profiles']);
            assert.deepEqual(await state(page), { save: 'saved', id: 'profile:made', left: 1 });
        }));
});
