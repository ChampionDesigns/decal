import { test } from 'node:test';
import assert from 'node:assert/strict';

import { launch } from '../harness/index.js';
import { TABLET } from '../harness/geometry.js';
import { editingProfile, matrixStep, mountEditor, seatProfile } from '../harness/editor.js';
import { STEP_ACTION_CAPTIONS } from '../../src/lib/step-matrix-rows.js';

const steps = (n) => Array.from({ length: n }, (_, i) => matrixStep({ name: `Step ${i + 1}` }));

async function withSeated(count, fn, { versions = false } = {}) {
    const browser = await launch();
    const page = await browser.newPage({ geometry: TABLET });
    try {
        await mountEditor(page, { matrix: null, fields: 0 });
        await seatProfile(page, { profile: editingProfile(steps(count)), versions });
        await fn(page);
        assert.deepEqual(page.pageErrors, []);
    } finally {
        await browser.close();
    }
}

const look = (page) => page.evalFn(async () => {
    const screen = document.querySelector('editor-screen');
    await screen.updateComplete;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await screen.updateComplete;
    const root = screen.shadowRoot;
    const matrix = root.getElementById('matrix');
    const heads = [...matrix.shadowRoot.querySelectorAll('[data-cell^="head-"]')];
    const last = heads.at(-1)?.getBoundingClientRect() ?? null;
    const m = matrix.getBoundingClientRect();
    return {
        button: root.querySelector('#steps button') !== null,
        flag: matrix.hasAttribute('overflow-end'),
        scrollLeft: matrix.scrollLeft,
        room: matrix.scrollWidth - matrix.clientWidth,
        lastInside: Boolean(last && last.right <= m.right + 0.5 && last.left >= m.left - 0.5),
    };
});

test('at 1280x800 the step matrix scrolls sideways with no button over its right edge', async (t) => {
    await withSeated(4, async (page) => {
        await t.test('four steps overflow and no button shows over the matrix', async () => {
            const before = await look(page);
            assert.ok(before.room > 0, `the matrix is cut off by ${before.room} px`);
            assert.equal(before.button, false);
            assert.equal(before.flag, false);
        });

        await t.test('the matrix scrolls to the last step', async () => {
            await page.evalFn(async () => {
                const m = document.querySelector('editor-screen').shadowRoot.getElementById('matrix');
                m.scrollLeft = 100000;
                await new Promise((r) => setTimeout(r, 100));
            });
            const end = await look(page);
            assert.ok(Math.abs(end.scrollLeft - end.room) <= 1, `scrollLeft ${end.scrollLeft} of ${end.room}`);
            assert.equal(end.lastInside, true, 'the last step shows in full');
            assert.equal(end.button, false);
        });
    });
});

test('the step keys carry visible words and the Probe row has no note', async (t) => {
    await withSeated(2, async (page) => {
        const read = () => page.evalFn(() => {
            const matrix = document.querySelector('editor-screen').shadowRoot.getElementById('matrix');
            const rail = matrix.shadowRoot.querySelector('[data-cell="actions-0"] ui-action-key-rail');
            const keys = [...rail.shadowRoot.querySelectorAll('ui-button')].map((key) => {
                const caption = key.querySelector('.caption');
                const box = caption?.getBoundingClientRect() ?? null;
                const keyBox = key.getBoundingClientRect();
                return {
                    action: key.dataset.action,
                    word: caption?.textContent.trim() ?? null,
                    cut: caption ? caption.scrollWidth > caption.clientWidth + 0.5 : null,
                    inside: box ? box.left >= keyBox.left - 0.5 && box.right <= keyBox.right + 0.5
                        && box.bottom <= keyBox.bottom + 0.5 : false,
                    shown: box ? box.width > 0 && box.height > 0 : false,
                    label: key.label,
                    height: keyBox.height,
                };
            });
            const probe = matrix.shadowRoot.querySelector('[data-rail="probe"]');
            const extra = [...probe.children].filter((child) => !child.classList.contains('rail-label'));
            return {
                keys,
                note: extra.length ? extra.map((child) => child.textContent.trim()).join(' ') : null,
                label: probe.querySelector('.rail-label').textContent.trim(),
            };
        });
        const seen = await read();
        const scale = await page.fitScale();

        await t.test('each step key shows its word under the glyph, uncut, and keeps its full name', async () => {
            assert.deepEqual(seen.keys.map((k) => k.word), seen.keys.map((k) => STEP_ACTION_CAPTIONS[k.action]));
            assert.deepEqual(seen.keys.map((k) => k.word), ['Left', 'Delete', 'Insert', 'Duplicate', 'Right']);
            for (const key of seen.keys) {
                assert.equal(key.shown, true, key.action);
                assert.equal(key.cut, false, `${key.action} word is cut`);
                assert.equal(key.inside, true, `${key.action} word is inside the key`);
                assert.ok(key.height / scale >= 47.5, `${key.action} key height ${key.height / scale}`);
            }
            assert.deepEqual(seen.keys.map((k) => k.label),
                ['Move step left', 'Delete step', 'Insert step after', 'Duplicate step', 'Move step right']);
        });

        await t.test('the Probe row shows its label only', async () => {
            assert.equal(seen.label, 'Probe');
            assert.equal(seen.note, null);
        });
    });
});

test('the versions button shows the word Versions under its icon, inside the button', async () => {
    await withSeated(1, async (page) => {
        const seen = await page.evalFn(async () => {
            const screen = document.querySelector('editor-screen');
            await screen.updateComplete;
            const button = screen.shadowRoot.getElementById('versions-open');
            const word = button?.querySelector('.versions-word') ?? null;
            const icon = button?.querySelector('svg') ?? null;
            const w = word?.getBoundingClientRect() ?? null;
            const i = icon?.getBoundingClientRect() ?? null;
            const b = button?.getBoundingClientRect() ?? null;
            return {
                exists: Boolean(button),
                word: word?.textContent.trim() ?? null,
                label: button?.label ?? null,
                wordShown: Boolean(w && w.width > 0 && w.height > 0),
                cut: word ? word.scrollWidth > word.clientWidth + 0.5 : null,
                iconAboveWord: Boolean(i && w && i.bottom <= w.top + 0.5),
                inside: Boolean(b && w && w.left >= b.left - 0.5 && w.right <= b.right + 0.5),
                height: b?.height ?? 0,
            };
        });
        const scale = await page.fitScale();
        assert.equal(seen.exists, true, JSON.stringify(seen));
        assert.equal(seen.word, 'Versions');
        assert.equal(seen.label, 'Previous versions');
        assert.equal(seen.wordShown, true);
        assert.equal(seen.cut, false);
        assert.equal(seen.iconAboveWord, true, JSON.stringify(seen));
        assert.equal(seen.inside, true, JSON.stringify(seen));
        assert.ok(seen.height / scale >= 47.5, `button height ${seen.height / scale}`);
    }, { versions: true });
});
