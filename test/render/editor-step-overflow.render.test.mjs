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

const cue = (page) => page.evalFn(async () => {
    const screen = document.querySelector('editor-screen');
    await screen.updateComplete;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await screen.updateComplete;
    const root = screen.shadowRoot;
    const matrix = root.getElementById('matrix');
    const button = root.getElementById('more-steps');
    const m = matrix.getBoundingClientRect();
    const b = button?.getBoundingClientRect() ?? null;
    let top = null;
    if (b) {
        const hit = root.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        top = hit === button || button.contains(hit);
    }
    return {
        shown: Boolean(b && b.width > 0 && b.height > 0),
        text: button?.textContent.replace(/\s+/g, ' ').trim() ?? null,
        box: b ? { w: b.width, h: b.height, right: b.right, left: b.left } : null,
        matrix: { right: m.right, left: m.left },
        top,
        flag: matrix.hasAttribute('overflow-end'),
        scrollLeft: matrix.scrollLeft,
        room: matrix.scrollWidth - matrix.clientWidth,
    };
});

test('at 1280x800 the step matrix shows a cue while steps are cut off at the right', async (t) => {
    await withSeated(4, async (page) => {
        await t.test('four steps overflow and the More steps button shows over the right edge', async () => {
            const seen = await cue(page);
            assert.ok(seen.room > 0, `the matrix is cut off by ${seen.room} px`);
            assert.equal(seen.flag, true);
            assert.equal(seen.shown, true, 'the cue shows');
            assert.equal(seen.text, 'More steps');
            assert.ok(seen.box.h >= 47.5 && seen.box.w >= 47.5, `cue ${seen.box.w}x${seen.box.h}`);
            assert.ok(seen.box.right <= seen.matrix.right + 0.5 && seen.box.right >= seen.matrix.right - 24,
                'the cue is at the right edge of the matrix');
            assert.equal(seen.top, true, 'nothing paints over the cue');
        });

        await t.test('a press scrolls the matrix to the right', async () => {
            const before = await cue(page);
            await page.click('editor-screen >>> #more-steps');
            await page.evalFn(() => new Promise((r) => setTimeout(r, 700)));
            const after = await cue(page);
            assert.ok(after.scrollLeft > before.scrollLeft + 100, `scrollLeft ${before.scrollLeft} -> ${after.scrollLeft}`);
        });

        await t.test('the cue stays while steps are cut off, hides at the end and comes back', async () => {
            const scroll = (left) => page.evalFn(async (x) => {
                const m = document.querySelector('editor-screen').shadowRoot.getElementById('matrix');
                m.scrollLeft = x;
                m.dispatchEvent(new Event('scroll'));
                await new Promise((r) => setTimeout(r, 100));
            }, left);
            await scroll(1);
            assert.equal((await cue(page)).shown, true);
            await scroll(100000);
            const end = await cue(page);
            assert.equal(end.flag, false);
            assert.equal(end.shown, false, 'no cue when the last step shows');
            await scroll(0);
            assert.equal((await cue(page)).shown, true, 'the cue is persistent, not a one-time hint');
        });
    });
});

test('at 1280x800 one step fits and no cue shows', async () => {
    await withSeated(1, async (page) => {
        const seen = await cue(page);
        assert.ok(seen.room <= 1);
        assert.equal(seen.flag, false);
        assert.equal(seen.shown, false);
    });
});

test('the step keys and the Probe row carry visible words', async (t) => {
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
            const note = probe.querySelector('.rail-note');
            const noteBox = note?.getBoundingClientRect() ?? null;
            const probeBox = probe.getBoundingClientRect();
            return {
                keys,
                note: note?.textContent.trim() ?? null,
                noteShown: noteBox ? noteBox.height > 0 && noteBox.bottom <= probeBox.bottom + 0.5 : false,
                label: probe.querySelector('.rail-label').textContent.trim(),
            };
        });
        const seen = await read();

        await t.test('each step key shows its word under the glyph, uncut, and keeps its full name', async () => {
            assert.deepEqual(seen.keys.map((k) => k.word), seen.keys.map((k) => STEP_ACTION_CAPTIONS[k.action]));
            assert.deepEqual(seen.keys.map((k) => k.word), ['Left', 'Delete', 'Insert', 'Duplicate', 'Right']);
            for (const key of seen.keys) {
                assert.equal(key.shown, true, key.action);
                assert.equal(key.cut, false, `${key.action} word is cut`);
                assert.equal(key.inside, true, `${key.action} word is inside the key`);
                assert.ok(key.height >= 47.5, `${key.action} key height ${key.height}`);
            }
            assert.deepEqual(seen.keys.map((k) => k.label),
                ['Move step left', 'Delete step', 'Insert step after', 'Duplicate step', 'Move step right']);
        });

        await t.test('the Probe row says which temperature each probe reads', async () => {
            assert.equal(seen.label, 'Probe');
            assert.equal(seen.note, 'Coffee: basket. Water: mix.');
            assert.equal(seen.noteShown, true);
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
        assert.equal(seen.exists, true, JSON.stringify(seen));
        assert.equal(seen.word, 'Versions');
        assert.equal(seen.label, 'Previous versions');
        assert.equal(seen.wordShown, true);
        assert.equal(seen.cut, false);
        assert.equal(seen.iconAboveWord, true, JSON.stringify(seen));
        assert.equal(seen.inside, true, JSON.stringify(seen));
        assert.ok(seen.height >= 47.5, `button height ${seen.height}`);
    }, { versions: true });
});
