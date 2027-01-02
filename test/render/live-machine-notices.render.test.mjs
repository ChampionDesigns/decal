import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { launch, BENCH, GATE_A_GEOMETRIES } from '../harness/index.js';
import { WebSocketClient } from '../harness/ws.js';

const REPO = path.resolve(fileURLToPath(new URL('../../', import.meta.url)));

const MODULES = ['/test/fixtures/live-gates-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

const S = 'live-screen';
const LAYER = `${S} >>> .notice-layer`;
const NOTICE = `${S} >>> #machine-notice`;
const HEADLINE = `${NOTICE} >>> #headline`;
const GAUGES = `${S} >>> .gauges`;

const FRONT_SWITCH = { state: 'idle', substate: 'errorFrontSwitchOff' };
const OUT_OF_WATER = { state: 'needsWater', substate: 'idle' };
const REFILL_STOPPED = { state: 'needsWater', substate: 'refillStopped' };
const RESTING = { state: 'idle', substate: 'idle' };

const channels = (colour) => {
    const m = /rgba?\(([^)]+)\)/.exec(colour) ?? /color\(srgb ([^)]+)\)/.exec(colour);
    assert.ok(m, `not a colour: ${colour}`);
    const parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
    const scale = colour.startsWith('color(') ? 1 : 255;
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

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.on('error', reject);
        server.listen(0, '127.0.0.1', () => {
            const { port } = server.address();
            server.close(() => resolve(port));
        });
    });
}

async function startMock(args) {
    const port = await freePort();
    const child = spawn('python3', ['tools/mock_rea.py', '--port', String(port), ...args],
        { cwd: REPO, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (b) => { stderr += b; });
    child.stdout.resume();
    const deadline = Date.now() + 15000;
    for (;;) {
        if (child.exitCode !== null) throw new Error(`mock exited ${child.exitCode}: ${stderr}`);
        try {
            const res = await fetch(`http://127.0.0.1:${port}/api/v1/info`);
            if (res.ok) { await res.arrayBuffer(); break; }
        } catch { /* not up yet */ }
        if (Date.now() > deadline) throw new Error(`mock never came up: ${stderr}`);
        await new Promise((r) => setTimeout(r, 60));
    }
    return { port, stop: () => child.kill('SIGKILL') };
}

async function firstDevicesFrame(port) {
    const client = await WebSocketClient.connect(`ws://127.0.0.1:${port}/ws/v1/devices`);
    const frame = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('no devices frame')), 8000);
        client.on('message', (raw) => {
            let parsed;
            try { parsed = JSON.parse(raw); } catch { return; }
            if (!parsed || !Array.isArray(parsed.devices)) return;
            clearTimeout(timer);
            resolve(parsed);
        });
    });
    client.close();
    return frame;
}

let browser;
let mock;
let READY;

before(async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'decal-render-notices-'));
    const readyFile = path.join(dir, 'ready.json');
    writeFileSync(readyFile, JSON.stringify({ timeline: [{ phase: 'idle' }] }));
    const [started, launched] = await Promise.all([startMock(['--ws-script', readyFile]), launch()]);
    mock = started;
    browser = launched;
    READY = await firstDevicesFrame(mock.port);
});

after(async () => {
    await browser?.close();
    mock?.stop();
});

const settleHold = (page) => page.evalFn(() => new Promise((done) => {
    const pushedAt = window.__live.lastPushAt;
    const poll = () => {
        if (performance.now() - pushedAt >= 320) done(true);
        else setTimeout(poll, 20);
    };
    poll();
}));

const picture = (page) => page.evalFn(() => {
    const screen = window.__h.q('live-screen');
    const root = screen.shadowRoot;
    const layer = root.querySelector('.notice-layer');
    const banner = root.querySelector('#machine-notice');
    const chip = root.querySelector('ui-status-chip');
    const text = (node) => (node ? node.textContent.trim() : null);
    return {
        showing: layer ? layer.getAttribute('data-showing') : null,
        notice: banner ? banner.getAttribute('data-notice') : null,
        visible: banner ? banner.getBoundingClientRect().height > 0 : false,
        slotted: banner ? [...banner.childNodes].filter((n) => n.nodeType === 3)
            .map((n) => n.textContent).join('').trim() : null,
        remedy: text(root.querySelector('#machine-remedy')),
        role: banner ? banner.getAttribute('role') : null,
        tone: banner ? banner.getAttribute('tone') : null,
        actions: banner ? banner.querySelectorAll('[slot="actions"]').length : 0,
        chip: text(chip),
        chipTone: chip ? chip.getAttribute('tone') : null,
        connectionHushed: root.querySelector('live-connection').classList.contains('hushed'),
    };
});

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`live machine notices @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__live.mount());
            await page.settle(6);
            assert.deepEqual(page.pageErrors, [], 'the screen must mount with its stores attached');
            await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
            await settleHold(page);
            return fn(page);
        });

        const machine = async (page, state) => {
            assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), state), true,
                'the fixture has no recorded frame to build the machine from');
            await page.settle(4);
            return picture(page);
        };

        test('the front switch shows its banner and its chip, and the next frame hides them', () =>
            mounted(async (page) => {
                const off = await machine(page, FRONT_SWITCH);
                assert.equal(off.showing, 'frontSwitch');
                assert.equal(off.notice, 'frontSwitch');
                assert.equal(off.visible, true);
                assert.equal(off.slotted, 'Front switch is off');
                assert.equal(off.remedy,
                    'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.');
                assert.equal(off.role, 'alert');
                assert.equal(off.tone, null);
                assert.equal(off.actions, 0, 'the notice has no dismiss and no action');
                assert.equal(off.chip, 'Front switch off');
                assert.equal(off.chipTone, 'busy');

                const on = await machine(page, RESTING);
                assert.equal(on.showing, null);
                assert.equal(on.notice, null);
                assert.equal(on.chip, 'Machine idle');
                assert.equal(on.chipTone, 'ok');
            }));

        test('out of water shows a blue banner and its chip, and the next frame hides them', () =>
            mounted(async (page) => {
                for (const state of [OUT_OF_WATER, REFILL_STOPPED]) {
                    const dry = await machine(page, state);
                    assert.equal(dry.showing, 'outOfWater', state.substate);
                    assert.equal(dry.visible, true);
                    assert.equal(dry.slotted, 'Out of water');
                    assert.equal(dry.remedy,
                        'Fill the water tank. The machine cannot heat or pour until it has water.');
                    assert.equal(dry.role, 'alert');
                    assert.equal(dry.tone, 'water');
                    assert.equal(dry.actions, 0);
                    assert.equal(dry.chip, 'Out of water');
                    assert.equal(dry.chipTone, 'attention');
                }

                const filled = await machine(page, RESTING);
                assert.equal(filled.showing, null);
                assert.equal(filled.notice, null);
                assert.equal(filled.chip, 'Machine idle');
            }));

        for (const theme of ['light', 'dark']) {
            test(`the out of water headline is the flow blue and keeps contrast (${theme})`, () =>
                mounted(async (page) => {
                    await page.setTheme(theme);
                    await machine(page, OUT_OF_WATER);
                    const ink = await page.prop(HEADLINE, 'color');
                    const face = await page.prop(`${NOTICE} >>> .banner`, 'background-color');
                    const blue = await page.evalFn(() => {
                        const probe = document.createElement('span');
                        probe.style.color = 'var(--ui-tint-flow)';
                        window.__h.q('live-screen').shadowRoot.appendChild(probe);
                        const got = getComputedStyle(probe).color;
                        probe.remove();
                        return got;
                    });
                    assert.equal(ink, blue, 'the headline is not the flow blue');
                    const [r, g, b] = channels(ink);
                    assert.ok(b > r && b > g, `the headline is not blue: ${ink}`);
                    const ratio = contrast(ink, face);
                    assert.ok(ratio >= 4.5, `headline contrast ${ratio.toFixed(2)}:1 on ${face}`);

                    await machine(page, FRONT_SWITCH);
                    const red = await page.prop(HEADLINE, 'color');
                    assert.notEqual(red, ink, 'the front switch banner took the water colour');
                }));
        }

        test('the banner sits over the readings, like the connection notice', () =>
            mounted(async (page) => {
                for (const state of [FRONT_SWITCH, OUT_OF_WATER]) {
                    await machine(page, state);
                    const banner = await page.box(NOTICE);
                    const gauges = await page.box(GAUGES);
                    assert.equal(await page.prop(LAYER, 'position'), 'absolute');
                    assert.ok(banner.top <= gauges.top + 0.51 && banner.bottom >= gauges.bottom - 0.51,
                        `banner ${banner.top}..${banner.bottom}, readings ${gauges.top}..${gauges.bottom}`);
                    const fill = await page.prop(`${NOTICE} >>> .banner`, 'background-color');
                    assert.ok(!/rgba\([^)]*,\s*0?\.\d+\)/.test(fill) && fill !== 'rgba(0, 0, 0, 0)',
                        `the banner sits over live numbers and must be opaque; got ${fill}`);
                }
            }));

        test('a connection alert hides both machine notices', () =>
            mounted(async (page) => {
                for (const state of [FRONT_SWITCH, OUT_OF_WATER]) {
                    await machine(page, state);
                    await page.evalFn((frame) => window.__live.pushDevices(frame, 'unavailable'), READY);
                    await settleHold(page);
                    await page.settle(4);
                    const shot = await picture(page);
                    assert.equal(shot.showing, 'connection', state.state);
                    assert.equal(shot.connectionHushed, false);
                    assert.equal(shot.visible, false, 'the machine notice showed under a connection alert');

                    await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
                    await settleHold(page);
                    await page.settle(4);
                }
            }));

        test('a stale machine feed shows neither notice and the chip says No reading', () =>
            mounted(async (page) => {
                for (const state of [FRONT_SWITCH, OUT_OF_WATER]) {
                    await machine(page, state);
                    await page.evalFn(() => window.__live.setMachineFeedStatus('stale'));
                    await page.settle(4);
                    const shot = await picture(page);
                    assert.equal(shot.notice, null, state.state);
                    assert.notEqual(shot.showing, 'frontSwitch');
                    assert.notEqual(shot.showing, 'outOfWater');
                    assert.equal(shot.chip, 'No reading');
                }
            }));
    });
}

const PURGE_NEEDED = Object.freeze({
    supported: true,
    status: {
        purgeRequired: true, cause: 'transport', causeCode: 1, stage: 'idle', stageCode: 0,
        lastResult: 'none', lastResultCode: 0, raw: 257,
    },
});
const PURGE_CLEAR = Object.freeze({
    supported: true,
    status: {
        purgeRequired: false, cause: 'none', causeCode: 0, stage: 'idle', stageCode: 0,
        lastResult: 'done', lastResultCode: 1, raw: 256,
    },
});
const PURGE_UNSUPPORTED = Object.freeze({ supported: false, status: null });

const purgePicture = (page) => page.evalFn(() => {
    const root = window.__h.q('live-screen').shadowRoot;
    const banner = root.querySelector('#machine-notice');
    const strip = root.querySelector('.ghc-strip');
    const keys = strip ? [...strip.querySelectorAll('ui-button[data-key]')] : [];
    const lock = root.querySelector('#drink-lock');
    const open = root.querySelector('#purge-open');
    const text = (node) => (node ? node.textContent.trim() : null);
    return {
        notice: banner ? banner.getAttribute('data-notice') : null,
        slotted: banner ? [...banner.childNodes].filter((n) => n.nodeType === 3)
            .map((n) => n.textContent).join('').trim() : null,
        cause: text(root.querySelector('#machine-cause')),
        remedy: text(root.querySelector('#machine-remedy')),
        open: text(open),
        openVisible: open ? open.getBoundingClientRect().height > 0 : false,
        chip: text(root.querySelector('ui-status-chip')),
        keys: keys.length,
        disabled: keys.filter((k) => k.hasAttribute('disabled')).length,
        titles: keys.map((k) => k.getAttribute('title')),
        lock: text(lock),
        lockData: strip ? strip.getAttribute('data-lock') : null,
        lockVisible: lock ? lock.getBoundingClientRect().height > 0 : false,
    };
});

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`live Piston Purge prompt @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__live.mount());
            await page.settle(6);
            assert.deepEqual(page.pageErrors, [], 'the screen must mount with its stores attached');
            await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
            await settleHold(page);
            const { polarity } = await page.evalFn(() => import('/src/screens/live-gates.js')
                .then((m) => ({ polarity: m.GHC_STRIP_SHOWS_WHEN })));
            await page.evalFn((body) => { window.__live.applyMachineInfo(body); return true; },
                polarity === 'present' ? { GHC: true } : { GHC: false });
            assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), RESTING), true);
            await page.settle(4);
            return fn(page);
        });

        const purge = async (page, frame) => {
            assert.equal(await page.evalFn((f) => window.__live.pushPistonPurge(f), frame), frame.supported,
                'the purge store did not take the frame');
            await page.settle(4);
            return purgePicture(page);
        };

        const eachDrinkSends = async (page) => {
            const drinks = [['espresso', 'e'], ['hotWater', 'w'], ['steam', 's'], ['flush', 'f']];
            const sent = [];
            for (const [state, key] of drinks) {
                await page.evalFn((s) => window.__h.q('live-screen').shadowRoot
                    .querySelector(`.ghc-strip ui-button[data-state="${s}"]`).click(), state);
                await page.settle(2);
                sent.push(state, state);
                assert.deepEqual(await page.evalFn((k) => window.__live.typeKey(k), key), sent,
                    `the ${state} button and its key each send one request`);
            }
        };

        test('a supported Bengle with the flag set shows the prompt and its cause, and leaves the drinks on', () =>
            mounted(async (page) => {
                const shown = await purge(page, PURGE_NEEDED);
                assert.equal(shown.notice, 'purgeNeeded');
                assert.equal(shown.slotted, 'The pump needs a Piston Purge');
                assert.equal(shown.cause, 'Cause: Transport Mode.');
                assert.equal(shown.remedy,
                    'Run the Piston Purge in Settings, under Maintenance.');
                assert.equal(shown.chip, 'Piston Purge needed');
                assert.equal(shown.keys, 4);
                assert.equal(shown.open, 'Open Piston Purge');
                assert.equal(shown.openVisible, true);
                assert.equal(shown.disabled, 0, 'every drink button is on while the flag is set');
                assert.deepEqual(shown.titles, Array(4).fill(null));
                assert.equal(shown.lock, null);
                assert.equal(shown.lockData, null);
                await eachDrinkSends(page);

                const cleared = await purge(page, PURGE_CLEAR);
                assert.equal(cleared.notice, null);
                assert.equal(cleared.open, null);
                assert.equal(cleared.disabled, 0);
                assert.equal(cleared.lock, null);
                assert.equal(cleared.chip, 'Machine idle');
            }));

        test('the pump purge substate alone also shows the prompt, and leaves the drinks on', () =>
            mounted(async (page) => {
                await purge(page, PURGE_CLEAR);
                assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s),
                    { state: 'idle', substate: 'pumpPurgeNeeded' }), true);
                await page.settle(4);
                const shown = await purgePicture(page);
                assert.equal(shown.notice, 'purgeNeeded');
                assert.equal(shown.openVisible, true);
                assert.equal(shown.disabled, 0);
                assert.equal(shown.lock, null);
                await eachDrinkSends(page);
            }));

        test('a running shot shows the gauges, its own status and Stop, and the prompt is back at rest', () =>
            mounted(async (page) => {
                const gaugesInView = () => page.evalFn(() => {
                    const root = window.__h.q('live-screen').shadowRoot;
                    return [...root.querySelectorAll('.gauges > ui-stat-tile')].map((tile) => {
                        const box = tile.getBoundingClientRect();
                        const hit = root.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
                        return Boolean(hit) && (hit === tile || tile.contains(hit));
                    });
                });
                const stopShows = () => page.evalFn(() => {
                    const stop = window.__h.q('live-screen').shadowRoot.querySelector('.ghc-strip ui-stop-button');
                    return Boolean(stop) && stop.getBoundingClientRect().height > 0;
                });
                const push = async (state) => {
                    assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), state), true);
                    await page.settle(4);
                    return purgePicture(page);
                };

                assert.equal((await purge(page, PURGE_NEEDED)).notice, 'purgeNeeded');
                assert.ok((await gaugesInView()).includes(false), 'at rest the prompt lies over the gauges');

                const pouring = await push({ state: 'espresso', substate: 'pouring' });
                assert.equal(pouring.notice, null);
                assert.equal(pouring.chip, 'Pulling a shot');
                const inView = await gaugesInView();
                assert.ok(inView.length > 0);
                assert.ok(inView.every(Boolean), 'nothing lies over a gauge during the shot');
                assert.equal(await stopShows(), true);

                const rested = await push({ state: 'idle', substate: 'idle' });
                assert.equal(rested.notice, 'purgeNeeded');
                assert.equal(rested.chip, 'Piston Purge needed');
                assert.equal(rested.openVisible, true);
                assert.equal(await stopShows(), false);
            }));

        test('a running purge locks the drinks with its own reason', () =>
            mounted(async (page) => {
                await purge(page, PURGE_NEEDED);
                await page.evalFn((s) => window.__live.pushRestingMachine(s),
                    { state: 'pistonPurge', substate: 'pistonPurgeCheck' });
                await page.settle(4);
                const running = await purgePicture(page);
                assert.equal(running.chip, 'Piston Purge');
                assert.equal(running.lockData, 'pistonPurgeRunning');
                assert.equal(running.lock, 'Off while the Piston Purge runs.');
                assert.equal(running.lockVisible, true);
                assert.equal(running.disabled, 4);
                for (const key of ['e', 'w', 's', 'f']) {
                    assert.deepEqual(await page.evalFn((k) => window.__live.typeKey(k), key), [], key);
                }
            }));

        test('a start that a Stop superseded keeps the prompt, and the drinks stay on', () =>
            mounted(async (page) => {
                await purge(page, PURGE_NEEDED);
                assert.deepEqual(await page.evalFn((p) => window.__live.startPistonPurgeRefused(p), {
                    error: 'Machine write was superseded',
                    message: 'MachineStateRequestSupersededException: idle',
                }), { supported: true, needed: true, phase: 'idle' });
                await page.settle(4);
                const shown = await purgePicture(page);
                assert.equal(shown.notice, 'purgeNeeded');
                assert.equal(shown.slotted, 'The pump needs a Piston Purge');
                assert.equal(shown.remedy,
                    'Run the Piston Purge in Settings, under Maintenance.');
                assert.equal(shown.chip, 'Piston Purge needed');
                assert.equal(shown.disabled, 0);
                assert.equal(shown.lockData, null);
                assert.equal(await page.evalFn(() => {
                    const banner = window.__h.q('live-screen').shadowRoot.querySelector('#machine-notice');
                    return banner ? banner.getBoundingClientRect().height > 0 : false;
                }), true, 'the prompt is on screen');
            }));

        test('a start the machine refuses as unsupported takes the prompt away', () =>
            mounted(async (page) => {
                await purge(page, PURGE_NEEDED);
                assert.deepEqual(await page.evalFn((p) => window.__live.startPistonPurgeRefused(p), {
                    error: 'pistonPurge not supported by the connected machine',
                    type: 'piston_purge_unsupported',
                }), { supported: false, needed: false, phase: 'idle' });
                await page.settle(4);
                const none = await purgePicture(page);
                assert.equal(none.notice, null);
                assert.equal(none.disabled, 0);
                assert.equal(none.lock, null);
            }));

        test('a machine error wins over the prompt, and the prompt shows again when the error ends', () =>
            mounted(async (page) => {
                await purge(page, PURGE_NEEDED);
                assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s),
                    { state: 'error', substate: 'errorPumpFault' }), true);
                await page.settle(4);
                const error = await purgePicture(page);
                assert.equal(error.notice, 'machineError');
                assert.equal(error.chip, 'Machine error');
                assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), RESTING), true);
                await page.settle(4);
                const prompt = await purgePicture(page);
                assert.equal(prompt.notice, 'purgeNeeded');
                assert.equal(prompt.chip, 'Piston Purge needed');
            }));

        test('an unsupported Bengle shows no prompt and no lock', () =>
            mounted(async (page) => {
                const none = await purge(page, PURGE_UNSUPPORTED);
                assert.equal(none.notice, null);
                assert.equal(none.keys, 4);
                assert.equal(none.disabled, 0);
                assert.equal(none.lock, null);
                assert.equal(none.lockData, null);
                assert.deepEqual(await page.evalFn(() => window.__live.typeKey('e')), ['espresso']);
            }));

        const push = async (page, state, substate = 'idle') => {
            await page.evalFn((s) => window.__live.pushRestingMachine(s), { state, substate });
            await page.settle(4);
            return purgePicture(page);
        };
        const LOCK = 'Off until the descale is finished.';
        const sleepButton = (page) => page.evalFn(() => {
            const button = window.__h.q('live-screen').shadowRoot.querySelector('ui-button[data-action="Sleep"]');
            const seen = [];
            const hear = (event) => seen.push(event.detail.action);
            window.addEventListener('header-action', hear);
            button.shadowRoot.querySelector('button').click();
            window.removeEventListener('header-action', hear);
            return { off: button.hasAttribute('disabled'), title: button.getAttribute('title'), seen };
        });
        const opensDescale = async (page) => assert.deepEqual(await page.evalFn(() => {
            const seen = [];
            window.addEventListener('navigate', (event) => seen.push(event.detail), { once: true });
            const button = window.__h.q('live-screen').shadowRoot.querySelector('#descale-open');
            const label = button.textContent.trim();
            button.click();
            return { label, seen };
        }), {
            label: 'Open descale',
            seen: [{ route: 'settings', page: 'maintenance-machine-descaling' }],
        });

        test('an unfinished descale shows its message and locks the drinks, above the purge prompt', () =>
            mounted(async (page) => {
                await page.evalFn(() => window.__live.loadCapabilities(['scaleCalibration', 'guidedDescale']));
                await purge(page, PURGE_NEEDED);
                const shown = await push(page, 'idle', 'descalePending');
                assert.equal(shown.notice, 'descalePending');
                assert.equal(shown.slotted, 'The descale is not finished');
                assert.equal(shown.disabled, 4);
                assert.equal(shown.lock, LOCK);
                assert.equal(shown.lockVisible, true);
                for (const key of ['e', 'w', 's', 'f']) {
                    assert.deepEqual(await page.evalFn((k) => window.__live.typeKey(k), key), [], key);
                }
                await opensDescale(page);
                assert.deepEqual(await sleepButton(page), { off: false, title: null, seen: ['Sleep'] });
                assert.deepEqual(await page.evalFn(() => window.__live.typeKey('p')), ['sleeping']);
                assert.equal((await push(page, 'idle')).notice, 'purgeNeeded');
            }));

        test('the three descale states show the running message, read Descaling and lock the drinks', () =>
            mounted(async (page) => {
                await page.evalFn(() => window.__live.loadCapabilities(['scaleCalibration', 'guidedDescale']));
                await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
                await settleHold(page);
                for (const state of ['cooldown', 'descaling', 'waterPathRinse']) {
                    const shown = await push(page, state);
                    assert.equal(shown.chip, 'Descaling', state);
                    assert.equal(shown.disabled, 4, state);
                    assert.equal(shown.lock, LOCK, state);
                    assert.equal(shown.notice, 'descaleRunning', state);
                    assert.equal(shown.slotted, 'The machine is descaling', state);
                    await opensDescale(page);
                    for (const key of ['e', 'p']) {
                        assert.deepEqual(await page.evalFn((k) => window.__live.typeKey(k), key), [], `${state} ${key}`);
                    }
                    assert.deepEqual(await sleepButton(page), { off: true, title: LOCK, seen: [] }, state);
                }
            }));

        const REST = { step: 0, prompt: 0, promptNumber: 0, acidFlag: false };
        const TANK = { step: 4, prompt: 8, promptNumber: 5, acidFlag: true };
        const reads = (page) => page.evalFn(() => window.__live.calls.filter((c) => c.path === '/machine/descale').length);
        const sleepIs = async (page, off) => {
            const end = Date.now() + 4000;
            let got;
            do {
                got = await sleepButton(page);
                if (got.off === off) return got;
                await new Promise((done) => { setTimeout(done, 40); });
            } while (Date.now() < end);
            assert.fail(`the Sleep button: ${JSON.stringify(got)}`);
            return got;
        };

        for (const state of ['idle', 'needsWater']) {
            test(`Sleep is off in ${state} while the descale asks for the tank, and on after it`, () =>
                mounted(async (page) => {
                    await page.evalFn((s) => window.__live.descale(s), TANK);
                    await push(page, state);
                    await page.evalFn(() => window.__live.loadCapabilities(['scaleCalibration', 'guidedDescale']));
                    assert.deepEqual(await sleepIs(page, true), { off: true, title: LOCK, seen: [] });
                    assert.deepEqual(await page.evalFn(() => window.__live.typeKey('p')), []);
                    await page.evalFn((s) => window.__live.descale(s), REST);
                    assert.deepEqual(await sleepIs(page, false), { off: false, title: null, seen: ['Sleep'] });
                    assert.deepEqual(await page.evalFn(() => window.__live.typeKey('p')), ['sleeping']);
                    const settled = await reads(page);
                    await new Promise((done) => { setTimeout(done, 400); });
                    assert.equal(await reads(page), settled);
                }));
        }

        for (const [name, served] of [['a DE1', []], ['a Bengle without the guided descale', ['scaleCalibration']]]) {
            test(`${name} shows no descale message, lock or name`, () =>
                mounted(async (page) => {
                    await page.evalFn((list) => window.__live.loadCapabilities(list), served);
                    await page.evalFn((s) => window.__live.descale(s), TANK);
                    const idle = await push(page, 'idle', 'descalePending');
                    assert.equal(idle.notice, null);
                    assert.equal(idle.disabled, 0);
                    assert.equal(idle.lock, null);
                    assert.equal(idle.chip, 'Machine idle');
                    const running = await push(page, 'descaling');
                    assert.equal(running.disabled, 0);
                    assert.equal(running.lock, null);
                    assert.equal(running.chip, 'Descaling');
                    assert.equal(await reads(page), 0);
                    assert.deepEqual(await sleepButton(page), { off: false, title: null, seen: ['Sleep'] });
                    assert.deepEqual(await page.evalFn(() => window.__live.typeKey('p')), ['sleeping']);
                }));
        }

        test('a cleaning run and a rinse that is necessary each show a message that opens the page', () =>
            mounted(async (page) => {
                const opens = () => page.evalFn(() => {
                    const seen = [];
                    window.addEventListener('navigate', (event) => seen.push(event.detail), { once: true });
                    window.__h.q('live-screen').shadowRoot.querySelector('#cleaning-open').click();
                    return seen;
                });
                const PAGE = [{ route: 'settings', page: 'maintenance-group-cleaning' }];
                await page.evalFn(() => window.__live.loadCapabilities(['scaleCalibration', 'groupCleaning']));
                const running = await push(page, 'cleaning');
                assert.equal(running.notice, 'cleaningRunning');
                assert.equal(running.slotted, 'The group cleaning runs');
                assert.deepEqual(await opens(), PAGE);

                await page.evalFn(() => window.__live.cleaning({
                    run: 0, stage: 0, block: 0, result: 2, secondsLeft: null, rinseNecessary: true, safeToOpen: true,
                }));
                const rinse = await push(page, 'idle');
                assert.equal(rinse.notice, 'rinseNeeded');
                assert.equal(rinse.slotted, 'The group needs a rinse');
                assert.equal(rinse.disabled, 0);
                assert.deepEqual(await opens(), PAGE);
            }));

        test('a machine without the group cleaning shows no cleaning message', () =>
            mounted(async (page) => {
                await page.evalFn(() => window.__live.loadCapabilities(['scaleCalibration']));
                assert.equal((await push(page, 'cleaning')).notice, null);
                assert.equal((await push(page, 'idle')).notice, null);
            }));

        test('a DE1, which the app reports as unsupported, shows no prompt and no lock', () =>
            mounted(async (page) => {
                assert.equal(await page.evalFn(() => window.__live.loadPistonPurge()), false);
                await page.evalFn((s) => window.__live.pushRestingMachine(s),
                    { state: 'idle', substate: 'pumpPurgeNeeded' });
                await page.settle(4);
                const none = await purgePicture(page);
                assert.equal(none.notice, null);
                assert.equal(none.disabled, 0);
                assert.equal(none.lock, null);
                assert.equal(none.chip, 'Machine idle');
            }));
    });
}

const appears = async (page, selector) => {
    const deadline = Date.now() + 15000;
    while (!await page.exists(selector)) {
        assert.ok(Date.now() < deadline, `${selector} did not appear`);
        await page.settle(1);
    }
};

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the Open Piston Purge button in the app @ ${geometry.name}`, () => {
        test('a press opens the Piston Purge page in Settings and sends nothing to the machine', () =>
            browser.withPage({ geometry }, async (page) => {
                await page.mount('', ['/test/fixtures/app-shell-fixture.js', '/test/fixtures/probe-screen.js']);
                await page.evalFn((frame) => {
                    window.__shell.answer('GET', '/api/v1/machine/pistonPurge', frame);
                    return window.__shell.mount().then(() => window.__shell.capabilitiesSettled());
                }, PURGE_NEEDED);
                await page.evalFn((frame) => { window.__shell.pushDevicesFrame(frame); return true; }, READY);
                await page.evalFn(() => { window.__shell.pushMachineFrame('idle'); return true; });
                const button = 'app-root >>> live-screen >>> #purge-open';
                await appears(page, button);
                await page.settle(6);
                const before = await page.evalFn(() => window.__shell.calls().length);
                await page.click(button);
                await appears(page, 'app-root >>> settings-screen >>> settings-bespoke-leaf >>> #piston-purge');
                await page.settle(6);
                const opened = await page.evalFn((from) => {
                    const screen = document.querySelector('app-root').shadowRoot.querySelector('settings-screen');
                    return {
                        hash: location.hash,
                        category: screen.categoryId,
                        leaf: screen.leafId,
                        writes: window.__shell.calls().slice(from)
                            .filter((call) => call.method !== 'GET' && call.path.startsWith('/api/v1/machine')),
                    };
                }, before);
                assert.deepEqual(opened, {
                    hash: '#/settings/maintenance-piston-purge',
                    category: 'maintenance',
                    leaf: 'maintenance-piston-purge',
                    writes: [],
                });
            }));
    });
}

describe(`live notices with the app fit @ ${BENCH.name} (${BENCH.width}x${BENCH.height})`, () => {
    const fitted = (fn) => browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount(STAGE, MODULES);
        await page.evalFn(() => window.__live.mount());
        await page.settle(6);
        const scale = await page.fitScale();
        assert.ok(scale < 1, `the bench fit draws the design smaller: ${scale}`);
        assert.deepEqual(page.pageErrors, [], 'the screen must mount with its stores attached');
        await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
        await settleHold(page);
        return fn(page);
    });

    const layerFits = (page) => page.evalFn(() => {
        const root = window.__h.q('live-screen').shadowRoot;
        const layer = root.querySelector('.notice-layer');
        const banner = root.querySelector('#machine-notice');
        return {
            notice: banner ? banner.getAttribute('data-notice') : null,
            scrollHeight: layer.scrollHeight,
            clientHeight: layer.clientHeight,
        };
    });

    test('the Piston Purge prompt fits its layer with no scroll', () =>
        fitted(async (page) => {
            assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), RESTING), true);
            await page.settle(4);
            assert.equal(await page.evalFn((f) => window.__live.pushPistonPurge(f), PURGE_NEEDED), true);
            await page.settle(4);
            const shown = await layerFits(page);
            assert.equal(shown.notice, 'purgeNeeded');
            assert.ok(shown.clientHeight > 0);
            assert.ok(shown.scrollHeight <= shown.clientHeight,
                `the layer scrolls: ${shown.scrollHeight} > ${shown.clientHeight}`);
        }));

    test('the front switch notice fits its layer with no scroll', () =>
        fitted(async (page) => {
            assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), FRONT_SWITCH), true);
            await page.settle(4);
            const shown = await layerFits(page);
            assert.equal(shown.notice, 'frontSwitch');
            assert.ok(shown.clientHeight > 0);
            assert.ok(shown.scrollHeight <= shown.clientHeight,
                `the layer scrolls: ${shown.scrollHeight} > ${shown.clientHeight}`);
        }));
});

const ERROR_OF = (substate, state = 'error') => ({ state, substate });
const REPORT = 'Report this error to Decent support.';
const RESTART = 'Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch.';
const RESTART_DE1 = 'Turn the machine off and on again to clear it.';
const COMES_BACK = 'If it comes back, contact Decent support.';

const errorPicture = (page) => page.evalFn(() => {
    const root = window.__h.q('live-screen').shadowRoot;
    const banner = root.querySelector('#machine-notice');
    const chip = root.querySelector('ui-status-chip');
    const layer = root.querySelector('.notice-layer');
    const lines = banner ? [...banner.querySelectorAll('.error-line')] : [];
    const tops = lines.map((line) => line.getBoundingClientRect().top);
    return {
        showing: layer ? layer.getAttribute('data-showing') : null,
        notice: banner ? banner.getAttribute('data-notice') : null,
        code: banner ? banner.getAttribute('data-code') : null,
        visible: banner ? banner.getBoundingClientRect().height > 0 : false,
        role: banner ? banner.getAttribute('role') : null,
        tone: banner ? banner.getAttribute('tone') : null,
        actions: banner ? banner.querySelectorAll('[slot="actions"]').length : 0,
        headline: banner ? [...banner.childNodes].filter((n) => n.nodeType === 3)
            .map((n) => n.textContent).join('').trim() : null,
        ids: lines.map((line) => line.getAttribute('data-line')),
        lines: lines.map((line) => line.textContent.trim()),
        cut: layer ? layer.scrollHeight > layer.clientHeight || layer.scrollWidth > layer.clientWidth
            || lines.some((line) => line.getBoundingClientRect().right > window.innerWidth) : null,
        ownRows: tops.every((top, i) => i === 0 || top > tops[i - 1]),
        remedy: root.querySelector('#machine-remedy')?.textContent.trim() ?? null,
        chip: chip ? chip.textContent.trim() : null,
        chipTone: chip ? chip.getAttribute('tone') : null,
    };
});

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`live machine error banner @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        const mounted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__live.mount());
            await page.settle(6);
            assert.deepEqual(page.pageErrors, [], 'the screen must mount with its stores attached');
            await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
            await settleHold(page);
            return fn(page);
        });

        const machine = async (page, state) => {
            assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), state), true,
                'the fixture has no recorded frame to build the machine from');
            await page.settle(4);
            return errorPicture(page);
        };

        test('a pump fault names its code and meaning, offers a restart, and asks for a report', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('errorPumpFault'));
                assert.equal(shot.showing, 'machineError');
                assert.equal(shot.notice, 'machineError');
                assert.equal(shot.code, '221');
                assert.equal(shot.visible, true);
                assert.equal(shot.role, 'alert');
                assert.equal(shot.tone, null);
                assert.equal(shot.actions, 0, 'the banner has no dismiss and no action');
                assert.equal(shot.headline, 'Machine Error: Error_PumpFault (221)');
                assert.deepEqual(shot.ids, ['meaning', 'power-cycle', 'comes-back', 'report']);
                assert.deepEqual(shot.lines, ['The pumps do not work. No drink can start.', RESTART, COMES_BACK, REPORT]);
                assert.equal(shot.cut, false, 'the long line is on the screen');
                assert.equal(shot.ownRows, true, 'each line sits on its own row');
                assert.equal(shot.chip, 'Machine error');
                assert.equal(shot.chipTone, 'error');

                const cleared = await machine(page, RESTING);
                assert.equal(cleared.showing, null);
                assert.equal(cleared.notice, null);
                assert.equal(cleared.chip, 'Machine idle');
                assert.equal(cleared.chipTone, 'ok');
            }));

        test('the chip says Heating in the heat-up, and a drink shows its name and no code', () =>
            mounted(async (page) => {
                const chip = async (state, substate) => {
                    const shot = await machine(page, { state, substate });
                    return [shot.chip, shot.chipTone];
                };
                assert.deepEqual(await chip('idle', 'preparingForShot'), ['Heating', 'busy']);
                assert.deepEqual(await chip('steam', 'preparingForShot'), ['Heating', 'busy']);
                assert.deepEqual(await chip('steam', 'pouring'), ['Steaming', 'active']);
                assert.deepEqual(await chip('idle', 'idle'), ['Machine idle', 'ok']);
                assert.deepEqual(await chip('hotWater', 'pouring'), ['Hot Water', 'active']);
                assert.deepEqual(await chip('flush', 'pouring'), ['Flush', 'active']);
                assert.deepEqual(await chip('busy', 'idle'), ['Busy', 'busy']);
            }));

        test('a boot fill error shows its first action and no restart line', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('errorBootFill'));
                assert.equal(shot.headline, 'Machine Error: Error_BootFill (216)');
                assert.deepEqual(shot.lines, [
                    'The start-up water test found no pressure. There may be no water, or a leak.',
                    'Check that the water tank is full, and look for leaks.',
                    REPORT,
                ]);
                assert.ok(!shot.lines.includes(RESTART));
            }));

        test('the switch setting error shows its first action and no restart line', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('errorDip'));
                assert.equal(shot.headline, 'Machine Error: Error_DIP (207)');
                assert.deepEqual(shot.ids, ['meaning', 'action', 'report']);
                assert.equal(shot.lines[1], 'Update the firmware, or ask Decent support to change the switch setting.');
            }));

        test('no mains power in the idle state shows the banner with its first action', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('errorNoAC', 'idle'));
                assert.equal(shot.showing, 'machineError');
                assert.equal(shot.headline, 'Machine Error: Error_NoAC (217)');
                assert.deepEqual(shot.lines, [
                    'The heater has no power. The mains power is off or the power board does not answer.',
                    'Check the mains power. The error clears by itself when the power is back.',
                    REPORT,
                ]);
                assert.equal(shot.chip, 'Machine error');
            }));

        test('the front switch in the idle state keeps its own notice', () =>
            mounted(async (page) => {
                const shot = await machine(page, FRONT_SWITCH);
                assert.equal(shot.showing, 'frontSwitch');
                assert.equal(shot.notice, 'frontSwitch');
                assert.deepEqual(shot.lines, []);
                assert.equal(shot.chip, 'Front switch off');
            }));

        test('the front switch in the error state shows the front switch words, with no restart line', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('errorFrontSwitchOff'));
                assert.equal(shot.notice, 'machineError');
                assert.equal(shot.headline, 'Front switch is off');
                assert.deepEqual(shot.lines, [
                    'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.',
                    REPORT,
                ]);
            }));

        test('an unknown substate shows its name as it came, and no restart line', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('errorSomethingNew'));
                assert.equal(shot.notice, 'machineError');
                assert.equal(shot.code, null);
                assert.equal(shot.headline, 'Machine Error');
                assert.deepEqual(shot.ids, ['substate', 'meaning', 'report']);
                assert.deepEqual(shot.lines, ['errorSomethingNew', 'The machine did not report a known cause.', REPORT]);
                assert.equal(shot.chip, 'Machine error');
            }));

        test('the idle substate in the error state shows the unknown cause', () =>
            mounted(async (page) => {
                const shot = await machine(page, ERROR_OF('idle'));
                assert.equal(shot.headline, 'Machine Error');
                assert.deepEqual(shot.lines, ['The machine did not report a known cause.', REPORT]);
                assert.equal(shot.chip, 'Machine error');
                assert.equal(shot.chipTone, 'error');
            }));

        test('the banner wins over out of water, and out of water shows again when the error ends', () =>
            mounted(async (page) => {
                const both = await machine(page, ERROR_OF('errorNoAC', 'needsWater'));
                assert.equal(both.showing, 'machineError');
                assert.equal(both.chip, 'Machine error');
                const dry = await machine(page, OUT_OF_WATER);
                assert.equal(dry.showing, 'outOfWater');
                assert.equal(dry.notice, 'outOfWater');
                assert.deepEqual(dry.lines, []);
            }));

        test('a new substate in the error state shows the new code', () =>
            mounted(async (page) => {
                assert.equal((await machine(page, ERROR_OF('errorPumpFault'))).code, '221');
                const next = await machine(page, ERROR_OF('errorPumpSilent'));
                assert.equal(next.code, '222');
                assert.equal(next.headline, 'Machine Error: Error_PumpSilent (222)');
            }));

        test('a connection alert hides the banner, and a stale feed shows none', () =>
            mounted(async (page) => {
                await machine(page, ERROR_OF('errorPumpFault'));
                await page.evalFn((frame) => window.__live.pushDevices(frame, 'unavailable'), READY);
                await settleHold(page);
                await page.settle(4);
                const hidden = await errorPicture(page);
                assert.equal(hidden.showing, 'connection');
                assert.equal(hidden.visible, false);
                await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
                await settleHold(page);
                await page.evalFn(() => window.__live.setMachineFeedStatus('stale'));
                await page.settle(4);
                const stale = await errorPicture(page);
                assert.equal(stale.notice, null);
                assert.equal(stale.chip, 'No reading');
            }));

        const machineClass = async (page, list) => {
            const answer = await page.evalFn((entries) => window.__live.loadCapabilities(entries), list);
            await page.settle(4);
            return answer;
        };

        test('on a DE1, no mains power shows the front button words, with no report and no restart line', () =>
            mounted(async (page) => {
                assert.equal(await machineClass(page, []), 'de1');
                const shot = await machine(page, ERROR_OF('errorNoAC'));
                assert.equal(shot.showing, 'machineError');
                assert.equal(shot.notice, 'machineError');
                assert.equal(shot.code, '217');
                assert.equal(shot.visible, true);
                assert.equal(shot.headline, 'Machine Error: Error_NoAC (217)');
                assert.deepEqual(shot.ids, ['meaning', 'action']);
                assert.deepEqual(shot.lines, ['The front button is off.', 'Turn the front button on.']);
                assert.equal(shot.ownRows, true, 'each line sits on its own row');
                assert.equal(shot.chip, 'Machine error');
            }));

        test('on a DE1, the switch setting error holds the machine in the error state', () =>
            mounted(async (page) => {
                assert.equal(await machineClass(page, []), 'de1');
                const shot = await machine(page, ERROR_OF('errorDip'));
                assert.equal(shot.headline, 'Machine Error: Error_DIP (207)');
                assert.deepEqual(shot.ids, ['meaning', 'action', 'report']);
                assert.deepEqual(shot.lines, [
                    'A switch setting inside the machine holds it in the error state.',
                    'Update the firmware, or ask Decent support to change the switch setting.',
                    REPORT,
                ]);
            }));

        test('on a DE1, a pump fault keeps its own restart line and the report line', () =>
            mounted(async (page) => {
                assert.equal(await machineClass(page, []), 'de1');
                const shot = await machine(page, ERROR_OF('errorPumpFault'));
                assert.deepEqual(shot.lines, ['The pumps do not work. No drink can start.', RESTART_DE1, COMES_BACK, REPORT]);
            }));

        test('on a Bengle, the two errors keep the Bengle words', () =>
            mounted(async (page) => {
                assert.equal(await machineClass(page, ['cupWarmer']), 'bengle');
                const noAc = await machine(page, ERROR_OF('errorNoAC'));
                assert.deepEqual(noAc.lines, [
                    'The heater has no power. The mains power is off or the power board does not answer.',
                    'Check the mains power. The error clears by itself when the power is back.',
                    REPORT,
                ]);
                const dip = await machine(page, ERROR_OF('errorDip'));
                assert.equal(dip.lines[0], 'A switch setting inside the machine allows only a firmware update.');
            }));

        test('with no capability answer, the machine is not known and the Bengle words show', () =>
            mounted(async (page) => {
                assert.equal(await page.evalFn(() => window.__live.boot.capabilities.machineClass()), null);
                const shot = await machine(page, ERROR_OF('errorNoAC'));
                assert.equal(shot.lines[0],
                    'The heater has no power. The mains power is off or the power board does not answer.');
                assert.equal(shot.lines.at(-1), REPORT);
            }));

        test('the banner changes to the DE1 words when the capability answer arrives', () =>
            mounted(async (page) => {
                const before = await machine(page, ERROR_OF('errorNoAC'));
                assert.equal(before.lines.at(-1), REPORT);
                assert.equal(await machineClass(page, []), 'de1');
                const after = await errorPicture(page);
                assert.deepEqual(after.lines, ['The front button is off.', 'Turn the front button on.']);
            }));
    });
}

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`live machine error banner with the app fit @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        const fitted = (fn) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__live.mount());
            await page.settle(6);
            assert.ok(await page.fitScale() > 0);
            assert.deepEqual(page.pageErrors, [], 'the screen must mount with its stores attached');
            await page.evalFn((frame) => window.__live.pushDevices(frame), READY);
            await settleHold(page);
            return fn(page);
        });

        const machine = async (page, state) => {
            assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s), state), true,
                'the fixture has no recorded frame to build the machine from');
            await page.settle(4);
            return errorPicture(page);
        };

        const useLanguage = async (page, language) => {
            assert.ok(await page.evalFn(async (code) => {
                const { translations } = await import('/src/lib/i18n.js');
                const { strings } = await (await fetch(`/i18n/${code}.json`)).json();
                translations.set(code, strings);
                return translations.language === code;
            }, language), `the ${language} strings were not installed`);
        };

        const assertFits = async (page) => {
            const fit = await page.evalFn(() => {
                const root = window.__h.q('live-screen').shadowRoot;
                const layer = root.querySelector('.notice-layer');
                const banner = root.querySelector('#machine-notice');
                const face = banner.shadowRoot.querySelector('.banner').getBoundingClientRect();
                const lines = [...banner.querySelectorAll('.error-line')]
                    .map((line) => line.getBoundingClientRect());
                const card = root.querySelector('#live-chart').getBoundingClientRect();
                return {
                    scrollHeight: layer.scrollHeight,
                    clientHeight: layer.clientHeight,
                    inside: lines.every((r) => r.bottom <= face.bottom + 0.5 && r.right <= face.right + 0.5),
                    faceBottom: face.bottom,
                    cardBottom: card.bottom,
                };
            });
            assert.ok(fit.clientHeight > 0);
            assert.ok(fit.scrollHeight <= fit.clientHeight,
                `the layer scrolls: ${fit.scrollHeight} > ${fit.clientHeight}`);
            assert.equal(fit.inside, true, 'a line runs out of the banner');
            assert.ok(fit.faceBottom <= fit.cardBottom,
                `the banner runs out of the chart card: ${fit.faceBottom} > ${fit.cardBottom}`);
        };

        for (const language of ['en', 'de', 'fr']) {
            for (const substate of ['errorBootFill', 'errorNoAC', 'errorPumpNeedsCalibration', 'errorPumpFault']) {
                test(`the ${substate} banner fits its layer with no scroll (${language})`, () =>
                    fitted(async (page) => {
                        await useLanguage(page, language);
                        const shot = await machine(page, ERROR_OF(substate));
                        assert.equal(shot.notice, 'machineError');
                        await assertFits(page);
                    }));
            }
        }

        for (const language of ['en', 'de', 'fr']) {
            for (const substate of ['errorNoAC', 'errorDip']) {
                test(`the ${substate} banner on a DE1 fits its layer with no scroll (${language})`, () =>
                    fitted(async (page) => {
                        await useLanguage(page, language);
                        assert.equal(await page.evalFn(() => window.__live.loadCapabilities([])), 'de1');
                        const shot = await machine(page, ERROR_OF(substate));
                        assert.equal(shot.notice, 'machineError');
                        await assertFits(page);
                    }));
            }
        }
    });
}
