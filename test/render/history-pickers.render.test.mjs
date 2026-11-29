import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = [
    '/src/screens/history-screen.js',
    '/src/screens/history-flow-page.js',
    '/src/screens/history-data-page.js',
];

const SHOT_A = '5fc3f631-6b18-471b-9800-00d552dbbecb';
const SHOT_B = 'd5139a1f-c4ee-47e2-bb80-0cbf3e39b6a3';

const SCREEN_STAGE = `
<div id="stage" style="inline-size: 100%; block-size: 100dvh">
  <history-screen></history-screen>
</div>`;

const BOOT = `(async () => {
  const screen = document.querySelector('history-screen');
  const key = (route) => (route === '/shots'
    ? 'api__v1__shots~limit=20~offset=0~order=desc.json'
    : 'api__v1__shots__' + route.slice('/shots/'.length) + '.json');
  screen.boot = {
    transport: {
      request: async (route) => {
        const res = await fetch('/tools/rea-fixtures/' + key(route), { cache: 'no-store' });
        if (!res.ok) return { ok: false, status: 404, message: 'no recording of ' + route, data: null };
        return { ok: true, status: 200, data: await res.json(), notModified: false };
      },
    },
  };
  await screen.updateComplete;
  for (let i = 0; i < 40; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    if (screen.renderRoot.getElementById('select-a')?.options?.length) break;
  }
  await screen.updateComplete;
  return true;
})()`;

const HELPERS = `(() => {
  const screen = () => document.querySelector('history-screen');
  const settle = async () => {
    for (let i = 0; i < 3; i += 1) {
      await screen().updateComplete;
      await new Promise((r) => requestAnimationFrame(() => r()));
    }
  };
  const pick = async (id, value) => {
    const select = screen().renderRoot.getElementById(id);
    const native = select.renderRoot.querySelector('select');
    native.value = value;
    native.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    await settle();
  };
  const press = async (host) => {
    host.renderRoot.querySelector('button').click();
    await settle();
  };
  const shown = (id) => {
    const native = screen().renderRoot.getElementById(id)?.renderRoot.querySelector('select');
    return native ? native.selectedOptions[0]?.label ?? null : null;
  };
  const deepActive = () => {
    let el = document.activeElement;
    while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };
  const inView = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5
      && r.top >= -0.5 && r.bottom <= innerHeight + 0.5;
  };
  window.__p = { screen, settle, pick, press, shown, deepActive, inView };
  return true;
})()`;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`history pickers @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(SCREEN_STAGE, MODULES);
            await page.eval(BOOT);
            await page.eval(HELPERS);
            const result = await fn(page);
            assert.deepEqual(page.pageErrors, []);
            return result;
        });

        test('Clear A on the Data page empties the Shot A header and dropdown and keeps the focus on the page', () => mounted(async (page) => {
            const got = await page.evalFn(async (a) => {
                const { screen, settle, pick, press, shown, deepActive } = window.__p;
                await pick('select-a', a);
                const before = shown('select-a');
                screen().page = 'data';
                await settle();
                const data = screen().renderRoot.querySelector('history-data-page');
                await press(data.renderRoot.getElementById('clear-a'));
                await settle();
                await settle();
                return {
                    before,
                    shotA: screen().shotA,
                    after: shown('select-a'),
                    phase: data.renderRoot.getElementById('shot-a').textContent.trim(),
                    clearA: Boolean(data.renderRoot.getElementById('clear-a')),
                    focus: (() => {
                        const host = deepActive()?.getRootNode()?.host;
                        return host ? `${host.localName} ${host.dataset.pick} ${host.dataset.shot}` : null;
                    })(),
                };
            }, SHOT_A);
            assert.notEqual(got.before, 'No shot selected', 'the drive starts with a shot in A');
            assert.deepEqual({ ...got, before: undefined }, {
                before: undefined, shotA: '', after: 'No shot selected', phase: '', clearA: false,
                focus: `ui-pick-disc a ${SHOT_A}`,
            });
        }));

        test('End comparison shows beside Shot B when B is set, and clears B', () => mounted(async (page) => {
            const got = await page.evalFn(async (a, b) => {
                const { screen, settle, pick, press, deepActive, inView } = window.__p;
                await pick('select-a', a);
                await press(screen().renderRoot.getElementById('compare-open'));
                await pick('select-b', b);
                const end = screen().renderRoot.getElementById('compare-end');
                const seen = {
                    slot: end?.getAttribute('slot') ?? null,
                    text: end?.textContent.trim() ?? null,
                    visible: end ? inView(end) : false,
                };
                await press(end);
                await settle();
                const open = screen().renderRoot.getElementById('compare-open');
                return {
                    ...seen,
                    shotA: screen().shotA,
                    shotB: screen().shotB,
                    pickerB: Boolean(screen().renderRoot.getElementById('select-b')),
                    endGone: !screen().renderRoot.getElementById('compare-end'),
                    focusOnCompare: Boolean(open) && open.renderRoot.contains(deepActive()),
                };
            }, SHOT_A, SHOT_B);
            assert.deepEqual(got, {
                slot: 'end', text: 'End comparison', visible: true,
                shotA: SHOT_A, shotB: '', pickerB: false, endGone: true, focusOnCompare: true,
            });
        }));

        test('the Data page column reads Shot selection and the clear actions show', () => mounted(async (page) => {
            const got = await page.evalFn(async (a, b) => {
                const { screen, settle, pick, press, inView } = window.__p;
                await pick('select-a', a);
                await press(screen().renderRoot.getElementById('compare-open'));
                await pick('select-b', b);
                screen().page = 'data';
                await settle();
                const data = screen().renderRoot.querySelector('history-data-page');
                const grid = data.renderRoot.getElementById('shot-list');
                const headers = [...grid.renderRoot.querySelectorAll('[role="columnheader"]')]
                    .map((el) => el.textContent.trim());
                const clear = (slot) => {
                    const el = data.renderRoot.getElementById(`clear-${slot}`);
                    return el ? { text: el.textContent.trim(), visible: inView(el) } : null;
                };
                return { headers, a: clear('a'), b: clear('b') };
            }, SHOT_A, SHOT_B);
            assert.ok(got.headers.includes('Shot selection'), `headers: ${got.headers.join(', ')}`);
            assert.ok(!got.headers.includes('Charts'));
            assert.deepEqual(got.a, { text: 'Clear A', visible: true });
            assert.deepEqual(got.b, { text: 'Clear B', visible: true });
        }));

        test('the Hydraulics tab and the whole band fit with a comparison open', () => mounted(async (page) => {
            const got = await page.evalFn(async (a, b) => {
                const { screen, pick, press, inView } = window.__p;
                await pick('select-a', a);
                await press(screen().renderRoot.getElementById('compare-open'));
                await pick('select-b', b);
                const root = screen().renderRoot;
                const bar = root.getElementById('tabs');
                const find = (node, text) => {
                    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
                    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
                        if (t.textContent.trim() === text) return t;
                    }
                    for (const el of node.querySelectorAll('*')) {
                        if (el.shadowRoot) {
                            const hit = find(el.shadowRoot, text);
                            if (hit) return hit;
                        }
                    }
                    return null;
                };
                const word = find(bar.renderRoot, 'Hydraulics');
                if (!word) return { word: false };
                const range = document.createRange();
                range.selectNodeContents(word);
                const text = range.getBoundingClientRect();
                let holder = word.parentElement;
                while (holder && getComputedStyle(holder).display === 'contents') holder = holder.parentElement;
                const box = holder.getBoundingClientRect();
                const band = root.getElementById('band');
                const parts = [...root.querySelectorAll('[slot]')]
                    .filter((el) => el.parentElement === band)
                    .filter((el) => !inView(el)).map((el) => el.id || el.tagName);
                return {
                    word: true,
                    lines: range.getClientRects().length,
                    inside: text.left >= box.left - 0.5 && text.right <= box.right + 0.5,
                    clipped: holder.scrollWidth > holder.clientWidth + 1,
                    bandOverflow: band.scrollWidth > band.clientWidth + 1,
                    offscreen: parts,
                };
            }, SHOT_A, SHOT_B);
            assert.deepEqual(got, {
                word: true, lines: 1, inside: true, clipped: false, bandOverflow: false, offscreen: [],
            });
        }));
    });
}
