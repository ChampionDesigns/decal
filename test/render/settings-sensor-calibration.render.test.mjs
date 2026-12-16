import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

const READINGS = Object.freeze({
    pressure: 6.1, targetPressure: 9,
    flow: 2.2, targetFlow: 4,
    groupTemperature: 92.5, targetGroupTemperature: 94,
});

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the Sensors calibration page @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        let page;

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__settings.mount({ canManage: true }).then(() => true));
            assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        });

        after(async () => { await page?.close(); });

        const serve = async (entries) => {
            await page.evalFn((e) => window.__settings.capabilities(e).then(() => true), entries);
            await page.settle();
        };

        const show = async () => {
            await page.evalFn(async () => {
                await window.__settings.selectCategory('calibration');
                await window.__settings.selectLeaf('calibration-sensors');
                return true;
            });
            await page.settle();
        };

        const view = () => page.evalFn(() => {
            const screen = window.__settings.screen();
            const leaf = window.__settings.bespokeEl();
            const root = leaf?.shadowRoot ?? null;
            const text = (id) => root?.getElementById(id)?.textContent?.trim() ?? null;
            const button = (id) => {
                const el = root?.getElementById(id);
                return el ? { disabled: el.disabled === true } : null;
            };
            const pane = screen.shadowRoot.getElementById('leaf-pane');
            const stepperOf = (id) => {
                const el = root?.getElementById(id) ?? null;
                return el ? { min: el.min, max: el.max, step: el.step, value: el.value } : null;
            };
            const box = leaf?.getBoundingClientRect();
            return {
                selected: screen.leafId,
                listed: [...screen.shadowRoot.querySelectorAll('ui-nav-row, ui-subnav-row')]
                    .some((row) => row.dataset.id === 'calibration-sensors'),
                empty: Boolean(root?.getElementById('sensor-empty')),
                blocks: root ? [...root.querySelectorAll('section[id^="sensor-"]')].map((el) => el.id) : [],
                pressure: {
                    current: text('sensor-pressure-current'),
                    factory: text('sensor-pressure-factory'),
                    live: text('sensor-pressure-live'),
                    captured: text('sensor-pressure-captured'),
                    preview: text('sensor-pressure-preview'),
                    status: text('sensor-pressure-status'),
                    capture: button('sensor-pressure-capture'),
                    calibrate: button('sensor-pressure-calibrate'),
                    reset: button('sensor-pressure-reset'),
                },
                temperatureLive: text('sensor-temperature-live'),
                temperatureCurrent: text('sensor-temperature-current'),
                temperature: {
                    captured: text('sensor-temperature-captured'),
                    preview: text('sensor-temperature-preview'),
                    calibrate: button('sensor-temperature-calibrate'),
                },
                stepper: stepperOf('sensor-pressure-reference'),
                temperatureStepper: stepperOf('sensor-temperature-reference'),
                confirmOpen: root?.getElementById('sensor-confirm')?.open === true,
                width: box ? box.width : 0,
                paneWidth: pane ? pane.getBoundingClientRect().width : 0,
                scrollsInline: pane ? pane.scrollWidth > pane.clientWidth + 1 : false,
                server: window.__settings.sensorCalibration(),
            };
        });

        const click = (id) => page.evalFn(async (target) => {
            const leaf = window.__settings.bespokeEl();
            leaf.shadowRoot.getElementById(target).click();
            await new Promise((r) => setTimeout(r, 60));
            await leaf.updateComplete;
            return true;
        }, id);

        const enter = (id, value) => page.evalFn(async (target, typed) => {
            const leaf = window.__settings.bespokeEl();
            leaf.shadowRoot.getElementById(target)
                .dispatchEvent(new CustomEvent('change', { detail: { value: typed }, bubbles: true, composed: true }));
            await leaf.updateComplete;
            return true;
        }, id, value);

        const dialog = (answer) => page.evalFn(async (which) => {
            const leaf = window.__settings.bespokeEl();
            const el = leaf.shadowRoot.getElementById('sensor-confirm');
            const asked = {
                open: el?.open === true,
                tone: el?.getAttribute('tone') ?? null,
                question: el?.question ?? '',
                detail: el?.detail ?? '',
            };
            if (el && which) {
                el.dispatchEvent(new CustomEvent(which, { bubbles: true, composed: true }));
                for (let i = 0; i < 20; i += 1) {
                    await new Promise((r) => setTimeout(r, 30));
                    if (window.__settings.stores().sensorCalibration.get().writing === null) break;
                }
                await leaf.updateComplete;
            }
            return asked;
        }, answer);

        test('with the machine class not known, the page says it is not available and reads nothing', async () => {
            await serve(null);
            await show();
            const seen = await view();
            assert.equal(seen.listed, true, 'an unknown class hides no leaf');
            assert.equal(seen.empty, true);
            assert.deepEqual(seen.server.wire, []);
        });

        test('on a Bengle the page is not offered and no calibration request goes out', async () => {
            await serve(['ledStrip']);
            await show();
            const seen = await view();
            assert.equal(seen.listed, false);
            assert.notEqual(seen.selected, 'calibration-sensors');
            assert.deepEqual(seen.server.wire, []);
        });

        test('on a DE1 the page reads temperature and pressure, current and factory, and shows the factors', async () => {
            await serve([]);
            await show();
            const seen = await view();
            assert.equal(seen.listed, true);
            assert.equal(seen.empty, false);
            assert.deepEqual(seen.blocks.filter((id) => /^sensor-(temperature|pressure|flow)$/.test(id)),
                ['sensor-temperature', 'sensor-pressure'], 'no flow block');
            assert.deepEqual(seen.server.wire, [
                'GET /machine/calibration/temperature', 'GET /machine/calibration/temperature',
                'GET /machine/calibration/pressure', 'GET /machine/calibration/pressure',
            ]);
            assert.equal(seen.pressure.current, '1.0000');
            assert.equal(seen.pressure.factory, '1.0000');
            assert.match(seen.temperatureCurrent, /^\+0\.00 /);
            assert.equal(seen.pressure.capture.disabled, true, 'no reading, nothing to capture');
            assert.equal(seen.pressure.calibrate.disabled, true);
            assert.equal(seen.pressure.reset.disabled, true, 'the stored value is the factory value');
        });

        test('the page shows the machine reading, not the setpoint', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            const seen = await view();
            assert.match(seen.pressure.live, /^6\.10 /);
            assert.match(seen.temperatureLive, /^92\.5 /);
            assert.equal(seen.pressure.capture.disabled, false);
        });

        test('a capture offers a reference inside the band, and Calibrate waits for the user to enter one', async () => {
            await click('sensor-pressure-capture');
            const seen = await view();
            assert.match(seen.pressure.captured, /^6\.10 /);
            assert.deepEqual(seen.stepper, { min: 4.58, max: 8.11, step: 0.01, value: 6.1 });
            assert.equal(seen.pressure.preview, 'Enter the reference value.');
            assert.equal(seen.pressure.calibrate.disabled, true, 'the captured reading is not a reference');
            await click('sensor-pressure-calibrate');
            const untouched = await view();
            assert.equal(untouched.confirmOpen, false);
            assert.deepEqual(untouched.server.puts, []);

            await enter('sensor-pressure-reference', 6.4);
            const typed = await view();
            assert.equal(typed.pressure.preview, '1.0000 becomes 1.0492');
            assert.equal(typed.pressure.calibrate.disabled, false);
        });

        test('Calibrate asks first, with the current and the new factor, and Cancel sends nothing', async () => {
            await click('sensor-pressure-calibrate');
            const asked = await dialog('cancel');
            assert.equal(asked.open, true);
            assert.equal(asked.tone, 'destructive');
            assert.match(asked.detail, /1\.0000/);
            assert.match(asked.detail, /1\.0492/);
            const seen = await view();
            assert.deepEqual(seen.server.puts, []);
        });

        test('one confirm sends one write with the captured reading and the reference', async () => {
            await click('sensor-pressure-calibrate');
            await dialog('confirm');
            const seen = await view();
            assert.deepEqual(seen.server.puts, [{ target: 'pressure', de1ReportedValue: 6.1, measuredValue: 6.4 }]);
            assert.equal(seen.pressure.current, '1.0492', 'the page read the target again');
            assert.equal(seen.pressure.captured, '—', 'a capture is spent by its write');
            assert.equal(seen.pressure.status, 'The machine took the new value.');
            assert.equal(seen.pressure.reset.disabled, false);
        });

        test('Reset to factory asks first, then writes the stored value against the factory value', async () => {
            await click('sensor-pressure-reset');
            const asked = await dialog('confirm');
            assert.equal(asked.open, true);
            assert.match(asked.detail, /1\.0492/);
            assert.match(asked.detail, /1\.0000/);
            const seen = await view();
            assert.equal(seen.server.puts.length, 2);
            const reset = seen.server.puts[1];
            assert.equal(reset.target, 'pressure');
            assert.equal(reset.measuredValue, 1);
            assert.ok(Math.abs(reset.de1ReportedValue - 6.4 / 6.1) < 1e-9);
            assert.equal(seen.pressure.current, '1.0000');
            assert.equal(seen.pressure.reset.disabled, true);
        });

        test('a machine forget closes an open confirm and the page reads the machine again', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            await click('sensor-pressure-capture');
            await enter('sensor-pressure-reference', 6.2);
            await click('sensor-pressure-calibrate');
            const before = await view();
            const reads = before.server.wire.length;
            const open = await page.evalFn(async () => {
                const leaf = window.__settings.bespokeEl();
                const was = leaf.shadowRoot.getElementById('sensor-confirm').open === true;
                window.__settings.stores().sensorCalibration.forget();
                for (let i = 0; i < 20; i += 1) {
                    await new Promise((r) => setTimeout(r, 30));
                    await leaf.updateComplete;
                    if (window.__settings.stores().sensorCalibration.get().targets.pressure.load === 'ready') break;
                }
                const el = leaf.shadowRoot.getElementById('sensor-confirm');
                el.dispatchEvent(new CustomEvent('confirm', { bubbles: true, composed: true }));
                await new Promise((r) => setTimeout(r, 60));
                return { was, now: el.open === true };
            });
            assert.deepEqual(open, { was: true, now: false });
            const seen = await view();
            assert.equal(seen.server.wire.length - reads, 4, 'one read of each sensor, current and factory');
            assert.equal(seen.server.puts.length, 2, 'the confirm from before the forget sent nothing');
            assert.equal(seen.pressure.current, '1.0000');
        });

        test('a temperature reference typed in error cannot be sent', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            await click('sensor-temperature-capture');
            const seen = await view();
            assert.match(seen.temperature.captured, /^92\.5 /);
            assert.deepEqual(seen.temperatureStepper, { min: 87.5, max: 97.5, step: 0.1, value: 92.5 });
            await enter('sensor-temperature-reference', 9.25);
            const typo = await view();
            assert.equal(typo.temperature.preview, 'The reference is too far from the machine reading. Check the reference.');
            assert.equal(typo.temperature.calibrate.disabled, true);
            const puts = typo.server.puts.length;
            await click('sensor-temperature-calibrate');
            const after = await view();
            assert.equal(after.confirmOpen, false);
            assert.equal(after.server.puts.length, puts);
        });

        test('a temperature reference more than five degrees from the capture cannot be sent', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            await click('sensor-temperature-capture');
            for (const refused of [97.6, 87.4]) {
                await enter('sensor-temperature-reference', refused);
                const seen = await view();
                assert.equal(seen.temperature.preview, 'The reference is too far from the machine reading. Check the reference.', String(refused));
                assert.equal(seen.temperature.calibrate.disabled, true, String(refused));
                const puts = seen.server.puts.length;
                await click('sensor-temperature-calibrate');
                const after = await view();
                assert.equal(after.confirmOpen, false, String(refused));
                assert.equal(after.server.puts.length, puts, String(refused));
            }
        });

        test('a temperature reference five degrees from the capture can be sent', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            await click('sensor-temperature-capture');
            await enter('sensor-temperature-reference', 87.5);
            const low = await view();
            assert.match(low.temperature.preview, / becomes /);
            assert.equal(low.temperature.calibrate.disabled, false);
            await enter('sensor-temperature-reference', 97.5);
            const high = await view();
            assert.match(high.temperature.preview, / becomes /);
            assert.equal(high.temperature.calibrate.disabled, false);
            const before = high.server.puts.length;
            await click('sensor-temperature-calibrate');
            await dialog('confirm');
            const sent = await view();
            assert.deepEqual(sent.server.puts.slice(before),
                [{ target: 'temperature', de1ReportedValue: 92.5, measuredValue: 97.5 }]);
        });

        test('a feed that stops clears the machine reading', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            assert.match((await view()).pressure.live, /^6\.10 /);
            await page.evalFn(() => window.__settings.machineReadings(null));
            await page.settle();
            const seen = await view();
            assert.equal(seen.pressure.live, '—');
            assert.equal(seen.pressure.capture.disabled, true);
        });

        test('a capture taken before the feed stops is gone when it comes back, and the page asks for a new one', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            await click('sensor-pressure-capture');
            await enter('sensor-pressure-reference', 6.2);
            const before = await view();
            assert.match(before.pressure.captured, /^6\.10 /);
            assert.equal(before.pressure.calibrate.disabled, false);

            await page.evalFn(() => window.__settings.machineReadings(null));
            await page.settle();
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            const seen = await view();
            assert.equal(seen.pressure.captured, '—');
            assert.equal(seen.pressure.calibrate.disabled, true);
            assert.equal(seen.pressure.capture.disabled, false);
            await click('sensor-pressure-calibrate');
            assert.equal((await view()).confirmOpen, false);
            assert.equal((await view()).server.puts.length, before.server.puts.length);
        });

        test('an open Calibrate question closes when the feed stops, and a confirm sends nothing', async () => {
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
            await click('sensor-pressure-capture');
            await enter('sensor-pressure-reference', 6.2);
            await click('sensor-pressure-calibrate');
            const before = await view();
            assert.equal(before.confirmOpen, true);

            await page.evalFn(() => window.__settings.machineReadings(null));
            await page.settle();
            const after = await dialog('confirm');
            assert.equal(after.open, false);
            const seen = await view();
            assert.equal(seen.confirmOpen, false);
            assert.equal(seen.server.puts.length, before.server.puts.length);
            await page.evalFn((r) => window.__settings.machineReadings(r), READINGS);
            await page.settle();
        });

        test('the page fits the pane and does not scroll sideways', async () => {
            const seen = await view();
            assert.ok(seen.width > 0 && seen.width <= seen.paneWidth + 0.51,
                `page ${seen.width} wider than pane ${seen.paneWidth}`);
            assert.equal(seen.scrollsInline, false);
            assert.deepEqual(page.pageErrors, []);
        });
    });
}
