import { test, describe, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { launch, GATE_A_GEOMETRIES, REPO_ROOT } from '../harness/index.js';

const MODULES = ['/test/fixtures/settings-shell-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';
const LEAF = 'maintenance-group-cleaning';
const SHOTS = process.env.DECAL_REVIEW_OUT ?? null;
const TAKE_OFF = 'Take the portafilter off slowly, over the drip tray.';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the group cleaning @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {
        let page;
        const machine = (name, ...args) => page.evalFn((n, a) => window.__settings.cleaning(n, ...a), name, args);
        const view = () => page.evalFn(() => {
            const root = window.__settings.bespokeEl().shadowRoot
                .querySelector('settings-group-cleaning-page')?.shadowRoot ?? null;
            const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim() ?? null;
            const all = (selector) => [...root?.querySelectorAll(selector) ?? []];
            return {
                screen: root?.getElementById('cleaning')?.dataset.screen ?? null,
                heading: text(root?.getElementById('cleaning-heading')),
                time: text(root?.getElementById('cleaning-time')),
                alerts: all('.alert').map(text),
                lines: all('.line').map(text),
                steps: all('ol li').map(text),
                needs: all('ul li').map(text),
                refused: text(root?.getElementById('cleaning-refused')),
                lost: text(root?.getElementById('cleaning-lost')),
                buttons: all('.buttons ui-button').map(text),
                main: all('.buttons ui-button[variant="primary"]').map(text),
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
                const root = window.__settings.bespokeEl().shadowRoot
                    .querySelector('settings-group-cleaning-page').shadowRoot;
                const box = pane.getBoundingClientRect();
                const parts = [...root.querySelectorAll('h3, p, li, ui-button')].map((el) => el.getBoundingClientRect());
                return {
                    scroll: pane.scrollHeight - pane.clientHeight,
                    across: pane.scrollWidth - pane.clientWidth,
                    right: Math.max(...parts.map((r) => r.right)) - box.right,
                };
            });
            assert.ok(report.scroll <= 1 && report.across <= 1 && report.right <= 0.5,
                `${name} does not fit: ${JSON.stringify(report)}`);
        };
        const shoot = async (name) => {
            await fits(name);
            if (SHOTS) await writeFile(join(SHOTS, `${geometry.name}-${name}.png`), await page.screenshot());
        };
        const press = async (id) => {
            assert.equal(await page.evalFn((i) => {
                const button = window.__settings.bespokeEl().shadowRoot
                    .querySelector('settings-group-cleaning-page').shadowRoot.getElementById(`cleaning-${i}`);
                button?.click();
                return button !== null;
            }, id), true, `no button ${id}`);
            await page.settle();
        };
        const serve = async (entries) => {
            await page.evalFn((e) => window.__settings.capabilities(e).then(() => true), entries);
            await page.settle();
        };
        const start = async (run) => {
            await press(run);
            await press('start');
            await until('the run', (v) => v.screen === 'working');
        };

        beforeEach(async () => {
            page = await browser.newPage({ geometry });
            await page.mount(STAGE, MODULES);
            await page.evalFn(() => window.__settings.mount().then(() => true));
            await page.settle();
            await serve(['scaleCalibration', 'groupCleaning']);
            await page.evalFn(async (leaf) => {
                await window.__settings.selectCategory('maintenance');
                await window.__settings.selectLeaf(leaf);
                return true;
            }, LEAF);
            await page.settle();
            await until('Choose', (v) => v.screen === 'choose');
        });
        afterEach(async () => { await page?.close(); });

        test('a full cleaning shows each screen, and each one fits', async () => {
            const choose = await view();
            assert.equal(choose.heading, 'Clean the group');
            assert.deepEqual(choose.needs,
                ['a blind basket', '3 g of espresso machine cleaner (1/2 teaspoon)', 'fresh water']);
            assert.deepEqual(choose.main, ['Clean with cleaner']);
            await shoot('1-choose');

            await press('clean');
            const prepare = await view();
            assert.deepEqual(prepare.alerts, ['Never put cleaner in the water tank.']);
            assert.equal(prepare.steps.length, 5);
            assert.deepEqual(prepare.buttons, ['Start the cleaning', 'Back']);
            await shoot('2-prepare');

            await press('start');
            await until('the heat', (v) => v.heading === 'The machine heats the water.');
            await machine('at', 3, 2, 184);
            const soak = await until('the soak', (v) => v.heading === 'The cleaner soaks.' && v.time !== null);
            assert.match(soak.time, /^3:0\d left$/);
            assert.deepEqual(soak.alerts, ['Do not touch the portafilter.']);
            assert.deepEqual(soak.buttons, ['Stop']);
            await shoot('3-clean');

            await machine('end', 1);
            const empty = await until('Empty', (v) => v.screen === 'empty');
            assert.equal(empty.steps[0], TAKE_OFF);
            assert.equal(empty.steps.length, 4);
            assert.deepEqual(empty.buttons, ['Flush', 'Next']);
            await shoot('4-empty');
            await page.evalFn(() => window.__settings.cleaningFlush(false));

            await press('next');
            assert.equal((await view()).heading, 'Put the blind basket in again');
            await shoot('5-basket-again');

            await press('start');
            await until('the rinse', (v) => v.screen === 'working');
            await machine('at', 3, 4, 75);
            await until('the rinse', (v) => v.heading === 'The machine rinses the group.');
            await shoot('6-rinse');

            await machine('end', 1);
            const finish = await until('Finish', (v) => v.screen === 'finish');
            assert.deepEqual(finish.lines, ['The group is clean.']);
            assert.deepEqual(finish.buttons, ['Done']);
            await page.evalFn(() => window.__settings.cleaningFlush(true));
            await until('Flush', (v) => v.screen === 'finish');
            await shoot('7-finish');
            await press('done');
            assert.deepEqual((await view()).main, ['Clean with cleaner']);
        });

        test('a stopped run, a shut drain and a power cut show what to do', async () => {
            await start('clean');
            await machine('at', 3, 2, 184);
            await until('the soak', (v) => v.heading === 'The cleaner soaks.');
            await press('stop');
            await until('the safe end', (v) => v.heading === 'The pressure goes down.' && v.buttons.length === 0);
            await machine('end', 2);
            const stopped = await until('the end', (v) => v.screen === 'ended');
            assert.equal(stopped.heading, 'The cleaning did not finish');
            assert.ok(stopped.lines.includes('You stopped it.') && stopped.lines.includes(TAKE_OFF));
            assert.deepEqual(stopped.main, ['Rinse with water only']);
            await shoot('8-stopped');

            await start('rinse');
            await machine('at', 3, 4, 60);
            await machine('end', 9);
            const slow = await until('the slow drain', (v) => v.screen === 'ended');
            assert.deepEqual(slow.lines, ['The drain opened late.', TAKE_OFF]);
            assert.deepEqual(slow.buttons, ['Rinse with water only', 'Back']);
            await shoot('8-slow-drain');

            await start('rinse');
            await machine('at', 3, 4, 60);
            await machine('end', 4, false);
            const shut = await until('the drain', (v) => v.screen === 'ended');
            assert.ok(!shut.lines.includes(TAKE_OFF));
            assert.equal(shut.alerts[0], 'Do not take the portafilter off. It is under pressure.');
            assert.deepEqual(shut.buttons, []);
            await shoot('8-drain');
            await page.evalFn(async (leaf) => {
                await window.__settings.selectLeaf('maintenance-transport-mode');
                await window.__settings.selectLeaf(leaf);
                return true;
            }, LEAF);
            const again = await until('the drain again', (v) => v.screen === 'ended');
            assert.deepEqual([again.alerts, again.buttons], [shut.alerts, []]);

            await machine('plug', { rinseNecessary: true });
            await until('the restart', (v) => v.buttons.includes('Back'));
            await press('back');
            await shoot('1-choose-pressure');
            await press('clean');
            const held = await view();
            assert.deepEqual(held.alerts,
                ['The portafilter can be under pressure. Do not force it.', 'Never put cleaner in the water tank.']);
            assert.deepEqual(held.lines, ['Empty the water tank and rinse it.']);
            await shoot('2-prepare-pressure');
            await press('back');
            await start('rinse');
            await machine('unplug');
            await until('the loss', (v) => v.lost === 'The connection to the machine is lost.');
            await shoot('8-lost');
            await machine('plug', { rinseNecessary: true });
            const cut = await until('the power cut', (v) => v.screen === 'ended');
            assert.equal(cut.alerts[0], 'The portafilter can be under pressure. Do not force it.');
            await shoot('8-power-cut');
        });

        test('a connection that ends in a run keeps the page, the warning and Stop', async () => {
            await start('clean');
            await machine('at', 3, 2, 184);
            await until('the soak', (v) => v.heading === 'The cleaner soaks.');
            await machine('unplug');
            await serve(null);
            const lost = await until('the loss', (v) => v.screen === 'lost');
            assert.deepEqual(lost.alerts, ['The portafilter can be under pressure. Do not force it.']);
            assert.deepEqual(lost.buttons, ['Stop']);
            await machine('plug', { run: 1, result: 2, rinseNecessary: true });
            await serve(['scaleCalibration', 'groupCleaning']);
            const back = await until('the true state', (v) => v.screen === 'ended');
            assert.equal(back.alerts[0], 'The portafilter can be under pressure. Do not force it.');
        });

        test('each screen fits in each language', async () => {
            const codes = (await readdir(join(REPO_ROOT, 'i18n')))
                .filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
            assert.ok(codes.length > 15, `${codes}`);
            const inEach = async (name) => {
                const english = (await view()).heading;
                for (const code of codes) {
                    await page.evalFn(async (language) => {
                        const { translations } = await import('/src/lib/i18n.js');
                        const { strings } = await (await fetch(`/i18n/${language}.json`)).json();
                        translations.set(language, strings);
                        document.documentElement.lang = language;
                        document.documentElement.dir = ['ar', 'he'].includes(language) ? 'rtl' : 'ltr';
                        return true;
                    }, code);
                    await fits(`${name} in ${code}`);
                    if (code !== 'en') assert.notEqual((await view()).heading, english, `${name} in ${code}`);
                    if (SHOTS && geometry.name === 'bench' && ['de', 'he', 'ko'].includes(code)) {
                        await writeFile(join(SHOTS, `language-${code}-${name}.png`), await page.screenshot());
                    }
                }
                await page.evalFn(() => import('/src/lib/i18n.js').then(({ translations }) => {
                    translations.set('en', {});
                    document.documentElement.lang = 'en';
                    document.documentElement.dir = 'ltr';
                    return true;
                }));
            };
            await inEach('choose');
            await press('clean');
            await inEach('prepare');
            await press('start');
            await until('the run', (v) => v.screen === 'working');
            await inEach('heat');
            await machine('at', 3, 2, 184);
            await machine('end', 1);
            await until('Empty', (v) => v.screen === 'empty');
            await inEach('empty');
            await press('next');
            await inEach('again');
            await press('start');
            await until('the rinse', (v) => v.screen === 'working');
            await machine('at', 3, 4, 75);
            await machine('end', 3);
            await until('the end', (v) => v.screen === 'ended');
            await inEach('ended');
            await machine('serve', { result: 4, safeToOpen: false });
            await until('the drain', (v) => v.buttons.length === 0);
            await inEach('drain');
            await machine('serve', { result: 7 });
            await until('the front switch', (v) => v.buttons.length === 2);
            await press('back');
            await inEach('choose-pressure');
            await press('clean');
            await inEach('prepare-pressure');
        });

        test('a refused start keeps the screen and shows the reason', async () => {
            await press('clean');
            await machine('refuse', 25);
            await press('start');
            const refused = await until('the reason', (v) => v.refused !== null);
            assert.equal(refused.screen, 'prepare');
            assert.equal(refused.refused, 'Fill the water tank first.');
            await shoot('9-refused');
        });

        test('the page is not in the list without the capability', async () => {
            const inList = () => page.evalFn(() => [...document.querySelector('settings-screen').shadowRoot
                .querySelectorAll('#subnav ui-subnav-row')].some((row) => row.textContent.trim() === 'Group Cleaning'));
            assert.equal(await inList(), true);
            await serve(['scaleCalibration']);
            await page.evalFn(() => window.__settings.selectCategory('maintenance').then(() => true));
            await page.settle();
            assert.equal(await inList(), false);
        });

        test('both firmware buttons are off while the machine cleans', async () => {
            await page.evalFn(async () => {
                await window.__settings.selectCategory('updates');
                await window.__settings.selectLeaf('updates-firmware-update');
                await window.__settings.firmwareCatalog({
                    machine: { build: 336, model: 'Bengle' },
                    artifacts: [{ id: 'de1-340', build: 340, versionLabel: 'v340' }],
                    recommendedArtifactId: 'de1-340',
                    updateAvailable: true,
                });
                return true;
            });
            await page.settle();
            const off = () => page.evalFn(() => ['firmware-latest', 'firmware-file'].map((id) => window.__settings
                .bespokeEl().shadowRoot.getElementById(id)?.hasAttribute('disabled') ?? null));
            await page.evalFn(() => window.__settings.machineState('idle'));
            await page.settle();
            assert.deepEqual(await off(), [false, false]);
            await page.evalFn(() => window.__settings.machineState('cleaning'));
            await page.settle();
            assert.deepEqual(await off(), [true, true]);
        });
    });
}
