import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { LANGUAGE_CODES, HELD_BACK_LANGUAGES } from '../../src/lib/i18n.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const LEAF = 'maintenance-machine-descaling';
const GUIDED = ['scaleCalibration', 'guidedDescale'];
const EVERY_PASS = 15;
const NO_REFERENCE = { flowReference: null, offers: EVERY_PASS };
const TWO_OFFERS = { offers: 2 };
const HEATS = 'The machine now heats up. Some water and steam can come out of the steam wand. Keep the jug under it.';
const HEATS_EARLY = 'When the front switch is on, the machine heats up now. Some water and steam can come out of the steam wand. Put a jug under it.';
const OLD_WATER = 'The old water can have acid in it. Do not add fresh water to it.';
const HEATS_UP = 'Warning: After you press Finish, the machine heats up. Hot water and steam can come out of the steam wand. '
    + 'Do not touch it.';
const UPDATE = 'Update the app and the machine firmware first.';

const TRANSLATED = [...LANGUAGE_CODES.filter((code) => code !== 'en'), ...HELD_BACK_LANGUAGES.map(({ code }) => code)];

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the guided descale @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        let page;
        const machine = (name, ...args) => page.evalFn((n, a) => window.__settings.descale(n, ...a), name, args);
        const show = async (leafId) => {
            await page.evalFn(async (l) => {
                await window.__settings.selectCategory('maintenance');
                await window.__settings.selectLeaf(l);
                return true;
            }, leafId);
            await page.settle();
        };
        const serve = async (entries) => {
            await page.evalFn((e) => window.__settings.capabilities(e).then(() => true), entries);
            await page.settle();
        };
        const view = () => page.evalFn(() => {
            const leaf = window.__settings.bespokeEl().shadowRoot;
            const root = leaf.querySelector('settings-descale-page')?.shadowRoot ?? null;
            const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim() ?? null;
            const dialog = root?.getElementById('descale-ask') ?? null;
            const words = document.querySelector('settings-screen').shadowRoot.querySelector('settings-leaf').shadowRoot;
            return {
                caption: text(words.getElementById('leaf-desc')),
                stage: text(root?.getElementById('descale-stage')),
                screen: root?.getElementById('descale')?.dataset.screen ?? null,
                heading: text(root?.getElementById('descale-heading')),
                lines: [...root?.querySelectorAll('.line') ?? []].map(text),
                needs: [...root?.querySelectorAll('ul li') ?? []].map(text),
                flow: text(root?.getElementById('descale-flow')),
                note: text(root?.getElementById('descale-flow-note')),
                steps: [...root?.querySelectorAll('ol li') ?? []].map(text),
                last: text(root?.getElementById('descale-last')),
                lost: text(root?.getElementById('descale-lost')),
                tank: text(root?.getElementById('descale-tank-text')),
                level: text(root?.getElementById('descale-tank-level')),
                minimum: text(root?.getElementById('descale-tank-minimum')),
                marks: [...root?.querySelectorAll('ol li') ?? []].map((el) => el.dataset.mark ?? '-').join(' '),
                off: [...root?.querySelectorAll('.buttons ui-button[disabled]') ?? []].map((el) => el.id),
                buttons: [...root?.querySelectorAll('.buttons ui-button') ?? []].map(text),
                progress: root?.getElementById('descale-progress')?.getAttribute('value-text') ?? null,
                fill: (() => {
                    const track = root?.getElementById('descale-progress');
                    return track ? track.value / track.max : null;
                })(),
                ask: dialog?.open ? {
                    question: dialog.question, detail: dialog.getAttribute('detail'),
                    confirm: dialog.getAttribute('confirm-label'),
                    cancel: dialog.getAttribute('cancel-label'),
                } : null,
                update: text(leaf.getElementById('descale-update')),
                old: leaf.getElementById('descale-start') !== null,
            };
        });
        const until = async (what, check) => {
            const end = Date.now() + 4000;
            let last;
            do {
                last = await view();
                if (check(last)) return last;
                await new Promise((done) => { setTimeout(done, 40); });
            } while (Date.now() < end);
            assert.fail(`${what}: ${JSON.stringify(last)}`);
            return last;
        };
        const fits = async (name) => {
            await page.settle();
            const report = await page.evalFn(() => {
                const pane = document.querySelector('settings-screen').shadowRoot.getElementById('leaf-pane');
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const box = pane.getBoundingClientRect();
                const parts = [...root.querySelectorAll('h3, p, li, ui-button, ui-progress-track, #descale-tank')]
                    .map((el) => el.getBoundingClientRect()).filter((r) => r.height > 0);
                return {
                    scroll: pane.scrollHeight - pane.clientHeight,
                    across: pane.scrollWidth - pane.clientWidth,
                    below: Math.max(...parts.map((r) => r.bottom)) - Math.min(box.bottom, window.innerHeight),
                    right: Math.max(...parts.map((r) => r.right)) - box.right,
                };
            });
            assert.ok(report.scroll <= 1 && report.across <= 1 && report.below <= 0.5 && report.right <= 0.5,
                `${name} does not fit: ${JSON.stringify(report)}`);
        };
        const on = async (name, picture = name) => {
            const got = await until(`the ${name} screen`, (v) => v.screen === name);
            await fits(picture);
            return got;
        };
        const press = async (id) => {
            assert.equal(await page.evalFn((i) => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const button = root.getElementById(`descale-${i}`);
                button?.click();
                return button !== null;
            }, id), true, `no button ${id}`);
            await page.settle();
        };
        const mainButtons = () => page.evalFn(() => {
            const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
            return [...root.querySelectorAll('.buttons ui-button[variant="primary"]')].map((el) => el.id);
        });
        const answerDialog = async (choice) => {
            await page.evalFn((c) => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                root.getElementById('descale-ask').shadowRoot.getElementById(c).click();
                return true;
            }, choice);
            await page.settle();
        };
        const questionFits = async (parts, sizes) => {
            const dialog = await page.evalFn((ids) => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const ask = root.getElementById('descale-ask').shadowRoot;
                const shown = ids.map((id) => ask.getElementById(id));
                const boxes = shown.map((el) => el.getBoundingClientRect());
                return {
                    sizes: shown.map((el) => parseFloat(getComputedStyle(el.querySelector('.press') ?? el).fontSize)),
                    inside: boxes.every((r) => r.height > 0 && r.top >= 0 && r.left >= 0
                        && r.bottom <= window.innerHeight && r.right <= window.innerWidth),
                    oneRow: Math.abs(boxes.at(-2).top - boxes.at(-1).top) < 1,
                };
            }, parts);
            assert.deepEqual(dialog, { sizes, inside: true, oneRow: true });
        };
        const toCooling = async (plan = {}) => {
            await machine('plan', plan);
            await on('start');
            await press('start');
            await on('plain-water');
            await press('water-in');
            return on('cooling');
        };
        const toAcidIn = async (plan) => {
            await toCooling(plan);
            await machine('finishStep');
            return on('acid-in');
        };
        const toDescaling = async (plan) => {
            await toAcidIn(plan);
            await press('acid-in');
            await on('descaling');
            await machine('finishStep');
            return on('descaling');
        };

        before(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__settings.mount().then(() => true));
            await page.settle();
        });
        after(async () => { await page?.close(); });

        beforeEach(async () => {
            await show('maintenance-transport-mode');
            await page.evalFn(() => window.__settings.descaleForget());
            await machine('reset');
            await page.evalFn(() => window.__settings.descaleWater(21));
            await serve(GUIDED);
            await show(LEAF);
        });

        test('a normal run goes from Start to Descale complete', async () => {
            const first = await on('start');
            assert.deepEqual(first.needs, [
                '50 g of citric acid for each pass', 'A large jug, 1 to 2 L', 'A small jug, 0.5 L or more',
                'A container to mix 1 L',
            ]);
            assert.equal(first.stage, null);
            assert.equal(first.caption, null);
            assert.deepEqual(first.lines, ['About 1 hour, plus about 25 min for each extra pass.', 'Leave the steam tip on.']);
            assert.deepEqual(first.buttons, ['Start']);
            assert.equal(first.last, null);
            const acid = await toDescaling();
            assert.equal(acid.progress, '40%');
            assert.equal(acid.fill, 0.4);
            assert.equal(acid.stage, 'Step 4 of 7');
            await machine('finishStep');
            await on('fresh-water');
            assert.equal((await machine('log')).recordReads, 1, 'no record read while the descale is open');
            await press('fresh-in');
            await on('rinsing');
            await machine('finishStep');
            assert.deepEqual((await on('final-water')).lines, [OLD_WATER, HEATS_UP]);
            await press('fresh-in');
            const finishing = await on('finishing');
            assert.equal(finishing.heading, 'Finishing');
            assert.equal(finishing.stage, null);
            assert.equal(finishing.progress, null);
            assert.equal(finishing.tank, null);
            assert.deepEqual([...finishing.lines, ...finishing.steps, ...finishing.buttons], []);
            await machine('finishStep');
            await on('finishing');
            await machine('finishStep');
            assert.equal((await machine('log')).recordReads, 1, 'no record read while the acid flag is set');
            await machine('finishStep');
            const ended = await on('ended', 'complete');
            assert.equal(ended.heading, 'Descale complete');
            assert.deepEqual(ended.lines, [HEATS, 'Water flows better now.']);
            await press('done');
            assert.equal((await on('start', 'start-last')).last, 'Last descale: Descale complete · Water flows better now.');
            assert.equal(await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                return parseFloat(getComputedStyle(root.getElementById('descale-last')).fontSize);
            }), 30);
            const log = await machine('log');
            assert.deepEqual(log.starts, ['cooldown', 'acid']);
            assert.deepEqual(log.commands.map((sent) => sent.action), [1, 2, 1, 1]);
        });

        test('a refused Start gives the reason, stays on and clears when the machine is ready', async () => {
            for (const [picture, substate, words] of [
                ['start-heats-up', 'preparingForShot', 'The machine heats up. Wait until it is ready. Then press Start again.'],
                ['start-front-switch-off', 'errorFrontSwitchOff', 'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.'],
            ]) {
                await machine('set', { cause: 7 }, 'idle', substate);
                const refused = await until(picture, (v) => v.lines.includes(words));
                await fits(picture);
                assert.equal(refused.screen, 'start');
                assert.equal(refused.lines.includes('The pump is not ready.'), false);
                assert.deepEqual(refused.off, []);
                await machine('set', { cause: 7 }, 'idle', 'idle');
                const ready = await until('the ready machine', (v) => !v.lines.includes(words));
                assert.equal(ready.lines.includes('The pump is not ready.'), false);
                assert.deepEqual(ready.off, []);
            }
            await press('start');
            await on('plain-water');
        });

        test('a second pass asks for fresh acid, then finishes', async () => {
            await toDescaling({ offers: 2 });
            await machine('finishStep');
            const offer = await on('pass-offer');
            assert.equal(offer.stage, null);
            assert.equal(offer.heading, 'Some limescale is left');
            assert.deepEqual(offer.lines, [
                'Another pass takes about 25 min and 50 g of citric acid.',
                'If you do not choose, the machine goes to the rinse.',
            ]);
            assert.deepEqual(offer.buttons, ['Add fresh acid for another pass', 'Finish and rinse']);
            assert.deepEqual(await mainButtons(), ['descale-add-acid']);
            await press('add-acid');
            const again = await on('acid-in', 'acid-in-again');
            assert.equal(again.stage, 'Step 3 of 7');
            assert.deepEqual(again.buttons, ['Start descaling', 'Stop and rinse']);
            assert.equal(again.steps[0], 'Remove and rinse the jugs and the drip tray.');
            assert.equal(again.steps[2], 'Mix 50 g of citric acid into 1 L of fresh cold water until clear.');
            assert.equal(again.steps.length, 7);
            assert.deepEqual(again.lines, []);
            await press('acid-in');
            await on('descaling');
            await machine('finishStep');
            await machine('finishStep');
            const more = await on('pass-offer', 'pass-offer-again');
            assert.deepEqual([more.heading, more.lines, more.buttons], [offer.heading, offer.lines, offer.buttons]);
            await press('finish');
            await on('fresh-water');
        });

        test('a machine without a reference asks after each pass, and its main button is the rinse', async () => {
            await toDescaling(NO_REFERENCE);
            for (let pass = 1; pass <= 3; pass += 1) {
                await machine('finishStep');
                const offer = await on('pass-offer', 'pass-offer-no-reference');
                assert.equal(offer.heading, 'Do you want another pass?');
                assert.deepEqual(offer.lines, [
                    'The machine cannot measure if limescale is left.',
                    'Another pass takes about 25 min and 50 g of citric acid.',
                    'If you do not choose, the machine goes to the rinse.',
                ]);
                assert.deepEqual(offer.buttons, ['Add fresh acid for another pass', 'Finish and rinse']);
                assert.deepEqual(await mainButtons(), ['descale-finish']);
                if (pass === 3) break;
                await press('add-acid');
                await on('acid-in', 'acid-in-again');
                await press('acid-in');
                await on('descaling');
                await machine('finishStep');
            }
            await press('finish');
            await on('fresh-water');
        });

        test('a firmware with two programs shows the same screens', async () => {
            await toDescaling(TWO_OFFERS);
            assert.equal((await view()).lines[0], 'About 25 min.');
            await machine('finishStep');
            assert.equal((await on('pass-offer')).heading, 'Some limescale is left');
            await press('add-acid');
            await on('acid-in', 'acid-in-again');
            await press('acid-in');
            await on('descaling');
            assert.equal((await view()).lines[0], 'About 25 min.');
        });

        test('Stop in the acid asks first, and the machine then asks for fresh water', async () => {
            await toDescaling();
            await press('stop');
            assert.deepEqual((await view()).ask, {
                question: 'Stop and rinse?',
                detail: null,
                confirm: 'Stop and rinse',
                cancel: 'Continue',
            });
            await questionFits(['question', 'cancel', 'confirm'], [36, 27, 27]);
            await answerDialog('cancel');
            assert.equal((await machine('log')).stops, 0);
            await press('stop');
            await answerDialog('confirm');
            const fresh = await on('fresh-water', 'fresh-water-stopped');
            assert.deepEqual(fresh.lines, ['You stopped the descale.', OLD_WATER]);
            assert.deepEqual(fresh.buttons, ['Start the rinse']);
            assert.equal((await machine('log')).stops, 1);
        });

        test('Stop before the acid pass starts needs no rinse', async () => {
            const acid = await toAcidIn();
            assert.equal(acid.stage, 'Step 3 of 7');
            assert.deepEqual(acid.buttons, ['Start descaling', 'Stop the descale']);
            assert.equal(acid.steps.length, 7);
            assert.equal(acid.steps[2], 'Mix 50 g of citric acid into 1 L of fresh cold water until clear.');
            await press('stop');
            assert.deepEqual((await view()).ask,
                { question: 'Stop the descale?', detail: null, confirm: 'Stop', cancel: 'Continue' });
            await answerDialog('confirm');
            const fresh = await on('fresh-water', 'fresh-water-no-acid');
            assert.deepEqual(fresh.lines,
                ['You stopped the descale.', 'No acid went into the machine. It needs no rinse.', OLD_WATER, HEATS_UP]);
            assert.deepEqual(fresh.buttons, ['Finish']);
            await press('fresh-in');
            const ended = await on('ended', 'ended-no-acid');
            assert.equal(ended.heading, 'The descale ended');
            assert.deepEqual(ended.lines, [HEATS]);
        });

        test('Cooling down goes to the acid with no screen between them', async () => {
            await toCooling();
            await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const section = root.getElementById('descale');
                window.__shown = [section.dataset.screen];
                new MutationObserver(() => window.__shown.push(section.dataset.screen))
                    .observe(section, { attributes: true, attributeFilter: ['data-screen'] });
                return true;
            });
            await machine('finishStep');
            await on('acid-in');
            assert.deepEqual(await page.evalFn(() => window.__shown), ['cooling', 'acid-in']);
            assert.deepEqual((await machine('log')).starts, ['cooldown', 'acid']);
        });

        test('a start of the acid that fails shows why, and Continue starts it again', async () => {
            for (const [cause, picture, text] of [
                [0, 'cooled-refused', 'The machine did not accept this.'], [7, 'cooled', 'The pump is not ready.'],
            ]) {
                await machine('reset');
                await page.evalFn(() => window.__settings.descaleForget());
                await toCooling();
                await machine('failAcidStart', cause);
                await machine('finishStep');
                const cooled = await on('cooled', picture);
                assert.equal(cooled.stage, 'Step 2 of 7');
                assert.equal(cooled.heading, 'The cool-down is done');
                assert.deepEqual(cooled.lines, [text]);
                assert.deepEqual(cooled.buttons, ['Continue', 'End the descale']);
                assert.deepEqual((await machine('log')).starts, ['cooldown', 'acid']);
                await press('continue');
                await on('acid-in');
                assert.deepEqual((await machine('log')).starts, ['cooldown', 'acid', 'acid']);
            }
        });

        test('a cool-down that fails shows its cause and starts no acid', async () => {
            await toCooling();
            await machine('failCooldown', 13);
            const ended = await on('ended', 'ended-too-warm');
            assert.deepEqual(ended.lines, ['The machine is still too warm. Something can block the steam wand, and it can be hot. Turn the machine off and wait until the wand is cold. Then clean the steam tip, put it back on, and start again.', 'No acid went into the machine.', HEATS_EARLY]);
            assert.deepEqual((await machine('log')).starts, ['cooldown']);
        });

        test('a page that is closed at the end of the cool-down starts the acid when it opens', async () => {
            await toCooling();
            await show('maintenance-transport-mode');
            await machine('finishStep');
            await new Promise((done) => { setTimeout(done, 2500); });
            assert.deepEqual((await machine('log')).starts, ['cooldown']);
            await show(LEAF);
            await on('acid-in');
            assert.deepEqual((await machine('log')).starts, ['cooldown', 'acid']);
        });

        test('three refused confirms lead to the failed rinse, and a clear needs its second confirm', async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await machine('refuse', 3, 4);
            for (let count = 0; count < 2; count += 1) {
                await press('fresh-in');
                const refused = await until('the refusal', (v) => v.lines[0] === 'Take the water tank out, put it back and push it in all the way. Then press again.');
                assert.deepEqual(refused.lines.slice(1), [OLD_WATER]);
                await fits('fresh-water-refused');
            }
            await press('fresh-in');
            const failed = await on('rinse-failed', 'rinse-failed-cause-4');
            assert.equal(failed.heading, "The machine can't continue yet");
            assert.deepEqual(failed.lines, ['The water tank is out.', 'Acid can still be in the machine.', 'Contact support.']);
            assert.deepEqual(failed.buttons,
                ['Try again', 'Unlock without a rinse', 'Extra rinse from support']);
            assert.equal((await machine('log')).commands.filter((sent) => sent.action === 1).length, 4);
            await press('clear');
            const warning = await on('clear-warning', 'clear-warning');
            assert.deepEqual(warning.buttons, ['Go back', 'Unlock']);
            assert.deepEqual(warning.lines.slice(-2),
                ['Put a jug under the steam wand.', HEATS_UP.replace('Finish', 'Unlock')]);
            await press('back');
            await on('rinse-failed');
            await press('clear');
            await on('clear-warning');
            await press('clear-confirmed');
            const unlocked = await on('ended', 'ended-unlocked');
            assert.equal(unlocked.heading, 'The machine is unlocked');
            assert.deepEqual(unlocked.lines, [HEATS, 'Do not drink the first water.']);
        });

        test('a failed rinse with no more tries shows each line, and the buttons stay in reach', async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await press('fresh-in');
            await on('rinsing');
            await machine('set', {
                step: 10, prompt: 6, promptNumber: 90, cause: 28, recommendedLevel: 2, acidFlag: true, exposure: 1,
            }, 'waterPathRinse');
            await on('rinse-failed', 'rinse-failed-cause-28');
            await press('try-again');
            const NO_MORE = 'No more tries now. Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch. The rinse goes on after the start.';
            const got = await until('the line for no more tries', (v) => v.lines[0] === NO_MORE);
            await fits('rinse-failed-no-more-tries');
            assert.equal(got.heading, 'The rinse did not finish');
            assert.deepEqual(got.lines, [
                NO_MORE,
                'A step took too long. Did only a little water come out of the steam wand? Then something can block it. Keep the jug under it. Put a cloth around the steam tip and unscrew it slowly: water with acid can spray. Clean the tip, rinse your hands with water, and put the tip back on. Did the wand give water as usual? Then do not open the steam tip.',
                'Acid can still be in the machine.', 'Contact support.',
            ]);
            assert.deepEqual(got.buttons, ['Try again', 'Unlock without a rinse', 'Extra rinse from support']);
            await inEachLanguage('rinse-failed-no-more-tries', (v) => v.lines.slice(0, 2));
        });

        test('an end that the machine refuses says why Try again is gone', async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await press('fresh-in');
            await on('rinsing');
            await machine('finishStep');
            await on('final-water');
            await machine('set', { step: 10, prompt: 6, promptNumber: 90, cause: 20, recommendedLevel: 2 }, 'waterPathRinse');
            const got = await on('rinse-failed', 'refused-end');
            assert.deepEqual(got.lines, [
                'The pressure was too high.', 'Acid can still be in the machine.',
                'One water path is not rinsed, and the machine does not pump through it again. Only "Unlock without a rinse" ends the descale. Contact support first.',
            ]);
            assert.deepEqual(got.buttons, ['Unlock without a rinse']);
            assert.deepEqual(await mainButtons(), []);
            await press('clear');
            await on('clear-warning');
            await press('back');
            assert.deepEqual((await on('rinse-failed')).buttons, ['Unlock without a rinse']);
        });

        test('a reload in the middle offers Continue on this tablet, and sends nothing before that', async () => {
            await toDescaling();
            const before = (await machine('log')).commands.length;
            await page.evalFn(() => window.__settings.descaleForget());
            assert.deepEqual((await on('open')).buttons, ['Continue on this tablet']);
            assert.equal((await machine('log')).commands.length, before);
            await press('continue-here');
            await on('descaling');
            assert.deepEqual((await machine('log')).commands.at(-1), { action: 8, promptNumber: 0 });
        });

        test('acid with no prompt and a machine at rest offers only the rinse', async () => {
            await machine('set', { step: 0, acidFlag: true, exposure: 1, cause: 32 }, 'idle', 'descalePending');
            assert.deepEqual((await on('unfinished')).buttons, ['Go to the rinse']);
            await press('rinse');
            await on('fresh-water', 'fresh-water-power-loss');
            assert.deepEqual((await machine('log')).starts, ['rinse']);
        });

        test('a descale that stops before any acid asks for fresh water and no rinse', async () => {
            await machine('set', { step: 0, acidFlag: true, exposure: 0, cause: 31 }, 'idle', 'descalePending');
            const unfinished = await on('unfinished', 'unfinished-no-acid');
            assert.deepEqual(unfinished.lines, [
                'You stopped the descale.', 'No acid went into the machine.', 'Change the water before you use the machine.',
            ]);
            assert.deepEqual(unfinished.buttons, ['Continue']);
            await press('rinse');
            const fresh = await on('fresh-water', 'fresh-water-no-acid');
            assert.deepEqual(fresh.buttons, ['Finish']);
            assert.equal(fresh.steps.at(-1), 'Put the drip tray back. Put a jug under the steam wand.');
            assert.equal(fresh.lines.at(-1), HEATS_UP);
            await machine('tank', 2);
            const waits = await until('the water tank box', (v) => v.tank !== null);
            await fits('fresh-water-no-acid-tank');
            assert.equal(waits.lines.at(-1), HEATS_UP);
            assert.deepEqual((await machine('log')).starts, ['rinse']);
        });

        for (const [choice, next, starts] of [
            ['cancel', 'acid-in', ['cooldown', 'acid']], ['confirm', 'ended', ['cooldown']],
        ]) {
            test(`the open question to end the descale holds the start of the acid, then ${choice}`, async () => {
                await toCooling();
                await press('end');
                await machine('finishStep');
                await new Promise((done) => { setTimeout(done, 2500); });
                assert.deepEqual((await machine('log')).starts, ['cooldown']);
                const held = await view();
                assert.equal(held.screen, 'cooling');
                assert.equal(held.ask.question, 'End the descale?');
                await answerDialog(choice);
                await on(next);
                assert.deepEqual((await machine('log')).starts, starts);
            });
        }

        const LOW = 'Add water to the water tank and push it in all the way. Then press again.';
        const CHANGE_WATER = 'The water level is low. Empty the water tank. Then fill it to the top with fresh water.';
        const LOW_ACID = 'The water tank is low. Add acid mix. Then press again.';
        const OUT = 'The water tank is out. Put it back. Then press again.';
        const refusedAt = async (cause, words, name) => {
            await machine('refuse', 1, cause);
            await press('water-back');
            const refused = await until(`the refusal ${name}`, (v) => v.lines[0] === words);
            assert.equal(refused.screen, 'check-tank');
            await fits(name);
        };

        test('the tank check in the cool-down waits for Continue', async () => {
            await toCooling();
            await machine('tankOut');
            const check = await on('check-tank', 'check-tank-water');
            assert.deepEqual(check.buttons, ['Continue', 'End the descale']);
            assert.deepEqual(check.lines, []);
            assert.deepEqual(await mainButtons(), ['descale-water-back']);
            await refusedAt(4, OUT, 'check-tank-water-refused-out');
            await refusedAt(5, LOW, 'check-tank-water-refused-low');
            await press('water-back');
            await on('cooling');
            await machine('finishStep');
            await on('acid-in');
        });

        test('the tank check in the acid waits for Continue', async () => {
            await toDescaling();
            await machine('tankOut');
            const check = await on('check-tank', 'check-tank-acid');
            assert.deepEqual(check.buttons, ['Continue', 'Stop and rinse']);
            assert.equal(check.steps[3], 'Put the drip tray and the jugs back.');
            await refusedAt(4, OUT, 'check-tank-acid-refused-out');
            await refusedAt(5, LOW_ACID, 'check-tank-acid-refused-low');
            await press('water-back');
            await on('descaling');
        });

        const toRinsing = async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await press('fresh-in');
            return on('rinsing');
        };

        test('the tank check in the rinse waits for Continue, and its stop still asks', async () => {
            await toRinsing();
            await machine('tankOut');
            const check = await on('check-tank', 'check-tank-rinse');
            assert.deepEqual(check.steps, [
                'Remove and empty the jugs and the drip tray.',
                'Fill the water tank to the top with fresh water. Push it back in all the way.', 'Put the drip tray and the jugs back.',
            ]);
            assert.deepEqual(check.lines, ['The rinse can start again from the beginning.']);
            assert.deepEqual(check.buttons, ['Continue', 'Stop the rinse']);
            await refusedAt(4, OUT, 'check-tank-rinse-refused-out');
            await refusedAt(5, LOW, 'check-tank-rinse-refused-low');
            await press('water-back');
            await on('rinsing');
            await machine('tankOut');
            await on('check-tank', 'check-tank-rinse');
            await press('stop');
            assert.deepEqual((await view()).ask, {
                question: 'Stop the rinse?', detail: 'You must start the rinse again.', confirm: 'Stop', cancel: 'Continue',
            });
            await answerDialog('confirm');
            await on('rinse-failed', 'rinse-stopped-tank');
        });

        test('a press at the fresh water holds its button until the answer shows', async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await machine('refuse', 3, 5);
            const at = await page.evalFn(async () => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const button = () => root.getElementById('descale-fresh-in');
                const frame = () => new Promise((done) => { requestAnimationFrame(done); });
                button().click();
                await frame();
                await frame();
                const held = button().disabled;
                button().shadowRoot.querySelector('button').click();
                while (button().disabled) await frame();
                return { held, alert: root.querySelector('.alert')?.textContent ?? null };
            });
            assert.deepEqual(at, { held: true, alert: CHANGE_WATER });
            assert.equal((await machine('log')).commands.filter((sent) => sent.action === 1).length, 2);
        });

        const toFreshWater = async () => {
            await toDescaling();
            await machine('finishStep');
            return on('fresh-water');
        };
        const LEVEL_AT = { 1: 52, 2: 34, 3: 0, 4: 30, 5: 12, 6: 30 };
        const tankAt = async (value, text, name, level = LEVEL_AT[value]) => {
            if (level !== null) await page.evalFn((mm) => window.__settings.descaleWater(mm), level);
            await machine('tank', value);
            const got = await until(`the water tank ${name}`, (v) => v.tank === text);
            await fits(name);
            return got;
        };
        const READS = 'The machine reads the water level. This takes up to 15 seconds.';
        const WATER_READS = 'The machine reads enough water. Press only when the fresh water is in and the water tank is pushed in all the way.';
        const LIQUID_READS = 'The machine reads enough liquid. Press only when the water tank is pushed in all the way.';
        const TANK_OUT = 'The water tank is out. Empty it and rinse it. Then fill it to the top with fresh water and put it back.';

        test('the fresh water shows what the water tank needs, and its button follows it with no press', async () => {
            await toFreshWater();
            const seen = [];
            for (const [value, text] of [
                [2, 'Take the water tank out, also when it is full. The old water can have acid in it.'], [3, TANK_OUT],
                [4, READS], [5, CHANGE_WATER], [1, WATER_READS], [6, CHANGE_WATER],
            ]) {
                const got = await tankAt(value, text, `tank-fresh-${value}`);
                assert.equal(got.minimum, 'minimum 17 mm');
                assert.deepEqual(got.lines, [OLD_WATER]);
                seen.push([value, got.marks, got.level, got.off.length]);
            }
            assert.deepEqual(seen, [
                [2, '- now - - - -', '–', 1], [3, '- now - - - -', '–', 1], [4, '- - - - - -', '…', 1],
                [5, '- - - - - -', '12 mm', 1], [1, '- - - - - -', '52 mm', 0], [6, '- - - - - -', '30 mm', 0],
            ]);
            assert.equal((await machine('log')).commands.filter((sent) => sent.action === 1).length, 1);
            await press('fresh-in');
            await on('rinsing');
        });

        test('a pass that ends with too little water says what to check, and the page with the water tank fits', async () => {
            await toFreshWater();
            await machine('set', { cause: 12 }, 'waterPathRinse');
            const got = await tankAt(5, CHANGE_WATER, 'tank-fresh-no-flow');
            assert.deepEqual(got.lines, [
                'Not enough water comes out. Check that the water tank is full and pushed in all the way. Then try again. If it happens again, contact support.',
                OLD_WATER,
            ]);
        });

        test('each other prompt with the water tank fits, and a stop stays on', async () => {
            await toAcidIn();
            const acid = await tankAt(3, 'The water tank is out. Pour the acid mix in and put it back.', 'tank-acid-3');
            assert.deepEqual([acid.marks, acid.off], ['- now - - - - -', ['descale-acid-in']]);
            await tankAt(5, 'The level is low. Empty the old water out first. Then pour in all of the acid mix.', 'tank-acid-5');
            await tankAt(1, 'The machine reads enough liquid. Press only when the acid mix is in and the water tank is pushed in all the way.', 'tank-acid-1');
            await press('acid-in');
            await on('descaling');
            await machine('finishStep');
            await machine('finishStep');
            await on('fresh-water');
            await press('fresh-in');
            await on('rinsing');
            await machine('tankOut');
            const check = await tankAt(5, 'Add water to the water tank.', 'tank-check-5');
            assert.deepEqual([check.marks, check.off, check.lines], ['- - -', ['descale-water-back'], []]);
            await tankAt(1, LIQUID_READS, 'tank-check-1');
            await press('water-back');
            await on('rinsing');
            await machine('finishStep');
            await tankAt(2, 'Take the water tank out, also when it is full. The old water can have a little acid in it.', 'tank-final-2');
            await tankAt(5, CHANGE_WATER, 'tank-final-5');
            const reads = await tankAt(1, WATER_READS, 'tank-final-1');
            assert.deepEqual([reads.lines, reads.off], [[OLD_WATER, HEATS_UP], []]);
        });

        const speak = async (language) => {
            await page.evalFn(async (code) => {
                const { translations, loadLanguage } = await import('src/lib/i18n.js');
                translations.set(code, code === 'en' ? {} : await loadLanguage(code, { base: '/i18n/' }));
                return true;
            }, language);
            await page.settle();
        };
        const inEachLanguage = async (name, check) => {
            const english = check(await view());
            try {
                for (const language of TRANSLATED) {
                    await speak(language);
                    const words = check(await view());
                    assert.equal(words.length, english.length);
                    words.forEach((text, i) => assert.notEqual(text, english[i], `${name} in ${language}`));
                    await fits(`${name}-${language}`);
                }
            } finally {
                await speak('en');
            }
        };

        test('each text about the water tank is translated, and its page fits in each language', async () => {
            await toCooling();
            await inEachLanguage('cooling', (v) => [v.lines.at(-1)]);
            await machine('finishStep');
            await on('acid-in');
            await tankAt(1, 'The machine reads enough liquid. Press only when the acid mix is in and the water tank is pushed in all the way.', 'tank-acid-1');
            await inEachLanguage('tank-acid-1', (v) => [v.tank]);
            await tankAt(5, 'The level is low. Empty the old water out first. Then pour in all of the acid mix.', 'tank-acid-5');
            await inEachLanguage('tank-acid-5', (v) => [v.tank]);
            await tankAt(1, 'The machine reads enough liquid. Press only when the acid mix is in and the water tank is pushed in all the way.', 'tank-acid-1');
            await press('acid-in');
            await on('descaling');
            await machine('finishStep');
            await machine('finishStep');
            await on('fresh-water');
            await machine('set', { cause: 12 }, 'waterPathRinse');
            await tankAt(1, WATER_READS, 'tank-fresh-1');
            await until('the reason on the fresh water', (v) => v.lines.length === 2);
            await inEachLanguage('tank-fresh-1', (v) => [v.tank, ...v.lines, v.steps[1]]);
            await tankAt(5, CHANGE_WATER, 'tank-fresh-5');
            await inEachLanguage('tank-fresh-5', (v) => [v.tank]);
            await tankAt(3, TANK_OUT, 'tank-fresh-3');
            await inEachLanguage('tank-fresh-3', (v) => [v.tank]);
            await tankAt(1, WATER_READS, 'tank-fresh-1');
            await press('fresh-in');
            await on('rinsing');
            await machine('tankOut');
            await tankAt(1, LIQUID_READS, 'tank-check-1');
            await inEachLanguage('tank-check-1', (v) => [v.tank]);
            await press('water-back');
            await on('rinsing');
            await machine('finishStep');
            await tankAt(1, WATER_READS, 'tank-final-1');
            await inEachLanguage('tank-final-1', (v) => [v.tank, v.lines[0]]);
            await tankAt(3, TANK_OUT, 'tank-final-3');
            await inEachLanguage('tank-final-3', (v) => [v.tank]);
        });

        test('the text of the water tank is in a live region and its number is not', async () => {
            await toFreshWater();
            await tankAt(1, WATER_READS, 'tank-fresh-1');
            assert.deepEqual(await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                return ['text', 'level', 'minimum'].map((id) => root.getElementById(`descale-tank-${id}`).closest('[aria-live]').getAttribute('aria-live'));
            }), ['polite', 'off', 'off']);
        });

        test('the mark stands at the minimum and the fill ends at the level, in the unit of the user', async () => {
            await page.evalFn(() => window.__settings.descaleWater(26, 13, 'ml'));
            await show('maintenance-transport-mode');
            await show(LEAF);
            await toFreshWater();
            const got = await tankAt(1, WATER_READS, 'tank-fresh-ml', null);
            assert.deepEqual([got.level, got.minimum], ['1040 mL', 'minimum 520 mL']);
            await new Promise((done) => { setTimeout(done, 600); });
            const at = await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const scale = root.querySelector('.scale').getBoundingClientRect();
                const track = root.querySelector('.scale ui-progress-track');
                const fill = track.shadowRoot.querySelector('.fill').getBoundingClientRect();
                const mark = root.querySelector('.mark').getBoundingClientRect();
                return [(fill.right - scale.left) / scale.width, (mark.left - scale.left) / scale.width].map((n) => n.toFixed(2));
            });
            assert.deepEqual(at, ['0.40', '0.20']);
        });

        test('the way out asks first, sends one request, and Try again goes back to the last water', async () => {
            await toRinsing();
            await machine('finishStep');
            await on('final-water');
            await tankAt(3, TANK_OUT, 'tank-final-3');
            const LINK = 'The page does not see the water tank';
            const end = Date.now() + 9000;
            while (!(await view()).buttons.includes(LINK) && Date.now() < end) {
                await new Promise((done) => { setTimeout(done, 100); });
            }
            const got = await view();
            assert.deepEqual([got.buttons, got.off], [['Finish', LINK], ['descale-fresh-in']]);
            await fits('tank-final-link');
            const sent = async () => (await machine('log')).commands.filter(({ action }) => action === 9).length;
            await press('not-seen');
            assert.deepEqual((await view()).ask, {
                question: 'Is the water tank in the machine?',
                detail: 'Take it out and empty it. Fill it with fresh water and push it in all the way. Wait 15 seconds. '
                    + 'If this page still does not change, press Continue.',
                confirm: 'Continue', cancel: 'Go back',
            });
            await questionFits(['question', 'detail', 'cancel', 'confirm'], [36, 30, 27, 27]);
            for (const language of TRANSLATED) {
                await speak(language);
                assert.notEqual((await view()).ask.detail.slice(0, 15), 'Take it out and', language);
                await questionFits(['question', 'detail', 'cancel', 'confirm'], [36, 30, 27, 27]);
            }
            await speak('en');
            await answerDialog('cancel');
            assert.equal(await sent(), 0);
            await press('not-seen');
            await tankAt(5, CHANGE_WATER);
            assert.equal((await view()).ask?.question, 'Is the water tank in the machine?');
            await tankAt(3, TANK_OUT);
            await answerDialog('confirm');
            const failed = await on('rinse-failed', 'tank-not-seen');
            assert.equal(failed.heading, "The machine can't continue yet");
            assert.deepEqual(failed.lines, ['The water tank is out.', 'Acid can still be in the machine.']);
            assert.equal(await sent(), 1);
            await press('try-again');
            await on('final-water');
        });

        const COMES_BACK = 'This is planned. The pump starts again by itself.';
        const SOAK = 'This is planned. The water soaks the parts that the flow does not reach.';
        const seconds = (words) => {
            const [, minutes, rest] = words.match(/^Paused, (\d+):(\d\d) left$/);
            return Number(minutes) * 60 + Number(rest);
        };
        const pauses = async (name, note, length) => {
            const pumping = await until(`${name} pumping`, (v) => v.flow === 'Pumping');
            assert.equal(pumping.screen, name);
            assert.equal(pumping.note, null);
            await fits(`${name}-pumping`);
            await machine('pause', 'open');
            const open = await until(`${name} paused`, (v) => v.flow === 'Paused');
            assert.equal(open.note, COMES_BACK);
            await fits(`${name}-paused`);
            await machine('pause', length);
            const timed = await until(`${name} paused with a time`, (v) => v.flow?.startsWith('Paused, ') === true);
            assert.equal(timed.note, note);
            assert.ok(seconds(timed.flow) <= length && seconds(timed.flow) > length - 30, timed.flow);
            await fits(`${name}-paused-time`);
            const later = await until(`${name} counts down`, (v) => seconds(v.flow) < seconds(timed.flow) - 5);
            assert.equal(later.screen, name);
            await machine('pause', null);
            await until(`${name} pumping again`, (v) => v.flow === 'Pumping');
        };

        test('the running screens say Pumping, and Paused with the time left', async () => {
            await toCooling();
            await pauses('cooling', COMES_BACK, 60);
            await machine('finishStep');
            await on('acid-in');
            await press('acid-in');
            await on('descaling');
            await pauses('descaling', COMES_BACK, 60);
            await machine('finishStep');
            await machine('finishStep');
            await on('fresh-water');
            assert.equal((await view()).flow, null);
            await press('fresh-in');
            await on('rinsing');
            await pauses('rinsing', SOAK, 600);
            await pauses('rinsing', SOAK, 600);
        });

        test('the line stands under the heading, and the time is not in a live region', async () => {
            await toRinsing();
            await machine('pause', 600);
            await until('the pause', (v) => v.flow?.startsWith('Paused, ') === true);
            const at = await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const box = (id) => root.getElementById(id).getBoundingClientRect();
                const live = (el) => el.closest('[aria-live], [role="alert"]') !== null;
                return {
                    under: box('descale-flow').top >= box('descale-heading').bottom,
                    first: [...root.querySelectorAll('.line')]
                        .every((el) => el.getBoundingClientRect().top >= box('descale-flow-note').bottom),
                    flow: live(root.getElementById('descale-flow')),
                    heading: live(root.getElementById('descale-heading')),
                    lines: [...root.querySelectorAll('.line')].every(live),
                };
            });
            assert.deepEqual(at, { under: true, first: true, flow: false, heading: true, lines: true });
        });

        test('an app that does not report the pauses gives the screens with no line', async () => {
            await machine('olderApp');
            await toCooling();
            assert.equal((await view()).flow, null);
            await machine('finishStep');
            await on('acid-in');
            await press('acid-in');
            await on('descaling');
            await machine('pause', 60);
            await new Promise((done) => { setTimeout(done, 300); });
            assert.equal((await view()).flow, null);
            await machine('finishStep');
            await machine('finishStep');
            await on('fresh-water');
            await press('fresh-in');
            await on('rinsing');
            assert.equal((await view()).flow, null);
        });

        test('the descale ends from a prompt before any acid is in', async () => {
            await on('start');
            await press('start');
            assert.deepEqual((await on('plain-water')).buttons, ['Start the cool-down', 'End the descale']);
            await press('end');
            assert.deepEqual((await view()).ask,
                { question: 'End the descale?', detail: 'The machine heats up after you press End. Put a jug under the steam wand first.', confirm: 'End', cancel: 'Continue' });
            await answerDialog('confirm');
            const ended = await on('ended', 'ended-early');
            assert.equal(ended.heading, 'The descale ended');
            assert.deepEqual(ended.lines, ['You stopped the descale.', 'No acid went into the machine.', HEATS_EARLY]);
            assert.equal((await machine('log')).stops, 1);
        });

        test('Stop in the rinse says that the rinse starts again', async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await press('fresh-in');
            await on('rinsing');
            await press('stop');
            assert.deepEqual((await view()).ask, {
                question: 'Stop the rinse?', detail: 'You must start the rinse again.', confirm: 'Stop', cancel: 'Continue',
            });
            await questionFits(['question', 'detail', 'cancel', 'confirm'], [36, 30, 27, 27]);
            await answerDialog('cancel');
            assert.equal((await machine('log')).stops, 0);
            await press('stop');
            await answerDialog('confirm');
            const failed = await on('rinse-failed', 'rinse-stopped');
            assert.deepEqual(failed.lines, ['Acid can still be in the machine.']);
            assert.deepEqual(failed.buttons, ['Try again', 'Unlock without a rinse']);
            await press('try-again');
            await on('fresh-water');
            await press('fresh-in');
            await on('rinsing');
            await press('stop');
            await answerDialog('confirm');
            assert.deepEqual((await on('rinse-failed', 'rinse-stopped-again')).buttons,
                ['Try again', 'Unlock without a rinse', 'Extra rinse from support']);
            await press('extra-rinse');
            const allowed = await until('the allowed rinse',
                (v) => v.lines[0] === 'One more rinse is allowed. Press Try again.');
            assert.equal(allowed.screen, 'rinse-failed');
            await fits('rinse-allowed');
            const { reads } = await machine('log');
            const end = Date.now() + 4000;
            while ((await machine('log')).reads < reads + 2 && Date.now() < end) {
                await new Promise((done) => { setTimeout(done, 40); });
            }
            await press('try-again');
            assert.equal((await on('fresh-water', 'fresh-water-allowed')).buttons[0], 'Start the rinse');
            assert.deepEqual((await machine('log')).commands.slice(-2).map((sent) => sent.action), [7, 1]);
        });

        test('level 3 names the service visit', async () => {
            await toDescaling();
            await machine('set', { step: 10, prompt: 6, promptNumber: 9, cause: 21, recommendedLevel: 3, progress: null },
                'waterPathRinse');
            const failed = await on('rinse-failed', 'service-visit');
            assert.ok(failed.lines.includes('The machine needs service.'));
            assert.deepEqual(failed.buttons, ['Try again', 'Unlock without a rinse']);
        });

        test('a prompt that the page does not know keeps a way to stop', async () => {
            await toDescaling();
            await machine('set', { prompt: 99 }, 'descaling');
            assert.deepEqual((await on('unknown')).buttons, ['Stop and rinse']);
        });

        test('a lost connection keeps the screen and says so', async () => {
            await toDescaling();
            await machine('connection', false);
            const lost = await until('the lost line', (v) => v.lost !== null);
            assert.equal(lost.screen, 'descaling');
            assert.equal(lost.lost, 'The connection to the machine is lost.');
            await fits('descaling-lost');
            const sent = (await machine('log')).commands.length;
            await machine('connection', true);
            const back = await until('the end of the loss', (v) => v.lost === null);
            assert.equal(back.screen, 'descaling');
            assert.equal((await machine('log')).commands.length, sent);
        });

        test('the text is large, the steps are a numbered list and the buttons are tall', async () => {
            await on('start');
            await press('start');
            const got = await on('plain-water');
            assert.equal(got.stage, 'Step 1 of 7');
            assert.equal(got.steps.length, 5);
            const sizes = await page.evalFn(() => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                const size = (q) => parseFloat(getComputedStyle(root.querySelector(q)).fontSize);
                const top = (q) => root.querySelector(q).getBoundingClientRect().top;
                return {
                    text: ['#descale-heading', '#descale-stage', 'ol li', '.line', '.buttons ui-button .press'].map(size),
                    marker: getComputedStyle(root.querySelector('ol li')).listStyleType,
                    indent: parseFloat(getComputedStyle(root.querySelector('ol')).paddingInlineStart),
                    above: top('#descale-stage') < top('#descale-heading'),
                    button: Math.min(...[...root.querySelectorAll('.buttons ui-button')]
                        .map((el) => el.offsetHeight)),
                };
            });
            assert.deepEqual(sizes.text, [36, 24, 30, 30, 27]);
            assert.equal(sizes.marker, 'decimal');
            assert.ok(sizes.indent >= 36, `the numbers need room: ${sizes.indent}`);
            assert.equal(sizes.above, true);
            assert.equal(sizes.button, 82);
        });

        test('the page reads the status only while it is open', async () => {
            await on('start');
            await show('maintenance-transport-mode');
            const { reads } = await machine('log');
            await new Promise((done) => { setTimeout(done, 400); });
            assert.equal((await machine('log')).reads, reads);
        });

        test('a Bengle without the capability shows the update text, no Start and no request', async () => {
            await show('maintenance-transport-mode');
            await serve(['scaleCalibration']);
            const before = await machine('log');
            await show(LEAF);
            await new Promise((done) => { setTimeout(done, 300); });
            const got = await view();
            assert.equal(got.update, UPDATE);
            assert.equal(got.caption, null);
            assert.equal(await page.evalFn(() => parseFloat(getComputedStyle(
                window.__settings.bespokeEl().shadowRoot.getElementById('descale-update'),
            ).fontSize)), 30);
            assert.equal(got.screen, null);
            assert.equal(got.old, false);
            assert.deepEqual(await machine('log'), before);
        });

        test('a DE1 keeps its own page and sends no guided request', async () => {
            await show('maintenance-transport-mode');
            await serve([]);
            const before = await machine('log');
            await show(LEAF);
            const got = await view();
            assert.equal(got.old, true);
            assert.equal(got.caption, 'Run descaling solution through the machine to clear scale.');
            assert.equal(got.update, null);
            assert.equal(got.screen, null);
            assert.deepEqual(await machine('log'), before);
        });
    });
}
