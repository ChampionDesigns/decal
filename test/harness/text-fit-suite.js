import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { launch, BENCH, DESKTOP, C1, FLOOR, REPO_ROOT } from './index.js';
import { auditTextFit } from './text-fit.js';
import { allLeaves, categoryOf } from '../../src/lib/settings-nav.js';
import { HISTORY_PAGES } from '../../src/lib/history-viewer.js';
import { DEFAULT_LANGUAGE, HELD_BACK_LANGUAGES } from '../../src/lib/i18n.js';

export const FIT_GEOMETRIES = Object.freeze([BENCH, DESKTOP, C1, FLOOR]);
export const SHEET_GEOMETRIES = Object.freeze([C1, FLOOR]);

export const ALLOWED_CUTS = Object.freeze([
    {
        where: /settings-bespoke-leaf#bespoke > section#plugin-list > span\.ui-caption\.plugin-blurb$/,
        reason: 'a plugin describes itself in its own manifest text; the list shows two lines of it and the plugin page shows all of it',
    },
]);

export const EMPTY_OVERLAYS = Object.freeze([
    {
        where: /^app-root > live-screen > ui-menu#hold-menu \| $/,
        reason: 'the hold menu has items only after a long press; the hold steps of the live screen open it with each kind of item',
    },
]);

const SHELL = ['/test/fixtures/app-shell-fixture.js', '/test/fixtures/probe-screen.js'];
const OVERLAY_TAGS = ['ui-dialog', 'ui-menu', 'ui-sheet'];
const READY_FRAME = {
    devices: [],
    scanning: false,
    machine: { id: 'machine', name: 'DE1' },
    connectionStatus: {
        phase: 'ready', phaseKnown: true, foundMachines: [], foundScales: [], pendingAmbiguity: null, error: null,
    },
};
const AUDIT = `(${auditTextFit.toString()})`;

export function isAllowed(finding) {
    if (finding.kind !== 'ellipsis') return null;
    return ALLOWED_CUTS.find((entry) => entry.where.test(finding.where)) ?? null;
}

export function isAllowedEmpty(overlay) {
    return EMPTY_OVERLAYS.find((entry) => entry.where.test(overlay)) ?? null;
}

export async function loadCatalog(code) {
    const file = path.join(REPO_ROOT, 'i18n', `${code}.json`);
    const raw = JSON.parse(await fs.readFile(file, 'utf8'));
    const strings = raw.strings ?? raw;
    const byText = new Map();
    for (const [key, value] of Object.entries(strings)) {
        if (typeof value !== 'string') continue;
        const text = value.replace(/\s+/g, ' ').trim();
        if (!byText.has(text)) byText.set(text, key);
    }
    return byText;
}

const patterns = new WeakMap();

function templatesOf(catalog) {
    if (!patterns.has(catalog)) {
        const list = [];
        for (const [value, key] of catalog) {
            if (!/\{\w+\}/.test(value)) continue;
            const source = value.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+?');
            list.push({ pattern: new RegExp(`^${source}$`, 's'), key });
        }
        patterns.set(catalog, list);
    }
    return patterns.get(catalog);
}

export function keyFor(catalog, text) {
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return null;
    if (catalog.has(clean)) return catalog.get(clean);
    return templatesOf(catalog).find((entry) => entry.pattern.test(clean))?.key ?? null;
}

async function waitFor(page, fn, arg, timeoutMs = 8000) {
    return page.evalFn(async (source, value, limit) => {
        const check = new Function('value', `return (${source})(value);`);
        const started = performance.now();
        while (performance.now() - started < limit) {
            if (check(value)) return true;
            await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
    }, fn.toString(), arg, timeoutMs);
}

export async function mountApp(page, code) {
    await page.mount('', SHELL);
    await page.evalFn(() => {
        const root = document.documentElement.style;
        for (const token of ['--ui-dur-fast', '--ui-dur', '--ui-dur-slow']) root.setProperty(token, '1ms');
    });
    await page.evalFn((saved) => window.__shell.mount({
        backends: {
            local: { kind: 'memory', get: (key) => (key.endsWith('language') ? saved : undefined), set() {}, remove() {} },
        },
    }), code);
    const heldBack = HELD_BACK_LANGUAGES.find((entry) => entry.code === code);
    const opened = heldBack ? DEFAULT_LANGUAGE : code;
    const languageSet = await waitFor(page, (want) => document.documentElement.lang.toLowerCase() === want, opened);
    assert.ok(languageSet, `the document language did not become ${opened}`);
    if (heldBack) await showHeldBack(page, heldBack);
    const live = await waitFor(page, () => Boolean(document.querySelector('app-root')?.shadowRoot?.querySelector('live-screen')));
    assert.ok(live, 'the live screen did not open');
    await page.evalFn((frame) => {
        window.__shell.pushDevicesFrame(frame);
        window.__shell.pushMachineFrame('idle');
        window.__shell.pushDisplayFrame();
    }, READY_FRAME);
    const connected = await waitFor(page, () => {
        const all = [];
        const walk = (root) => {
            for (const el of root.querySelectorAll('*')) {
                all.push(el);
                if (el.shadowRoot) walk(el.shadowRoot);
            }
        };
        walk(document);
        const connection = all.find((el) => el.localName === 'live-connection');
        if (!connection || connection.getAttribute('surface') !== 'ready') return false;
        return !all.some((el) => el.localName === 'ui-alert-banner' && el.checkVisibility({ opacityProperty: true }));
    }, null, 10000);
    assert.ok(connected, 'the live screen still shows the connection banner');
    await page.settle(6);
}

async function showHeldBack(page, { code, dir }) {
    const shown = await page.evalFn(async (language, direction) => {
        const { translations } = await import('src/lib/i18n.js');
        const response = await fetch(`/i18n/${language}.json`);
        const { strings } = await response.json();
        translations.set(language, strings);
        document.documentElement.lang = language;
        document.documentElement.dir = direction;
        return translations.language === language && Object.keys(strings).length > 0;
    }, code, dir);
    assert.ok(shown, `the ${code} strings were not installed`);
}

const screenOf = (tag) => `document.querySelector('app-root').shadowRoot.querySelector('${tag}')`;

async function setOn(page, tag, props) {
    await page.eval(`(async () => {
        const screen = ${screenOf(tag)};
        Object.assign(screen, ${JSON.stringify(props)});
        await screen.updateComplete;
        return true;
    })()`);
    await page.settle(6);
}

async function setDeep(page, tag, props) {
    const set = await page.evalFn(async (name, values) => {
        const find = (root) => {
            for (const el of root.querySelectorAll('*')) {
                if (el.localName === name) return el;
                const inner = el.shadowRoot && find(el.shadowRoot);
                if (inner) return inner;
            }
            return null;
        };
        const el = find(document);
        if (!el) return false;
        window.__fitSaved = window.__fitSaved ?? new Map();
        if (!window.__fitSaved.has(name)) {
            window.__fitSaved.set(name, Object.fromEntries(Object.keys(values).map((key) => [key, el[key]])));
        }
        Object.assign(el, values);
        await el.updateComplete;
        return true;
    }, tag, props);
    assert.ok(set, `no ${tag} to set`);
    await page.settle(6);
}

async function restoreDeep(page, tag) {
    await page.evalFn(async (name) => {
        const saved = window.__fitSaved?.get(name);
        if (!saved) return;
        window.__fitSaved.delete(name);
        const find = (root) => {
            for (const el of root.querySelectorAll('*')) {
                if (el.localName === name) return el;
                const inner = el.shadowRoot && find(el.shadowRoot);
                if (inner) return inner;
            }
            return null;
        };
        const el = find(document);
        if (!el) return;
        Object.assign(el, saved);
        await el.updateComplete;
    }, tag);
    await page.settle(6);
}

const stateStep = (name, tag, props, scope) => ({
    name,
    scope,
    enter: (page) => setDeep(page, tag, props),
    leave: (page) => restoreDeep(page, tag),
});

const LIVE_READINGS = { pressure: 10.6, flow: 8.4, weight: 456.7, group: 95.5, steam: 158.2, milk: 65.5 };

const HOLD_STEPS = Object.freeze(['live/hold favourite', 'live/hold empty favourite', 'live/hold preset']);

const anchorShown = (page, selector) => page.evalFn((target) => {
    const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen');
    return Boolean(live.renderRoot.querySelector(target)?.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
}, selector);

const holdStep = (name, hold, anchor) => ({
    name,
    anchorShown: (page) => anchorShown(page, anchor),
    enter: async (page) => {
        await setDeep(page, 'live-screen', { _hold: hold });
        const anchored = await page.evalFn(async (selector) => {
            const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen');
            const menu = live.renderRoot.getElementById('hold-menu');
            const target = live.renderRoot.querySelector(selector);
            if (!menu || !target || !target.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
            menu.anchorElement = target;
            await menu.updateComplete;
            return menu.items.length > 0;
        }, anchor);
        assert.ok(anchored, `the hold menu for ${name} has no shown anchor or no items`);
    },
    leave: async (page) => {
        await page.evalFn(() => {
            const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen');
            const menu = live.renderRoot.getElementById('hold-menu');
            if (menu) menu.anchorElement = null;
        });
        await restoreDeep(page, 'live-screen');
    },
});

async function goto(page, id) {
    await page.evalFn((route) => window.__shell.goto(route), id);
    const shown = await waitFor(page, (tag) => Boolean(document.querySelector('app-root')?.shadowRoot?.querySelector(tag)), `${id}-screen`);
    assert.ok(shown, `the ${id} screen did not open`);
    await page.settle(8);
}

export async function walkPlan(page) {
    const editorTabs = await page.evalFn(async () => (await import('/src/screens/editor-screen.js')).EDITOR_TABS.map((tab) => tab.value));
    const plan = [];
    plan.push({ name: 'live', enter: async () => {} });
    plan.push({ name: 'live/expanded chart', scope: ['live-expanded-chart'], enter: (page) => setOn(page, 'live-screen', { _expanded: true }), leave: (page) => setOn(page, 'live-screen', { _expanded: false }) });
    plan.push(stateStep('live/readings', 'live-screen', { readings: LIVE_READINGS, shotId: 'fit-shot', rating: 4 }));
    plan.push(holdStep(HOLD_STEPS[0], { kind: 'favourite', slot: 0, value: null, filled: true }, 'ui-favourites-bank'));
    plan.push(holdStep(HOLD_STEPS[1], { kind: 'favourite', slot: 1, value: null, filled: false }, 'ui-favourites-bank'));
    plan.push(holdStep(HOLD_STEPS[2], { kind: 'preset', key: 'drinkWeight', index: 1, value: 40 }, 'ui-preset-bank[data-key="drinkWeight"]'));
    plan.push({
        name: 'live/rating',
        scope: ['ui-dialog'],
        enter: async (page) => {
            await page.evalFn(async () => {
                const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen');
                Object.defineProperty(live, 'shotId', { configurable: true, get: () => 'fit-shot', set() {} });
                live._ratingOpen = true;
                live.requestUpdate();
                await live.updateComplete;
            });
            await page.settle(4);
            await setDeep(page, 'ui-rating-control', { open: true });
        },
        leave: async (page) => {
            await restoreDeep(page, 'ui-rating-control');
            await page.evalFn(async () => {
                const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen');
                delete live.shotId;
                live._ratingOpen = false;
                live.requestUpdate();
                await live.updateComplete;
            });
            await page.settle(4);
        },
    });
    plan.push(stateStep('live/weather', 'live-screen', { _weatherOpen: true }, ['weather-modal']));
    plan.push(stateStep('live/notes', 'live-screen', { _notes: true }, ['ui-dialog']));
    plan.push(stateStep('live/beans', 'live-screen', { _beansUrl: 'about:blank' }, ['ui-dialog']));
    plan.push(stateStep('live/steam guard', 'ui-steam-guard', { open: true }, ['ui-steam-guard']));
    plan.push({
        name: 'live/machine error',
        scope: ['ui-alert-banner'],
        enter: async (page) => {
            await page.evalFn(() => window.__shell.pushMachineFrame('error', 'errorNoAC'));
            const shown = await waitFor(page, () => {
                const live = document.querySelector('app-root').shadowRoot.querySelector('live-screen');
                const banner = live?.shadowRoot.querySelector('#machine-notice[data-code="217"]');
                return Boolean(banner?.checkVisibility());
            });
            assert.ok(shown, 'the machine error banner did not show');
            await page.settle(6);
        },
        leave: async (page) => {
            await page.evalFn(() => window.__shell.pushMachineFrame('idle'));
            await page.settle(6);
        },
    });
    plan.push({
        name: 'screensaver',
        scope: ['ui-screensaver'],
        enter: async (page) => {
            await page.evalFn(() => window.__shell.pushMachineFrame('sleeping'));
            await setDeep(page, 'ui-screensaver', { clock: true });
        },
        leave: async (page) => {
            await restoreDeep(page, 'ui-screensaver');
            await page.evalFn(() => window.__shell.pushMachineFrame('idle'));
            await page.settle(6);
        },
    });
    plan.push({ name: 'selector', enter: (page) => goto(page, 'selector') });
    plan.push({
        name: 'selector/notice',
        scope: ['ui-toast'],
        enter: (page) => page.evalFn(async () => {
            const screen = document.querySelector('app-root').shadowRoot.querySelector('selector-screen');
            const toast = screen.shadowRoot.querySelector('ui-toast');
            const { t } = await import('/src/lib/i18n.js');
            toast.show(t('The machine has not been given this profile yet'), { tone: 'warn', duration: 600000 });
            await new Promise((resolve) => setTimeout(resolve, 400));
        }),
        leave: (page) => page.evalFn(() => {
            const screen = document.querySelector('app-root').shadowRoot.querySelector('selector-screen');
            const toast = screen.shadowRoot.querySelector('ui-toast');
            for (const notice of [...toast.children]) {
                if (!toast.dismiss(notice)) notice.remove();
            }
        }),
    });
    plan.push({ name: 'settings', enter: (page) => goto(page, 'settings') });
    for (const leaf of allLeaves()) {
        plan.push({
            name: `settings/${leaf.id}`,
            enter: (page) => setOn(page, 'settings-screen', { categoryId: categoryOf(leaf.id).id, leafId: leaf.id }),
        });
    }
    plan.push({
        name: 'settings/accessories-usb-charger/time',
        scope: ['ui-dialog'],
        enter: async (page) => {
            await setOn(page, 'settings-screen', { categoryId: categoryOf('accessories-usb-charger').id, leafId: 'accessories-usb-charger' });
            await setDeep(page, 'settings-bespoke-leaf', { _nightEdit: 'sleep' });
        },
        leave: (page) => restoreDeep(page, 'settings-bespoke-leaf'),
    });
    plan.push({
        name: 'settings/extensions-plugins/plugin settings',
        scope: ['ui-dialog'],
        enter: async (page) => {
            await setOn(page, 'settings-screen', { categoryId: categoryOf('extensions-plugins').id, leafId: 'extensions-plugins' });
            const id = await page.evalFn(() => {
                const find = (root) => {
                    for (const el of root.querySelectorAll('*')) {
                        if (el.localName === 'settings-bespoke-leaf') return el;
                        const inner = el.shadowRoot && find(el.shadowRoot);
                        if (inner) return inner;
                    }
                    return null;
                };
                const list = find(document)?.deps?.plugins?.get?.()?.plugins ?? [];
                return list[0]?.id ?? null;
            });
            assert.ok(id, 'the plugin list is empty, so no plugin settings dialog can open');
            await setDeep(page, 'settings-bespoke-leaf', { _pluginSettingsFor: id });
        },
        leave: (page) => restoreDeep(page, 'settings-bespoke-leaf'),
    });
    plan.push({ name: 'history', enter: (page) => goto(page, 'history') });
    for (const { value } of HISTORY_PAGES) {
        plan.push({ name: `history/${value}`, enter: (page) => setOn(page, 'history-screen', { page: value }) });
    }
    plan.push({ name: 'history/compare', enter: (page) => setOn(page, 'history-screen', { page: 'flow', comparing: true }) });
    plan.push({
        name: 'editor',
        enter: async (page) => {
            await page.evalFn(() => {
                const app = document.querySelector('app-root');
                const record = app.boot.library.get().records?.[0];
                if (!record) throw new Error('the recorded library has no profile to edit');
                app.boot.profileEditor.open(record);
            });
            await goto(page, 'editor');
        },
    });
    for (const value of editorTabs) {
        plan.push({ name: `editor/${value}`, enter: (page) => setOn(page, 'editor-screen', { tab: value }) });
    }
    return plan;
}

async function findOverlays(page) {
    return page.evalFn((tags) => {
        const out = [];
        const walk = (root) => {
            for (const el of root.querySelectorAll('*')) {
                if (tags.includes(el.localName) && !el.open && !el.disabled) out.push(el);
                if (el.shadowRoot) walk(el.shadowRoot);
            }
        };
        walk(document);
        window.__fitOverlays = out;
        const parent = (n) => n.assignedSlot ?? (n.parentNode?.nodeType === 11 ? n.parentNode.host : n.parentNode);
        return out.map((el) => {
            const parts = [];
            for (let n = el; n && n.nodeType === 1; n = parent(n)) {
                if (n.shadowRoot || n === el) parts.push(n.localName + (n.id && !/[:\d]/.test(n.id) ? `#${n.id}` : ''));
                if (n.localName === 'app-root') break;
            }
            const words = [];
            const gather = (node) => {
                if (node.nodeType === 3) { if (node.data.trim()) words.push(node.data.trim()); return; }
                if (node.shadowRoot) for (const child of node.shadowRoot.childNodes) gather(child);
                for (const child of node.childNodes) gather(child);
            };
            gather(el);
            if (Array.isArray(el.items)) {
                for (const item of el.items) if (item?.label) words.push(String(item.label));
            }
            return `${parts.reverse().join(' > ')} | ${words.join(' ').replace(/\s+/g, ' ').slice(0, 300)}`;
        }).map((name, index, all) => {
            const repeat = all.slice(0, index).filter((other) => other === name).length;
            return repeat ? `${name} (${repeat + 1})` : name;
        });
    }, OVERLAY_TAGS);
}

async function setOverlay(page, index, open) {
    return page.evalFn(async (i, wanted) => {
        const el = window.__fitOverlays[i];
        if (!el?.isConnected) return false;
        if (wanted) el.show(); else el.hide();
        await el.updateComplete;
        return el.open === wanted;
    }, index, open);
}

async function overlayShown(page, index) {
    return page.evalFn((i) => {
        const el = window.__fitOverlays[i];
        const parent = (n) => n.assignedSlot ?? (n.parentNode?.nodeType === 11 ? n.parentNode.host : n.parentNode);
        if (!el?.isConnected) return false;
        if (getComputedStyle(el).visibility === 'hidden') return false;
        for (let n = el; n && n.nodeType === 1; n = parent(n)) {
            const style = getComputedStyle(n);
            if (style.display === 'none' || style.contentVisibility === 'hidden' || style.opacity === '0') return false;
            const up = n.parentNode;
            if (!n.assignedSlot && up?.nodeType === 1 && up.shadowRoot) return false;
        }
        return true;
    }, index);
}

function audit(page, options) {
    return page.eval(`${AUDIT}(${options})`);
}

export async function walkApp(page, { geometries = FIT_GEOMETRIES, onResult, shoot = null }) {
    const overlaysMeasured = new Set();
    const plan = await walkPlan(page);
    for (const step of plan) {
        await step.enter(page);
        const names = await findOverlays(page);
        const fresh = [];
        names.forEach((name, index) => {
            if (overlaysMeasured.has(name)) return;
            fresh.push({ name, index, measured: true });
        });
        for (const geometry of geometries) {
            await page.setGeometry(geometry);
            await page.settle(4);
            const result = await audit(page, JSON.stringify(step.scope ? { scopeTags: step.scope } : {}));
            const anchored = step.anchorShown ? { anchorShown: await step.anchorShown(page) } : {};
            await onResult({ state: step.name, overlay: null, geometry, ...anchored, ...result });
            if (shoot) await shoot({ state: step.name, overlay: null, geometry });
            for (const entry of fresh) {
                const { name, index } = entry;
                const opened = await setOverlay(page, index, true);
                await page.settle(4);
                const shown = opened && await overlayShown(page, index);
                const measured = shown
                    ? await audit(page, `{ scopeHost: window.__fitOverlays[${index}] }`)
                    : { count: 0, findings: [] };
                if (!shown || measured.count === 0) entry.measured = false;
                await onResult({ state: step.name, overlay: name, opened, shown, geometry, ...measured });
                if (shown && shoot) await shoot({ state: step.name, overlay: name, geometry });
                await setOverlay(page, index, false);
                await page.settle(2);
            }
        }
        for (const entry of fresh) {
            if (entry.measured) overlaysMeasured.add(entry.name);
        }
        if (step.leave) await step.leave(page);
    }
    await page.setGeometry(BENCH);
    return plan.length;
}

export function describeFinding(finding, catalog) {
    const key = keyFor(catalog, finding.text);
    const parts = [`${finding.kind} ${finding.over}px`, JSON.stringify(finding.text)];
    if (key && key !== finding.text) parts.push(`key ${JSON.stringify(key)}`);
    if (finding.word) parts.push(`word ${JSON.stringify(finding.word)}`);
    if (finding.other) parts.push(`against ${JSON.stringify(finding.otherText ?? finding.other)}`);
    parts.push(`at ${finding.where}`);
    return parts.join(' ');
}

const TILE_WIDTH = 960;

async function shootTile(page, geometry) {
    const scale = TILE_WIDTH / geometry.width;
    const res = await page.send('Page.captureScreenshot', {
        format: 'jpeg',
        quality: 80,
        clip: { x: 0, y: 0, width: geometry.width, height: geometry.height, scale },
    });
    return res.data;
}

async function writeSheet(browser, dir, code, tiles) {
    const page = await browser.newPage({ geometry: { name: 'sheet', width: 3 * TILE_WIDTH + 48, height: 800, deviceScaleFactor: 1, mobile: false } });
    try {
        await page.evalFn(() => {
            document.head.innerHTML = '';
            document.body.innerHTML = '';
            const style = document.createElement('style');
            style.textContent = `body { margin: 0; background: #222; color: #eee; font: 14px sans-serif; }
                main { display: grid; grid-template-columns: repeat(3, ${960}px); gap: 12px; padding: 12px; }
                figure { margin: 0; } figcaption { padding: 4px 0; } img { inline-size: 960px; display: block; }`;
            document.head.append(style);
            document.body.append(document.createElement('main'));
        });
        for (const tile of tiles) {
            await page.evalFn(async (label, data) => {
                const figure = document.createElement('figure');
                const caption = document.createElement('figcaption');
                caption.textContent = label;
                const img = document.createElement('img');
                img.src = `data:image/jpeg;base64,${data}`;
                figure.append(caption, img);
                document.querySelector('main').append(figure);
                await img.decode();
            }, tile.label, tile.data);
        }
        await fs.mkdir(dir, { recursive: true });
        const size = await page.evalFn(() => ({ width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight }));
        const shot = await page.send('Page.captureScreenshot', {
            format: 'png',
            captureBeyondViewport: true,
            clip: { x: 0, y: 0, width: size.width, height: size.height, scale: 1 },
        });
        await fs.writeFile(path.join(dir, `text-fit-${code}.png`), Buffer.from(shot.data, 'base64'));
    } finally {
        await page.close();
    }
}

const MAIN_STATES = new Set(['live', 'live/expanded chart', 'selector', 'settings', 'history/flow', 'history/power', 'history/data', 'history/compare', 'editor/steps', 'editor/settings', 'editor/chart', 'editor/review', 'settings/units-language-select-language', 'settings/display-skin', 'settings/extensions-plugins', 'settings/updates-skin-app']);

export function textFitSuite(code) {
    describe(`every text fits its space in ${code}`, () => {
        let browser;
        let catalog;
        const results = [];
        let planned = 0;
        const evidence = process.env.DECAL_REVIEW_OUT ?? null;

        before(async () => {
            browser = await launch();
            catalog = await loadCatalog(code);
            const tiles = [];
            await browser.withPage({ geometry: BENCH }, async (page) => {
                await mountApp(page, code);
                const shoot = evidence ? async ({ state, overlay, geometry }) => {
                    if (!SHEET_GEOMETRIES.includes(geometry)) return;
                    if (!overlay && !MAIN_STATES.has(state)) return;
                    const label = `${geometry.name} · ${state}${overlay ? ` · ${overlay.split(' > ').pop()}` : ''}`;
                    tiles.push({ label, data: await shootTile(page, geometry) });
                } : null;
                planned = await walkApp(page, { onResult: (r) => { results.push(r); }, shoot });
            });
            if (evidence) {
                tiles.sort((a, b) => (a.label.startsWith('c1') === b.label.startsWith('c1') ? 0 : a.label.startsWith('c1') ? -1 : 1));
                await writeSheet(browser, evidence, code, tiles);
                const report = results.map((r) => ({
                    state: r.state,
                    overlay: r.overlay,
                    shown: r.overlay ? r.shown : undefined,
                    geometry: r.geometry.name,
                    count: r.count,
                    findings: r.findings.map((f) => ({ ...f, key: keyFor(catalog, f.text), allowed: Boolean(isAllowed(f)) })),
                }));
                await fs.writeFile(path.join(evidence, `text-fit-${code}.json`), `${JSON.stringify(report, null, 1)}\n`);
            }
        });
        after(async () => { await browser?.close(); });

        test('the walk reached every screen and found text on each', () => {
            const states = new Set(results.filter((r) => !r.overlay).map((r) => r.state));
            assert.equal(states.size, planned, 'a step of the walk did not run');
            const blank = results.filter((r) => !r.overlay && r.count === 0).map((r) => `${r.state} at ${r.geometry.name}`);
            assert.deepEqual(blank, [], 'a screen showed no text to measure');
            assert.ok(results.some((r) => r.overlay && r.count > 0), 'no dialog or menu was opened and measured');
            const shut = results.filter((r) => r.overlay && !r.opened).map((r) => `${r.state} | ${r.overlay} at ${r.geometry.name}`);
            assert.deepEqual(shut, [], 'a dialog or menu did not open');
            const empty = results
                .filter((r) => r.overlay && r.shown && r.count === 0 && !isAllowedEmpty(r.overlay))
                .map((r) => `${r.state} | ${r.overlay} at ${r.geometry.name}`);
            assert.deepEqual(empty, [], 'a dialog or menu opened with no text to measure');
            const overlays = new Set(results.filter((r) => r.overlay).map((r) => r.overlay));
            const unmeasured = [];
            for (const name of overlays) {
                if (isAllowedEmpty(name)) continue;
                for (const geometry of FIT_GEOMETRIES) {
                    if (!results.some((r) => r.overlay === name && r.geometry === geometry && r.shown && r.count > 0)) {
                        unmeasured.push(`${name} at ${geometry.name}`);
                    }
                }
            }
            assert.deepEqual(unmeasured, [], 'a dialog or menu was never shown with text at a geometry');
            const holds = HOLD_STEPS.filter((state) => !FIT_GEOMETRIES.every((geometry) => results.some((r) => r.state === state
                && r.geometry === geometry && /ui-menu#hold-menu \| \S/.test(r.overlay ?? '') && r.shown && r.count > 0)));
            assert.deepEqual(holds, [], 'a hold menu with items was not measured');
            const unanchored = results.filter((r) => !r.overlay && HOLD_STEPS.includes(r.state) && r.anchorShown !== true)
                .map((r) => `${r.state} at ${r.geometry.name}`);
            assert.deepEqual(unanchored, [], 'a hold menu was measured with its anchor not shown');
        });

        for (const geometry of FIT_GEOMETRIES) {
            test(`at ${geometry.name} (${geometry.width}x${geometry.height}) no text overflows, leaves the screen or covers another`, () => {
                const failures = [];
                for (const r of results.filter((x) => x.geometry === geometry)) {
                    for (const finding of r.findings) {
                        if (isAllowed(finding)) continue;
                        failures.push(`${r.state}${r.overlay ? ` | ${r.overlay}` : ''}: ${describeFinding(finding, catalog)}`);
                    }
                }
                assert.deepEqual(failures, [], `${failures.length} texts do not fit in ${code} at ${geometry.name}`);
            });
        }
    });
}
