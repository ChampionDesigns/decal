import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { EDITOR, mountEditor, editingProfile, selectPanel } from '../harness/editor.js';

const GEOMETRY = GATE_A_GEOMETRIES[0];
const WEIGHT_UP = 'editor-screen >>> #field-target-weight >>> #increment';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const record = (profile) => ({
    id: 'profile:mine',
    profile,
    parentId: null,
    metadata: null,
    visibility: 'visible',
    isDefault: false,
    metadataHash: 'meta-0',
    compoundHash: 'compound-0',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
});

const seat = (page, seated, visibility) => page.evalFn(async (payload) => {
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
                return {
                    ok: true,
                    status: 201,
                    data: {
                        ...payload.seated,
                        id: 'profile:theirs',
                        visibility: payload.visibility,
                        profile: { ...call.body.profile, title: 'Theirs', notes: 'Their notes' },
                    },
                };
            }
            if (call.method === 'GET' && call.path.endsWith('/lineage')) {
                return { ok: true, status: 200, data: [payload.seated] };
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
}, { seated, visibility, capabilities: [{ id: 'machine' }] });

async function saveOver(page, visibility) {
    await mountEditor(page, { matrix: null, fields: 0 });
    await seat(page, record(editingProfile()), visibility);
    await page.settle(6);
    assert.equal(await selectPanel(page, 'settings'), 'settings');
    await page.click(WEIGHT_UP);
    await page.settle(4);
    await page.click(EDITOR.save);
    await page.settle(8);
}

const notice = (page) => page.evalFn((s) => (window.__h.q(s)?.textContent ?? '').trim(), EDITOR.notice);
const writes = (page) => page.evalFn(
    () => window.__calls.filter((c) => c.method === 'PUT' || c.method === 'DELETE').map((c) => c.path),
);
const state = (page) => page.evalFn(() => {
    const s = window.__editorStore.get();
    return { save: s.save, id: s.record?.id ?? null, left: window.__left };
});

describe('a save that matches another profile', () => {
    test('names the visible profile, writes nothing and keeps the editor open',
        () => browser.withPage({ geometry: GEOMETRY }, async (page) => {
            await saveOver(page, 'visible');
            assert.equal(await notice(page), 'Not saved. These settings match Theirs.');
            assert.deepEqual(await writes(page), []);
            assert.deepEqual(await state(page), { save: 'matched', id: 'profile:mine', left: 0 });
            assert.equal(await page.evalFn(
                (s) => (window.__h.q(s)?.textContent ?? '').trim(), EDITOR.save,
            ), 'Save (1)', 'the change is still there to save');
        }));

    test('says when the profile it matches is hidden',
        () => browser.withPage({ geometry: GEOMETRY }, async (page) => {
            await saveOver(page, 'hidden');
            assert.equal(await notice(page), 'Not saved. These settings match the hidden profile Theirs.');
            assert.deepEqual(await writes(page), []);
        }));
});
