/**
 * A lever step in the Steps tab, driven as a user drives it: a press on the target opens the
 * lever dialog, and a press on a number in the dialog opens the keypad for that number.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import {
    editingProfile, matrixStep, mountEditor, seatProfile, selectPanel,
} from '../harness/editor.js';
import { AUTHORING_RANGES, LEVER_PRESETS } from '../../src/lib/profile-modes.js';

const geometry = GATE_A_GEOMETRIES[0];

const LEVER = Object.freeze({
    name: 'Lever pull',
    pump: 'lever',
    transition: 'fast',
    exit: null,
    volume: 0,
    seconds: 25,
    weight: 0,
    temperature: 92,
    sensor: 'coffee',
    pressure: 8,
    leverSpring: 0.4,
    leverGive: 0.8,
    limiter: { value: 0, range: 0.6 },
});

const PROFILE = editingProfile([{ ...LEVER }, matrixStep({ pump: 'pressure', pressure: 9, flow: undefined })]);

const SCREEN = 'editor-screen';
const MATRIX = `${SCREEN} >>> #matrix`;
const OVERLAYS = `${SCREEN} >>> editor-overlays`;
const DIALOG = `${OVERLAYS} >>> #lever`;
const PAD = `${OVERLAYS} >>> #numpad`;
const target = (index, part = 'value') => `${MATRIX} >>> [data-cell="target-${index}"] > ui-stepper >>> #${part}`;
const field = (id) => `${DIALOG} >>> #${id}`;

const FIELDS = Object.freeze([
    { id: 'p0', key: 'pressure', range: AUTHORING_RANGES.leverP0, typed: '7.5', want: 7.5 },
    { id: 'spring', key: 'leverSpring', range: AUTHORING_RANGES.leverSpring, typed: '1.2', want: 1.2 },
    { id: 'give', key: 'leverGive', range: AUTHORING_RANGES.leverGive, typed: '2.1', want: 2.1 },
]);

const overlays = (page) => page.evalFn((sel) => {
    const region = window.__h.need(sel);
    const flag = (id) => region.renderRoot.querySelector(id)?.open === true;
    return { numpad: flag('#numpad'), exit: flag('#exit'), lever: flag('#lever') };
}, OVERLAYS);

const draftStep = (page, index = 0) => page.evalFn(
    (sel, i) => ({ ...window.__h.need(sel)._draft.steps[i] }), SCREEN, index,
);

const dialogDraft = (page) => page.evalFn((sel) => window.__h.need(sel).draft, DIALOG);

const stepperValue = (page, sel) => page.evalFn((s) => window.__h.need(s).value, sel);

const focusIsOn = (page, selector) => page.evalFn(
    (sel) => window.__h.deepActiveElement() === window.__h.need(sel), selector,
);

const padLimits = (page) => page.evalFn((sel) => {
    const pad = window.__h.need(sel);
    const entry = pad.limits?.[pad.limitKey] ?? null;
    return entry ? { min: entry.min, max: entry.max, step: entry.step, unit: entry.unit } : null;
}, PAD);

async function press(page, selector) {
    await page.evalFn((sel) => {
        window.__h.need(sel).scrollIntoView({ block: 'center', inline: 'nearest' });
        return true;
    }, selector);
    await page.settle(2);
    await page.click(selector);
    await page.settle(4);
}

async function typePad(page, digits) {
    for (const digit of String(digits)) {
        await page.click(`${PAD} >>> #key-${digit === '.' ? 'decimal' : digit}`);
    }
    await page.click(`${PAD} >>> #confirm`);
    await page.settle(4);
}

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

describe('a lever step: the target opens the lever dialog', () => {
    const staged = (fn) => browser.withPage({ geometry }, async (page) => {
        await mountEditor(page, { matrix: null, fields: 0 });
        await seatProfile(page, { profile: structuredClone(PROFILE) });
        await fn(page);
        assert.deepEqual(page.pageErrors, []);
    });

    test('a press on the lever target opens the lever dialog for that step, not the keypad',
        () => staged(async (page) => {
            await press(page, target(0));
            const state = await overlays(page);
            assert.equal(state.lever, true, 'the lever dialog did not open');
            assert.equal(state.numpad, false, 'the keypad opened on a lever target');
            assert.equal(await page.evalFn((sel) => window.__h.need(sel).index, DIALOG), 0);
        }));

    test('a press on a pressure target still opens the keypad',
        () => staged(async (page) => {
            await press(page, target(1));
            const state = await overlays(page);
            assert.equal(state.numpad, true, 'the keypad did not open on a pressure target');
            assert.equal(state.lever, false);
        }));

    for (const row of FIELDS) {
        test(`in the dialog, a press on ${row.id} opens the keypad with its own range, and a typed value goes into the draft`,
            () => staged(async (page) => {
                await press(page, target(0));
                await press(page, `${field(row.id)} >>> #value`);
                let state = await overlays(page);
                assert.equal(state.numpad, true, `${row.id}: the keypad did not open`);
                assert.equal(state.lever, false, `${row.id}: the dialog stayed open under the keypad`);
                const limits = await padLimits(page);
                assert.equal(limits.min, row.range.min, `${row.id}: keypad min`);
                assert.equal(limits.max, row.range.max, `${row.id}: keypad max`);
                assert.equal(limits.step, row.range.step, `${row.id}: keypad step`);

                await typePad(page, row.typed);
                state = await overlays(page);
                assert.equal(state.lever, true, `${row.id}: the dialog did not come back after the keypad`);
                assert.equal(state.numpad, false);
                const draft = await dialogDraft(page);
                assert.equal(draft[row.key], row.want, `${row.id}: the typed value is not in the draft`);
                assert.equal(await stepperValue(page, field(row.id)), row.want,
                    `${row.id}: the dialog does not show the typed value`);
                for (const other of FIELDS.filter((f) => f !== row)) {
                    assert.equal(draft[other.key], LEVER[other.key], `${row.id}: ${other.key} moved`);
                }
                assert.equal((await draftStep(page)).pressure, LEVER.pressure,
                    'the profile changed before the dialog was applied');
            }));

        test(`Cancel on the ${row.id} keypad leaves the dialog draft as it was`,
            () => staged(async (page) => {
                await press(page, target(0));
                const before = await dialogDraft(page);
                await press(page, `${field(row.id)} >>> #value`);
                await page.click(`${PAD} >>> #key-1`);
                await page.press('Escape');
                await page.settle(4);
                const state = await overlays(page);
                assert.equal(state.lever, true, 'the dialog did not come back after the keypad was cancelled');
                assert.deepEqual(await dialogDraft(page), before);
            }));
    }

    test('apply writes all three values to the step, and the matrix target and the feel note show them',
        () => staged(async (page) => {
            await press(page, target(0));
            for (const row of FIELDS) {
                await press(page, `${field(row.id)} >>> #value`);
                await typePad(page, row.typed);
            }
            await press(page, `${DIALOG} >>> #confirm`);
            assert.equal((await overlays(page)).lever, false, 'Done did not close the dialog');
            const step = await draftStep(page);
            for (const row of FIELDS) assert.equal(step[row.key], row.want, `${row.key} was not applied`);
            const stepper = `${MATRIX} >>> [data-cell="target-0"] > ui-stepper`;
            assert.equal(await stepperValue(page, stepper), 7.5, 'the matrix target does not show the new P0');
            const note = await page.evalFn((sel) => window.__h.need(sel).note, stepper);
            assert.ok(!note, `a custom feel must show no preset word, got "${note}"`);

            await press(page, target(0));
            await press(page, `${DIALOG} >>> #preset >>> #item-1`);
            await press(page, `${DIALOG} >>> #confirm`);
            const gentle = await draftStep(page);
            assert.equal(gentle.leverSpring, LEVER_PRESETS.GENTLE.leverSpring);
            assert.equal(gentle.leverGive, LEVER_PRESETS.GENTLE.leverGive);
            assert.equal(gentle.pressure, 7.5);
            assert.equal(await page.evalFn((sel) => window.__h.need(sel).note, stepper), 'gentle',
                'the feel note does not follow the applied preset');
        }));

    test('dialog Cancel changes nothing, after a keypad edit too',
        () => staged(async (page) => {
            await press(page, target(0));
            await press(page, `${field('p0')} >>> #value`);
            await typePad(page, '5');
            await press(page, `${DIALOG} >>> #cancel`);
            assert.equal((await overlays(page)).lever, false);
            assert.deepEqual(await draftStep(page), { ...LEVER, limiter: { ...LEVER.limiter } });
        }));

    test('a preset press sets spring and give and leaves P0 as typed',
        () => staged(async (page) => {
            await press(page, target(0));
            await press(page, `${field('p0')} >>> #value`);
            await typePad(page, '6.5');
            const names = Object.keys(LEVER_PRESETS);
            for (const [index, name] of names.entries()) {
                await press(page, `${DIALOG} >>> #preset >>> #item-${index}`);
                const draft = await dialogDraft(page);
                assert.equal(draft.leverSpring, LEVER_PRESETS[name].leverSpring, `${name} spring`);
                assert.equal(draft.leverGive, LEVER_PRESETS[name].leverGive, `${name} give`);
                assert.equal(draft.pressure, 6.5, `${name} moved P0`);
            }
        }));

    test('the + and - keys of a lever target step P0 directly and open no dialog',
        () => staged(async (page) => {
            await press(page, target(0, 'increment'));
            let state = await overlays(page);
            assert.equal(state.lever, false, '+ opened the lever dialog');
            assert.equal(state.numpad, false, '+ opened the keypad');
            assert.equal((await draftStep(page)).pressure, LEVER.pressure + AUTHORING_RANGES.leverP0.step);
            await press(page, target(0, 'decrement'));
            state = await overlays(page);
            assert.equal(state.lever, false);
            assert.equal((await draftStep(page)).pressure, LEVER.pressure);
        }));

    test('the Review tab sentence opens the same dialog',
        () => staged(async (page) => {
            await selectPanel(page, 'review');
            await press(page, `${SCREEN} >>> #review-panel >>> .seg-lev`);
            assert.equal((await overlays(page)).lever, true, 'the review sentence did not open the lever dialog');
            assert.equal(await page.evalFn((sel) => window.__h.need(sel).index, DIALOG), 0);
            assert.equal(await page.exists(`${field('p0')} >>> #value`), true, 'P0 is not editable from the review route');
        }));

    test('the dialog has a help button beside P0, spring, give and the presets, and each shows its own text',
        () => staged(async (page) => {
            await press(page, target(0));
            const texts = await page.evalFn(async () => {
                const mod = await import('/src/screens/editor-lever-dialog.js');
                return { ...mod.LEVER_HELP };
            });
            assert.deepEqual(texts, {
                p0: 'The highest pressure of the step. The machine reaches it only at the start, before water '
                    + 'flows. Spring and Give then pull the pressure down from this value, so when water flows '
                    + 'the pressure is always lower. A feel preset does not change this value.',
                spring: 'How fast the pressure drops as water goes through the coffee. The value is the drop '
                    + 'in bar for each 10 mL that the machine delivers. A higher value gives a faster drop.',
                give: 'How much the pressure drops when the flow goes up. The value is the drop in bar for '
                    + 'each 1 mL/s of flow. A higher value lets the flow change the pressure more.',
                preset: 'A preset sets Spring and Give together, and does not change the start pressure. '
                    + 'Classic starts strong and then eases. Gentle has more give, so it is more forgiving '
                    + 'of an uneven puck. Firm has less give, so the pressure follows the curve more closely.',
            });
            for (const [id, text] of Object.entries(texts)) {
                const help = `${DIALOG} >>> #help-${id}`;
                const name = await page.evalFn(
                    (sel) => window.__h.need(sel).renderRoot.querySelector('#trigger').getAttribute('aria-label'), help,
                );
                assert.match(name, /^Help: \S/, `${id}: the help button has no field in its name`);
                await press(page, `${help} >>> #trigger`);
                const open = await page.evalFn((sel) => {
                    const el = window.__h.need(sel);
                    const bubble = el.renderRoot.querySelector('#bubble');
                    const box = bubble.getBoundingClientRect();
                    return { shown: bubble.matches(':popover-open'), text: el.textContent.trim(), height: box.height };
                }, help);
                assert.equal(open.shown, true, `${id}: the help text did not show`);
                assert.equal(open.text, text, `${id}: the help shows other text`);
                assert.ok(open.height > 0, `${id}: the help text has no box`);
                await page.press('Escape');
                await page.settle(3);
                assert.equal(await page.evalFn((sel) => window.__h.need(sel).open, help), false,
                    `${id}: Escape did not hide the help text`);
                assert.equal((await overlays(page)).lever, true, `${id}: Escape on the help closed the dialog too`);
                assert.equal(await focusIsOn(page, `${help} >>> #trigger`), true,
                    `${id}: focus did not return to the help button`);
            }
        }));

    test('a press outside the help text inside the dialog hides it and keeps the dialog open',
        () => staged(async (page) => {
            await press(page, target(0));
            await press(page, `${DIALOG} >>> #help-spring >>> #trigger`);
            await page.click(`${DIALOG} >>> #spring-label`);
            await page.settle(3);
            assert.equal(await page.evalFn((sel) => window.__h.need(sel).open, `${DIALOG} >>> #help-spring`), false);
            assert.equal((await overlays(page)).lever, true);
        }));

    test('keyboard: Enter on the target value opens the dialog, and focus returns to the target when it closes',
        () => staged(async (page) => {
            await page.evalFn((sel) => { window.__h.need(sel).focus(); return true; }, target(0));
            await page.press('Enter');
            await page.settle(4);
            assert.equal((await overlays(page)).lever, true, 'Enter on the target did not open the dialog');
            await page.press('Escape');
            await page.settle(4);
            assert.equal((await overlays(page)).lever, false, 'Escape did not close the dialog');
            const back = await page.eval('window.__h.anchorPath(window.__h.deepActiveElement())');
            assert.equal(await focusIsOn(page, target(0)), true, `focus did not return to the target value: ${back}`);
        }));

    test('after a keypad trip and Done, focus still returns to the target cell',
        () => staged(async (page) => {
            await press(page, target(0));
            await press(page, `${field('give')} >>> #value`);
            await typePad(page, '1');
            await press(page, `${DIALOG} >>> #confirm`);
            const back = await page.eval('window.__h.anchorPath(window.__h.deepActiveElement())');
            assert.equal(await focusIsOn(page, target(0)), true, `focus did not return to the target value: ${back}`);
        }));
});
