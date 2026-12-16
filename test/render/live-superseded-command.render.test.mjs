import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH, FLOOR } from '../harness/index.js';

const MODULES = ['/test/fixtures/live-command-outcome-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of [BENCH, FLOOR]) {
    const staged = (fn) => browser.withPage({ geometry }, async (page) => {
        await page.mount(STAGE, MODULES);
        await page.evalFn(() => window.__command.reset());
        const mounted = await page.evalFn(() => window.__command.mount());
        assert.deepEqual(page.pageErrors, [], 'the shell boots without throwing');
        assert.equal(mounted.ghc, true, 'the machine strip is drawn');
        await fn(page);
    });

    describe(`a machine command that a Stop drops @ ${geometry.name}`, () => {
        test('a Stop that drops a queued Espresso shows no failure', () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                window.__command.queueCommands();
                const asked = await window.__command.pressKey('espresso');
                await window.__command.pushMachine('flush', { pressure: 1, flow: 4 });
                const stopped = await window.__command.pressStop();
                const late = await window.__command.supersedeQueued();
                return {
                    asked,
                    stopped,
                    late,
                    commands: window.__command.commandsSeen(),
                    record: window.__command.record(),
                    text: window.__command.shownText(),
                };
            });

            assert.deepEqual(shown.commands, ['espresso', 'idle']);
            assert.equal(shown.asked.outcome, 'sending');
            assert.equal(shown.record.requested, 'idle');
            assert.equal(shown.record.status, 'sent');
            assert.equal(shown.late.outcome, shown.stopped.outcome, 'the late answer changes nothing on screen');
            assert.equal(shown.late.error, null);
            assert.equal(shown.late.retry, false);
            assert.doesNotMatch(shown.text, /Command not sent/);
            assert.doesNotMatch(shown.text, /It did not answer/);
        }));

        test('a superseded Espresso with no Stop from this screen shows no failure', () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                window.__command.queueCommands();
                await window.__command.pressKey('espresso');
                const late = await window.__command.supersedeQueued();
                return { late, record: window.__command.record(), text: window.__command.shownText() };
            });

            assert.equal(shown.record.status, 'idle');
            assert.equal(shown.late.outcome, null);
            assert.equal(shown.late.error, null);
            assert.equal(shown.late.retry, false);
            assert.doesNotMatch(shown.text, /Command not sent/);
        }));

        test('any other failure still shows Command not sent', () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                window.__command.failCommands(409);
                const notices = await window.__command.pressKey('espresso');
                return { notices, text: window.__command.shownText() };
            });

            assert.equal(shown.notices.outcome, 'failed');
            assert.match(shown.text, /Command not sent/);
        }));
    });
}
