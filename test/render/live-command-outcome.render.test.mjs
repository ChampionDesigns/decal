/**
 * What Live says about a press that did not work: a machine command, a tare, and a key
 * typed while a dialog is open. Every press is on a rendered control or on the document.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, BENCH } from '../harness/index.js';

const MODULES = ['/test/fixtures/live-command-outcome-fixture.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"></div>';

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

const staged = (fn) => browser.withPage({ geometry: BENCH }, async (page) => {
    await page.mount(STAGE, MODULES);
    await page.evalFn(() => window.__command.reset());
    const mounted = await page.evalFn(() => window.__command.mount());
    assert.deepEqual(page.pageErrors, [], 'the shell boots without throwing');
    assert.equal(mounted.ghc, true, 'the machine strip is drawn, or there is nothing to press');
    await fn(page);
});

describe('a machine command that did not work @ bench', () => {
    test('a REFUSED start is quoted on screen, with a retry', () => staged(async (page) => {
        const shown = await page.evalFn(async () => {
            window.__command.refuseCommands();
            return window.__command.pressKey('espresso');
        });

        assert.equal(shown.outcome, 'refused');
        assert.match(shown.error, /No scale detected/,
            "the machine's own sentence is what a person reads, not our paraphrase");
        assert.equal(shown.kind, 'block_no_scale', 'the typed refusal is told apart in the DOM');
        assert.ok(shown.retry, 'a refusal a person can answer must offer the press again');
    }));

    test('a 503 is visible too, and offers the retry', () => staged(async (page) => {
        const shown = await page.evalFn(async () => {
            window.__command.failCommands(503);
            return window.__command.pressKey('espresso');
        });

        assert.equal(shown.outcome, 'failed', 'a failure the machine reported must be reported on screen');
        assert.ok(shown.error, 'a failure with no sentence on screen is an inert button');
        assert.ok(shown.retry, 'and it must be retryable');
    }));

    test('a network that is not there, and a request that never answers, both speak',
        () => staged(async (page) => {
            const dropped = await page.evalFn(async () => {
                window.__command.dropNetwork();
                return window.__command.pressKey('steam');
            });
            assert.equal(dropped.outcome, 'failed', 'a rejected fetch is an ending like any other');
            assert.ok(dropped.retry);

            const hung = await page.evalFn(async () => {
                window.__command.hangCommands();
                await window.__command.pressKey('flush', { wait: 60 });
                return window.__command.notices();
            });
            assert.equal(hung.outcome, 'sending',
                'while it is out, the surface says so rather than nothing');
        }));

    test('a STOP that never reached the machine says so', () => staged(async (page) => {
        const shown = await page.evalFn(async () => {
            await window.__command.pushMachine('espresso', { pressure: 6, flow: 2.1 });
            window.__command.failCommands(500);
            return window.__command.pressStop();
        });

        assert.equal(shown.outcome, 'failed',
            'a stop that did not arrive is the one press that must never look like it did');
        assert.ok(shown.retry);
    }));

    test('a WAKE that failed is retained on Live, though Live never sent it',
        () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                await window.__command.pushMachine('sleeping');
                window.__command.failCommands(503);
                return window.__command.wake();
            });

            assert.equal(shown.outcome, 'failed');
            assert.ok(shown.error, 'the wake failed silently and the blank simply came back');
            assert.ok(shown.retry, 'and there was no way to ask again from here');
        }));

    test('a wake the machine ACCEPTS and then ignores is not reported as a success',
        () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                await window.__command.pushMachine('sleeping');
                return window.__command.wake();
            });

            assert.equal(shown.outcome, 'waiting',
                'a 200 is the request landing, never the machine waking');
            assert.ok(shown.note, 'and the surface has to say which of the two it knows');
        }));

    test('a page that opens after a confirmed Stop says nothing, and a new Stop is confirmed on it',
        () => staged(async (page) => {
            const seen = await page.evalFn(async () => {
                const api = window.__command;
                const stop = async () => {
                    await api.pushMachine('espresso', { pressure: 6, flow: 2.1 });
                    await api.pressStop();
                    return (await api.pushMachine('idle')).notices;
                };
                return { first: await stop(), again: await api.openAgain(), next: await stop() };
            });
            assert.equal(seen.first.outcome, 'confirmed');
            assert.deepEqual([seen.again.outcome, seen.again.note, seen.again.error], [null, null, null]);
            assert.equal(seen.next.outcome, 'confirmed');
            assert.equal(seen.next.note, seen.first.note);
        }));

    test('a page that opens while a command is on its way shows it', () => staged(async (page) => {
        const seen = await page.evalFn(async () => {
            window.__command.hangCommands();
            await window.__command.pressKey('flush', { wait: 60 });
            return window.__command.openAgain();
        });
        assert.equal(seen.outcome, 'sending');
    }));

    test('the retry sends the same command again, through the same door',
        () => staged(async (page) => {
            const after_ = await page.evalFn(async () => {
                window.__command.failCommands(503);
                await window.__command.pressKey('hot-water');
                window.__command.acceptCommands();
                return window.__command.retry();
            });

            assert.deepEqual(after_.commands, ['hotWater', 'hotWater'],
                'the retry must ask for what was asked for, not for what is on screen now');
            assert.equal(after_.notices.error, null, 'and the banner goes when it succeeds');
        }));

    test('the dismissal clears the record, not just the pixels', () => staged(async (page) => {
        const after_ = await page.evalFn(async () => {
            window.__command.failCommands(503);
            await window.__command.pressKey('espresso');
            const shown = await window.__command.dismiss();
            return { shown, record: window.__command.record() };
        });

        assert.equal(after_.shown.error, null, 'the banner is gone');
        assert.equal(after_.record.status, 'idle',
            'a surface that hid an ending the store still held would be two owners of one state');
    }));

    test('the machine doing it is the confirmation, and it is the only one',
        () => staged(async (page) => {
            const sent = await page.evalFn(() => window.__command.pressKey('espresso'));
            assert.equal(sent.outcome, 'waiting', 'the route answered; the machine has not moved');

            const running = await page.evalFn(() => window.__command.pushMachine('espresso', { pressure: 6 }));
            assert.equal(running.notices.outcome, 'confirmed',
                "only the machine's own feed can confirm a state request");
        }));

    test('a confirmation is a moment: it retires, and the column costs the chart nothing again',
        () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                await window.__command.pressKey('espresso');
                await window.__command.pushMachine('espresso', { pressure: 6 });
                const confirmed = window.__command.notices();
                const from = performance.now();
                const deadline = performance.now() + 24200;
                await new Promise((done, fail) => {
                    const poll = () => {
                        if (performance.now() - from >= 4200) done();
                        else if (performance.now() > deadline) fail(new Error('the page clock never moved 4200 ms'));
                        else setTimeout(poll, 15);
                    };
                    poll();
                });
                const later = await window.__command.pushMachine('espresso', { pressure: 6.2 });
                return { confirmed, later: later.notices };
            });

            assert.equal(shown.confirmed.outcome, 'confirmed');
            assert.equal(shown.later.note, null, 'the line stayed after it had been read');
            assert.equal(shown.later.error, null, 'and it did not turn into an alarm on the way out');
        }));

    test('A FAILED COMMAND LEAVES THE READINGS ALONE — they are about the machine, not the press',
        () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                await window.__command.pushMachine('idle', { pressure: 6.1, flow: 2.4 });
                window.__command.failCommands(503);
                await window.__command.pressKey('steam');
                await window.__command.pushMachine('idle', { pressure: 7.2, flow: 1.8 });
                const pressureOf = () => window.__command.readings()
                    .find((tile) => tile.label === 'Pressure')?.value;
                const deadline = performance.now() + 5000;
                while (pressureOf() !== '7.2' && performance.now() < deadline) {
                    await new Promise((done) => { setTimeout(done, 20); });
                }
                return { notices: window.__command.notices(), readings: window.__command.readings() };
            });

            assert.equal(shown.notices.outcome, 'failed', 'the command failure is on screen');
            const pressure = shown.readings.find((tile) => tile.label === 'Pressure');
            assert.equal(pressure.value, '7.2',
                'telemetry kept arriving and kept being drawn while the command surface said no');
        }));

    test('the two surfaces stay apart: a command failure is not drawn as a profile refusal',
        () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                window.__command.failCommands(503);
                return window.__command.pressKey('espresso');
            });
            assert.equal(shown.refusal, null,
                'the refusal banner is about arming a profile and must not answer for a press');
            assert.ok(shown.error, 'and the press has its own surface');
        }));
});

describe('the tare answers for itself @ bench', () => {
    test('a REFUSED tare is quoted, with a retry', () => staged(async (page) => {
        const shown = await page.evalFn(async () => {
            window.__command.refuseTare();
            return window.__command.pressTare();
        });

        assert.equal(shown.tareStatus, 'refused');
        assert.match(shown.tare, /shot is in progress/, "the machine's own words");
        assert.ok(shown.tareRetry);
    }));

    test('a tare the scale never answers is UNCONFIRMED, not tared', () => staged(async (page) => {
        const shown = await page.evalFn(async () => {
            await window.__command.pushScale(18.4);
            return window.__command.pressTare({ wait: 3000 });
        });

        assert.equal(shown.tareStatus, 'unconfirmed');
        assert.ok(shown.tareRetry, 'the one ending a person most needs to be able to answer');
    }));

    test('A STALE ZERO CANNOT CONFIRM A TARE, and a fresh one can', () => staged(async (page) => {
        const stale = await page.evalFn(async () => {
            await window.__command.pushScale(0);
            /* Long enough for the scale feed's own budget to expire on the reading. */
            await new Promise((done) => { setTimeout(done, 4200); });
            return window.__command.pressTare({ wait: 3000 });
        });
        assert.equal(stale.tareStatus, 'unconfirmed',
            'a zero older than the request cannot confirm it');

        const fresh = await page.evalFn(async () => {
            await window.__command.pushScale(18.4);
            const done = window.__command.pressTare({ wait: 800 });
            await window.__command.pushScale(0.02);
            return done;
        });
        assert.equal(fresh.tareStatus, 'done', 'nonzero to zero, on a frame from this attempt');
    }));

    test('a scale already at zero says so, and does not claim an operation it could not see',
        () => staged(async (page) => {
            const shown = await page.evalFn(async () => {
                await window.__command.pushScale(0.01);
                const done = window.__command.pressTare({ wait: 800 });
                await window.__command.pushScale(0.01);
                return done;
            });

            assert.equal(shown.tareStatus, 'already-zero');
            assert.notEqual(shown.tareStatus, 'done',
                'nothing could move, so nothing was observed — and the surface says which');
        }));

    test('the tare retry is the tile\'s own gesture, and it asks again', () => staged(async (page) => {
        const after_ = await page.evalFn(async () => {
            window.__command.failTare(500);
            await window.__command.pressTare();
            return window.__command.retry('tare');
        });

        assert.equal(after_.tares, 2, 'the retry reached the same route the tile does');
    }));
});

describe('a dialog owns the keyboard @ bench', () => {
    test('E, W, S, F and P cannot start the machine through an open keypad',
        () => staged(async (page) => {
            const opened = await page.evalFn(() => window.__command.openKeypad());
            assert.equal(opened.open, true, 'the keypad is up');
            assert.equal(opened.modalOpen, true, 'and the screen knows it');

            for (const key of ['e', 'w', 's', 'f', 'p']) {
                const typed = await page.evalFn(
                    (k) => window.__command.typeKeyInKeypad(k), key,
                );
                assert.deepEqual(typed.commands, [],
                    `"${key}" reached the machine through a dialog that had made everything else inert`);
            }
        }));

    test('the shortcuts come back when the dialog is dismissed', () => staged(async (page) => {
        const back = await page.evalFn(async () => {
            await window.__command.openKeypad();
            await window.__command.closeKeypad();
            return window.__command.typeKey('e');
        });

        assert.equal(back.notices.modalOpen, undefined, 'the reading is the command list below');
        assert.deepEqual(back.commands, ['espresso'],
            'the shortcuts come back when the dialog goes');
    }));

    test('STOP stays global, deliberately, and it is the only one', () => staged(async (page) => {
        const stopped = await page.evalFn(async () => {
            await window.__command.pushMachine('espresso', { pressure: 6 });
            await window.__command.openKeypad();
            return window.__command.typeKeyInKeypad(' ');
        });

        assert.deepEqual(stopped.commands, ['idle'],
            'a shot is running behind that dialog and the abort must not need it dismissed first');
    }));
});

describe('a key obeys the same gate as its button @ bench', () => {
    test('E, W, S and F send nothing while a drink runs, and Stop and Sleep still go out',
        () => staged(async (page) => {
            const sent = await page.evalFn(async () => {
                await window.__command.pushMachine('espresso', { pressure: 6 });
                for (const key of ['e', 'w', 's', 'f']) await window.__command.typeKey(key);
                const drinks = window.__command.commandsSeen();
                await window.__command.typeKey('p');
                await window.__command.typeKey(' ');
                return { drinks, all: window.__command.commandsSeen() };
            });
            assert.deepEqual(sent, { drinks: [], all: ['sleeping', 'idle'] });
        }));

    test('Space stops a drink while the weight tile has the focus, and tares when no drink runs',
        () => staged(async (page) => {
            const seen = () => page.evalFn(() => ({
                commands: window.__command.commandsSeen(), tares: window.__command.taresSeen(),
            }));
            await page.evalFn((tile) => window.__h.need(tile).focus(),
                'live-screen >>> .gauges ui-stat-tile[data-press="tare"]');
            await page.press('e');
            await page.evalFn(() => window.__command.pushMachine('espresso', { pressure: 6 }));
            await page.press(' ');
            assert.deepEqual(await seen(), { commands: ['espresso', 'idle'], tares: 0 });
            await page.evalFn(() => window.__command.pushMachine('idle'));
            await page.press(' ');
            assert.deepEqual(await seen(), { commands: ['espresso', 'idle'], tares: 1 });
        }));
});

describe('Space on the live chart @ bench', () => {
    test('Space stops a drink while the chart has the focus', () => staged(async (page) => {
        await page.evalFn(() => window.__command.pushMachine('espresso', { pressure: 6 }));
        await page.evalFn((well) => window.__h.need(well).focus(), 'live-screen >>> ui-chart-card >>> .well');
        await page.press(' ');
        assert.deepEqual(await page.evalFn(() => window.__command.commandsSeen()), ['idle']);
    }));
});

describe('a start that the machine refuses @ bench', () => {
    const pressed = (page, reason) => page.evalFn(async (given) => {
        if (given !== null) await window.__command.refuseInMachine(given);
        return window.__command.pressKey('espresso', { wait: 900 });
    }, reason);

    test('the page shows the reason of the machine', () => staged(async (page) => {
        const shown = await pressed(page, 25);
        assert.equal(shown.outcome, 'refused');
        assert.match(shown.error, /Fill the water tank first\./);
    }));

    test('a reason that the page does not know still shows that the machine refused', () => staged(async (page) => {
        const shown = await pressed(page, 777);
        assert.equal(shown.outcome, 'refused');
        assert.match(shown.error, /The machine cannot do this now\./);
    }));

    test('an app without the reason shows no refusal', () => staged(async (page) => {
        const shown = await pressed(page, null);
        assert.equal(shown.error, null);
    }));
});

describe('a profile that did not reach the machine @ bench', () => {
    const failed = (message) => ({
        kind: 'profileUploadFailed', severity: 'warning', timestamp: '2026-08-17T09:14:20.000Z', message,
    });
    const lines = (page, errors) => page.evalFn(async (list) => {
        const out = [];
        for (const error of list) out.push((await window.__command.pushConnectionError(error)).line);
        return out;
    }, errors);

    test('one line shows while the app reports it, and goes away with the report', () => staged(async (page) => {
        assert.deepEqual(await lines(page, [failed('The profile upload failed.'), null]),
            ['The profile did not reach the machine. The app sends it again.', null]);
    }));

    test('a profile that the machine cannot use has its own line', () => staged(async (page) => {
        assert.deepEqual(await lines(page, [failed('Profile not sent to the machine: a step is not supported')]),
            ['This machine cannot use this profile.']);
    }));
});

describe('Sleep while a drink runs @ bench', () => {
    const SENDING = 'Sending Sleep';
    const STOPS = 'The drink stops.';

    test('the message says that the drink stops only after the request is answered',
        () => staged(async (page) => {
            const seen = await page.evalFn(async () => {
                window.__command.holdCommands();
                await window.__command.pushMachine('espresso', { pressure: 6 });
                const sending = (await window.__command.typeKey('p')).notices;
                const answered = await window.__command.answerHeld();
                return [sending.note, answered.note];
            });
            assert.deepEqual(seen, [SENDING, STOPS]);
        }));

    test('the message says that the drink stops, and nothing about Sleep until the machine sleeps',
        () => staged(async (page) => {
            const seen = await page.evalFn(async () => {
                await window.__command.pushMachine('espresso', { pressure: 6 });
                const pressed = (await window.__command.typeKey('p')).notices;
                const stopped = (await window.__command.pushMachine('idle')).notices;
                const asleep = (await window.__command.pushMachine('sleeping')).notices;
                return [pressed.note, stopped.note, asleep.note];
            });
            assert.deepEqual(seen, [STOPS, null, null]);
        }));

    test('a drink that stops before the request is answered leaves no message behind',
        () => staged(async (page) => {
            const seen = await page.evalFn(async () => {
                window.__command.holdCommands();
                await window.__command.pushMachine('steam');
                const sending = (await window.__command.typeKey('p')).notices;
                const stopped = (await window.__command.pushMachine('idle')).notices;
                const answered = await window.__command.answerHeld();
                return [sending.note, stopped.note, answered.note];
            });
            assert.deepEqual(seen, [SENDING, SENDING, null]);
        }));

    test('Sleep with no drink keeps its message', () => staged(async (page) => {
        const note = await page.evalFn(async () => (await window.__command.typeKey('p')).notices.note);
        assert.equal(note, 'Sleep sent — waiting for the machine');
    }));
});

describe('a scale that gives no weight @ bench', () => {
    const LINE = 'The scale gives no correct weight. The drink will not stop at its weight.';
    const SILENT = [{ at: 0, stale: true }, { at: 600, stale: true }, { at: 1200, stale: true }];

    const shots = (page, steps) => page.evalFn(async (steps) => {
        await window.__command.pushMachine('espresso', { pressure: 6 });
        const out = [];
        for (const [state, fields] of steps) out.push(await window.__command.pushShot(state, fields));
        return out;
    }, steps);

    const before = (page, frames, state = 'idle') => page.evalFn(async (frames, state) => {
        await window.__command.pushMachine(state);
        return window.__command.pushScaleFrames(frames);
    }, frames, state);

    test('silent in a shot: the line shows until the shot ends', () => staged(async (page) => {
        assert.deepEqual(await shots(page, [
            ['preheating'], ['pouring', { scaleLost: true }], ['stopping', { scaleLost: true }],
            ['finished', { scaleLost: true }],
        ]), [null, LINE, LINE, null]);
    }));

    test('silent and then good again in the same shot: the line stays', () => staged(async (page) => {
        assert.deepEqual(await shots(page, [['preheating'], ['preheating', { scaleLost: true }]]), [null, LINE]);
        const after_ = await page.evalFn(() => window.__command.pushScaleFrames([{ at: 0, stale: true }, { at: 200, stale: false }]));
        assert.equal(after_, LINE);
    }));

    const onBengle = (page) => page.evalFn(async () => {
        window.__command.reset();
        window.__command.setCapabilities(['integratedScale', 'stopAtWeight']);
        await window.__command.mount();
    });

    test('a Bengle with good frames shows nothing when the app lost the scale', () => staged(async (page) => {
        await onBengle(page);
        assert.deepEqual(await shots(page, [['preheating'], ['pouring', { scaleLost: true }]]), [null, null]);
        assert.equal(await page.evalFn(() => window.__command.pushScaleFrames([{ at: 0, stale: false }])), null);
    }));

    test('a Bengle with one silent frame in a shot shows the line until the shot ends', () => staged(async (page) => {
        await onBengle(page);
        assert.deepEqual(await shots(page, [['preheating'], ['pouring']]), [null, null]);
        const seen = await page.evalFn(async () => [
            await window.__command.pushScaleFrames([{ at: 0, stale: true }, { at: 100, stale: false }]),
            await window.__command.pushShot('stopping', { scaleLost: true }),
            await window.__command.pushShot('finished', { scaleLost: true }),
        ]);
        assert.deepEqual(seen, [LINE, LINE, null]);
    }));

    test('the weight tile shows no weight for a silent frame, and no other text about the scale', () => staged(async (page) => {
        await onBengle(page);
        const seen = await page.evalFn(async () => {
            const weight = () => window.__command.readings().find((tile) => tile.label === 'Weight')?.value;
            await window.__command.pushMachine('idle');
            await window.__command.pushScaleFrames([{ at: 0, weight: 12.3, stale: false }], { wait: 400 });
            const good = weight();
            await window.__command.pushScaleFrames([{ at: 100, weight: 12.3, stale: true }], { wait: 400 });
            return { good, silent: weight(), text: window.__command.shownText() };
        });
        assert.match(seen.good, /12\.3/);
        assert.doesNotMatch(seen.silent ?? '', /\d/);
        assert.doesNotMatch(seen.text, /no scale/i);
    }));

    test('a tare on a silent scale does not keep the line away, before the start and in the pour', () => staged(async (page) => {
        await onBengle(page);
        const seen = await page.evalFn(async () => {
            const command = window.__command;
            let at = 0;
            const silent = async (ms, machine) => {
                for (const end = at + ms; at < end;) {
                    at += 200;
                    await command.pushMachine(...machine);
                    await command.pushScaleFrames([{ at, stale: true }], { wait: 80 });
                }
                return command.scaleLine();
            };
            const before = await silent(1600, ['idle']);
            await command.pressTare();
            const pressed = command.scaleLine();
            for (let i = 0; i < 40 && command.tareRecord().status === 'working'; i += 1) await silent(200, ['idle']);
            const { status } = command.tareRecord();
            const ended = await silent(200, ['idle']);
            await command.pushShot('preheating');
            await silent(200, ['espresso', { pressure: 6 }]);
            const pour = await command.pushShot('pouring', { scaleLost: true });
            return { before, pressed, status, ended, pour };
        });
        assert.deepEqual(seen, { before: LINE, pressed: null, status: 'unconfirmed', ended: LINE, pour: LINE });
    }));

    test('the line leaves the time, the pressure and the flow in view', () => staged(async (page) => {
        await shots(page, [['pouring', { scaleLost: true }]]);
        const covers = await page.evalFn(() => {
            const root = document.querySelector('live-screen').shadowRoot;
            const line = root.querySelector('#scale-silent').getBoundingClientRect();
            return [...root.querySelectorAll('.gauges ui-stat-tile')].some((tile) => {
                const box = tile.getBoundingClientRect();
                return line.bottom > box.top + 4 && line.top < box.bottom;
            });
        });
        assert.equal(covers, false);
    }));

    test('silent before a start: the line shows after more than one second', () => staged(async (page) => {
        assert.equal(await before(page, SILENT.slice(0, 2)), null);
        assert.equal(await before(page, SILENT.slice(2)), LINE);
        assert.equal(await before(page, [{ at: 1400, stale: false }]), null);
    }));

    test('silent for less than one second at a time shows nothing', () => staged(async (page) => {
        assert.equal(await before(page, [
            { at: 0, stale: true }, { at: 900, stale: true }, { at: 1000, stale: false },
            { at: 1100, stale: true }, { at: 2000, stale: true },
        ]), null);
    }));

    test('a machine that starts up shows nothing, and the time counts from the end of the start', () => staged(async (page) => {
        assert.equal(await before(page, SILENT, 'booting'), null);
        assert.equal(await before(page, [{ at: 1300, stale: true }]), null);
        assert.equal(await before(page, [{ at: 2400, stale: true }]), LINE);
    }));

    test('a drink with no target weight shows nothing, before a start and in a shot', () => staged(async (page) => {
        await page.evalFn(async () => {
            window.__command.reset();
            window.__command.setTargetYield(0);
            await window.__command.mount();
        });
        assert.equal(await before(page, SILENT), null);
        assert.deepEqual(await shots(page, [['pouring', { scaleLost: true }]]), [null]);
    }));

    test('an app that does not send the field shows nothing', () => staged(async (page) => {
        assert.equal(await before(page, SILENT.map(({ at }) => ({ at }))), null);
    }));

    test('a shot that ends because the scale did not zero says why, until it is dismissed', () => staged(async (page) => {
        const WHY = 'The drink stopped because the scale did not zero.';
        await shots(page, [['preheating'], ['preheating', {
            event: 'decision',
            decision: { kind: 'abort', reason: 'tareUnconfirmed', details: '', data: {} },
        }], ['idle', { shotId: null }]]);
        const seen = await page.evalFn(async () => {
            await window.__command.pushMachine('idle');
            return [await window.__command.refusalLine(), await window.__command.dismissRefusal()];
        });
        assert.match(seen[0] ?? '', new RegExp(WHY));
        assert.equal(seen[1], null);
    }));
});
