import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const LEAF = 'maintenance-machine-descaling';
const GUIDED = ['scaleCalibration', 'guidedDescale'];
const UPDATE = 'Update the app and the machine firmware to descale this machine.';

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
            return {
                screen: root?.getElementById('descale')?.dataset.screen ?? null,
                heading: text(root?.getElementById('descale-heading')),
                lines: [...root?.querySelectorAll('.line') ?? []].map(text),
                needs: [...root?.querySelectorAll('li') ?? []].map(text),
                last: text(root?.getElementById('descale-last')),
                lost: text(root?.getElementById('descale-lost')),
                buttons: [...root?.querySelectorAll('.buttons ui-button') ?? []].map(text),
                progress: root?.getElementById('descale-progress')?.value ?? null,
                ask: dialog?.open ? {
                    question: dialog.question, detail: dialog.getAttribute('detail'),
                    confirm: dialog.getAttribute('confirm-label'),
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
                const parts = [...root.querySelectorAll('h3, p, li, ui-button, ui-progress-track')]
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
        const answerDialog = async (choice) => {
            await page.evalFn((c) => {
                const root = window.__settings.bespokeEl().shadowRoot.querySelector('settings-descale-page').shadowRoot;
                root.getElementById('descale-ask').shadowRoot.getElementById(c).click();
                return true;
            }, choice);
            await page.settle();
        };
        const toPicked = async (mode) => {
            await machine('pick', mode);
            await on('start');
            await press('start');
            await on('plain-water');
            await press('water-in');
            await on('cooling');
            await machine('finishStep');
            return on('picked', mode === 2 ? 'picked-deep' : 'picked');
        };
        const toDescaling = async (mode = 1) => {
            await toPicked(mode);
            await press('continue');
            await on('acid-in');
            await press('acid-in');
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
            await serve(GUIDED);
            await show(LEAF);
        });

        test('a normal run goes from Start to Descale complete', async () => {
            const first = await on('start');
            assert.equal(first.needs.length, 4);
            assert.deepEqual(first.buttons, ['Start']);
            assert.equal(first.last, null);
            assert.equal((await toDescaling()).progress, 0.4);
            assert.ok((await view()).lines.every((text) => !text.includes('150')));
            await machine('finishStep');
            await on('fresh-water');
            assert.equal((await machine('log')).recordReads, 1, 'no record read while the descale is open');
            await press('fresh-in');
            await on('rinsing');
            await machine('finishStep');
            await on('final-water');
            await press('fresh-in');
            await on('rinsing');
            await machine('finishStep');
            const ended = await on('ended', 'complete');
            assert.equal(ended.heading, 'Descale complete');
            assert.deepEqual(ended.lines, ['Water flows better now.']);
            await press('done');
            assert.equal((await on('start')).last, 'Last descale: Descale complete · Water flows better now.');
            const log = await machine('log');
            assert.deepEqual(log.starts, ['cooldown', 'acid']);
            assert.deepEqual(log.commands.map((sent) => sent.action), [1, 2, 1, 1]);
        });

        test('a second pass asks for fresh acid, then finishes', async () => {
            await toDescaling(2);
            await machine('finishStep');
            const offer = await on('pass-offer');
            assert.deepEqual(offer.buttons, ['Add fresh acid', 'Finish and rinse']);
            assert.ok(offer.lines.includes('Do this in the next 120 min.'));
            await press('add-acid');
            const again = await on('acid-in', 'acid-in-again');
            assert.deepEqual(again.buttons, ['Acid is in', 'Stop']);
            assert.ok(again.lines.includes('Do this in the next 115 min.'));
            await press('acid-in');
            await on('descaling');
            await machine('finishStep');
            await on('pass-offer');
            await press('finish');
            await on('fresh-water');
        });

        test('Stop in the acid asks first, and the machine then asks for fresh water', async () => {
            await toDescaling();
            await press('stop');
            assert.deepEqual((await view()).ask, {
                question: 'Stop and rinse?', detail: 'The machine stops and then asks for fresh water.', confirm: 'Stop',
            });
            await answerDialog('cancel');
            assert.equal((await machine('log')).stops, 0);
            await press('stop');
            await answerDialog('confirm');
            await on('fresh-water');
            assert.equal((await machine('log')).stops, 1);
        });

        test('three refused confirms lead to the failed rinse, and a clear needs its second confirm', async () => {
            await toDescaling();
            await machine('finishStep');
            await on('fresh-water');
            await machine('refuse', 3);
            for (let count = 0; count < 2; count += 1) {
                await press('fresh-in');
                const refused = await until('the refusal', (v) => v.lines.includes('The machine did not accept this.'));
                assert.ok(refused.lines.includes('The water level is low. Fill the tank.'));
                assert.ok(refused.lines.includes('After 3 tries the rinse counts as failed.'));
                await fits('fresh-water-refused');
            }
            await press('fresh-in');
            const failed = await on('rinse-failed');
            assert.deepEqual(failed.buttons,
                ['Try the rinse again', 'Clear the acid lock', 'Support allowed one more rinse']);
            assert.ok(failed.lines.includes('Contact support and tell them this cause.'));
            await press('clear');
            assert.deepEqual((await on('clear-warning')).buttons, ['Back to the rinse', 'Clear the lock']);
            await press('back');
            await on('rinse-failed');
            await press('clear');
            await on('clear-warning');
            await press('clear-confirmed');
            assert.equal((await on('ended')).heading, 'The acid lock is cleared.');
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
            await machine('set', { step: 0, acidFlag: true, cause: 32 }, 'idle', 'descalePending');
            assert.deepEqual((await on('unfinished')).buttons, ['Start the rinse']);
            await press('rinse');
            await on('fresh-water');
            assert.deepEqual((await machine('log')).starts, ['rinse']);
        });

        test('the tank warning has no button and the machine goes on by itself', async () => {
            await toDescaling();
            await machine('tankOut');
            assert.deepEqual((await on('check-tank')).buttons, []);
        });

        test('the descale ends from a prompt before any acid is in', async () => {
            await on('start');
            await press('start');
            assert.deepEqual((await on('plain-water')).buttons, ['Water is in', 'End the descale']);
            await press('end');
            assert.equal((await view()).ask.question, 'End the descale?');
            await answerDialog('confirm');
            assert.equal((await on('ended', 'ended-no-acid')).heading, 'The descale ended before any acid went in.');
            assert.equal((await machine('log')).stops, 1);
        });

        test('level 3 names the service visit', async () => {
            await toDescaling();
            await machine('set', { step: 10, prompt: 6, promptNumber: 9, cause: 21, recommendedLevel: 3, progress: null },
                'waterPathRinse');
            const failed = await on('rinse-failed', 'service-visit');
            assert.ok(failed.lines.includes('Do not use the machine. It needs a service visit.'));
            assert.deepEqual(failed.buttons, ['Try the rinse again', 'Clear the acid lock']);
        });

        test('a prompt that the page does not know keeps a way to stop', async () => {
            await toDescaling();
            await machine('set', { prompt: 99 }, 'descaling');
            assert.deepEqual((await on('unknown')).buttons, ['Stop']);
        });

        test('a lost connection keeps the screen and says so', async () => {
            await toDescaling();
            await machine('connection', false);
            const lost = await until('the lost line', (v) => v.lost !== null);
            assert.equal(lost.screen, 'descaling');
            assert.equal(lost.lost, 'The connection to the machine is lost.');
            await fits('descaling-lost');
            await machine('connection', true);
            await on('open');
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
            assert.equal(got.update, null);
            assert.equal(got.screen, null);
            assert.deepEqual(await machine('log'), before);
        });
    });
}
