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
import { fitStage } from './app-fit-stage.mjs';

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
    const text = (node) => (node ? node.textContent.trim() : null);
    return {
        notice: banner ? banner.getAttribute('data-notice') : null,
        slotted: banner ? [...banner.childNodes].filter((n) => n.nodeType === 3)
            .map((n) => n.textContent).join('').trim() : null,
        cause: text(root.querySelector('#machine-cause')),
        remedy: text(root.querySelector('#machine-remedy')),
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

        test('a supported Bengle with the flag set shows the prompt and its cause, and locks the drinks', () =>
            mounted(async (page) => {
                const shown = await purge(page, PURGE_NEEDED);
                assert.equal(shown.notice, 'purgeNeeded');
                assert.equal(shown.slotted, 'The pump needs a Piston Purge');
                assert.equal(shown.cause, 'Cause: Transport Mode.');
                assert.equal(shown.remedy,
                    'Run the Piston Purge in Settings, under Maintenance. The drink buttons stay off until it is done.');
                assert.equal(shown.chip, 'Piston Purge needed');
                assert.equal(shown.keys, 4);
                assert.equal(shown.disabled, 4, 'every drink button is off while the flag is set');
                assert.deepEqual(shown.titles, Array(4).fill('Off until the Piston Purge is done.'));
                assert.equal(shown.lock, 'Off until the Piston Purge is done.');
                assert.equal(shown.lockData, 'pistonPurgeNeeded');
                assert.equal(shown.lockVisible, true);

                const cleared = await purge(page, PURGE_CLEAR);
                assert.equal(cleared.notice, null);
                assert.equal(cleared.disabled, 0);
                assert.equal(cleared.lock, null);
                assert.equal(cleared.chip, 'Machine idle');
            }));

        test('the pump purge substate alone also shows the prompt', () =>
            mounted(async (page) => {
                await purge(page, PURGE_CLEAR);
                assert.equal(await page.evalFn((s) => window.__live.pushRestingMachine(s),
                    { state: 'idle', substate: 'pumpPurgeNeeded' }), true);
                await page.settle(4);
                const shown = await purgePicture(page);
                assert.equal(shown.notice, 'purgeNeeded');
                assert.equal(shown.disabled, 4);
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
                assert.equal(running.disabled, 4);
            }));

        test('a drink key sends nothing while the flag is set, and the reason shows', () =>
            mounted(async (page) => {
                await purge(page, PURGE_NEEDED);
                for (const key of ['e', 'w', 's', 'f']) {
                    assert.deepEqual(await page.evalFn((k) => window.__live.typeKey(k), key), [], key);
                }
                const shown = await purgePicture(page);
                assert.equal(shown.lock, 'Off until the Piston Purge is done.');
                assert.equal(shown.lockVisible, true);

                await purge(page, PURGE_CLEAR);
                assert.deepEqual(await page.evalFn(() => window.__live.typeKey('e')), ['espresso']);
            }));

        test('a start that a Stop superseded keeps the prompt and the lock', () =>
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
                    'Run the Piston Purge in Settings, under Maintenance. The drink buttons stay off until it is done.');
                assert.equal(shown.chip, 'Piston Purge needed');
                assert.equal(shown.disabled, 4);
                assert.equal(shown.lockData, 'pistonPurgeNeeded');
                assert.equal(shown.lockVisible, true);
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

describe(`live notices with the app fit @ ${BENCH.name} (${BENCH.width}x${BENCH.height})`, () => {
    const fitted = (fn) => browser.withPage({ geometry: BENCH }, async (page) => {
        await page.mount(STAGE, MODULES);
        const fit = await fitStage(page);
        assert.ok(fit.scale < 1, `the bench fit draws the design smaller: ${fit.scale}`);
        await page.evalFn(() => window.__live.mount());
        await page.settle(6);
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
