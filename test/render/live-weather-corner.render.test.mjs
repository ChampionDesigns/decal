/**
 * The corner is weather's or the shot's. The Live band's fourth block carries the shot's
 * post-shot actions or the weather reading, one at a time, and a fresh reading takes it.
 * All five states a `weather` payload can produce are mounted at both render geometries.
 */

import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { launch, GATE_A_GEOMETRIES } from '../harness/index.js';
import { MIN_GLASS_HIT } from '../../src/lib/app-fit.js';

const MODULE = ['/src/screens/live-screen.js'];
const STAGE = '<div id="stage" style="inline-size: 100%; block-size: 100dvh"><live-screen></live-screen></div>';

/** A reading the corner draws: fresh, located, with today's range and three periods. */
const FRESH = Object.freeze({
    ok: true, place: 'Brunswick, Victoria, Australia', ageMinutes: 3,
    isDay: true, code: 2, temperature: 21.4, units: 'metric', high: 26, low: 12,
    periods: [
        { id: 'am', label: 'AM', probability: 20, amount: 0.2 },
        { id: 'pm', label: 'PM', probability: 70, amount: 4.2 },
        { id: 'night', label: 'NIGHT', probability: 35, amount: 1.1 },
    ],
});

/** The five states. `weatherState` hides a stale reading and a failed one. */
const STATES = Object.freeze([
    ['no weather at all', null, false],
    ['no location has ever been set', { ok: false, reason: 'no_location' }, true],
    ['a valid reading', FRESH, true],
    ['a reading that has aged out', { ...FRESH, ageMinutes: 240 }, false],
    ['a failed read', { ok: false, reason: 'network' }, false],
]);

const configure = (page, patch) => page.evalFn(async (props) => {
    const { r2MachineLimits } = await import('/src/data/adapters-r.js');
    const screen = window.__h.q('live-screen');
    screen.limits = r2MachineLimits(['cupWarmer']).value;
    Object.assign(screen, props);
    await screen.updateComplete;
}, patch);

/**
 * The block, measured. `reach` is the band's own scroll extent rather than its client
 * box, because the band is the screen's last-resort scroller.
 */
const READ_BLOCK = `(() => {
  const root = window.__h.q('live-screen').shadowRoot;
  const band = root.querySelector('live-foot').shadowRoot.querySelector('.band');
  const controls = root.querySelector('.foot-controls');
  const rate = root.querySelector('ui-rating-control');
  const wx = root.querySelector('ui-weather-corner');
  const bandBox = band.getBoundingClientRect();
  const box = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { w: +r.width.toFixed(1), h: +r.height.toFixed(1),
             top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) };
  };
  const inRate = (id) => {
    const el = rate ? rate.shadowRoot.getElementById(id) : null;
    if (!el) return null;
    const hit = window.__h.hitSquare(el, ${MIN_GLASS_HIT});
    return { ...box(el), misses: hit.misses, tested: hit.tested, covered: hit.covered };
  };
  return {
    children: [...controls.children].map((el) => el.tagName.toLowerCase()),
    controls: box(controls),
    weather: box(wx),
    weatherInk: wx ? wx.shadowRoot.textContent.replace(/\\s+/g, ' ').trim() : null,
    rainDrawn: wx ? Boolean(wx.shadowRoot.querySelector('.rain')?.getBoundingClientRect().height) : null,
    tempDrawn: wx ? Boolean(wx.shadowRoot.querySelector('.temp')?.getBoundingClientRect().height) : null,
    rate: box(rate),
    score: inRate('rate'),
    notes: inRate('notes'),
    handoff: inRate('handoff'),
    band: { top: +bandBox.top.toFixed(1), height: +bandBox.height.toFixed(1),
            reach: +(bandBox.top + band.scrollHeight).toFixed(1),
            scrollHeight: band.scrollHeight, clientHeight: band.clientHeight },
    inlineOverflow: band.scrollWidth > band.clientWidth + 1,
  };
})()`;

let browser;
before(async () => { browser = await launch(); });
after(async () => { await browser?.close(); });

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`the Live corner @ ${geometry.name} (${geometry.width}x${geometry.height})`, () => {

        const withShot = (weather, fn, extra = {}) => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULE);
            await page.settle(6);
            await configure(page, {
                weather,
                shotId: 'shot-1',
                rating: 73,
                dye2: true,
                historyCount: 12,
                storedShot: {
                    id: 'shot-1',
                    timestamp: '2026-08-13T10:15:57.783240',
                    workflow: { profile: { title: 'Extractamundo Dos! (2)' } },
                },
                storedDerivation: {
                    ok: true,
                    scalars: {
                        durationSeconds: 45, dose: 18, yield: 39, ratio: 2.2,
                        timeToFirstDrop: 8, averageFlow: 2.1, peakFlowAfterFirstDrop: 2.8,
                        averagePressure: 6.1, peakPressure: 9,
                    },
                    phases: {
                        preinfusion: { seconds: 15, weight: 10, volume: 17 },
                        extraction: { seconds: 30, weight: 29, volume: 30 },
                        total: { seconds: 45, weight: 39, volume: 47 },
                    },
                },
                ...extra,
            });
            await page.settle(4);
            assert.deepEqual(page.pageErrors, [], 'the band must render without throwing');
            await fn(page);
        });

        for (const [name, weather, corner] of STATES) {
            test(`the corner holds one thing, and weather takes it — ${name}`,
                () => withShot(weather, async (page) => {
                    const got = await page.eval(READ_BLOCK);

                    assert.deepEqual(got.children,
                        corner ? ['ui-weather-corner'] : ['ui-rating-control'],
                        `the corner holds ${JSON.stringify(got.children)}`);

                    if (corner) {
                        assert.equal(Math.round(got.weather.w / await page.fitScale()), 245,
                            'the corner is the sideways block at its own stated width');
                        assert.equal(got.tempDrawn, weather === FRESH,
                            'a located reading draws its temperature; the prompt draws the ask');
                        assert.equal(got.rate, null,
                            'the shot\'s buttons are absent, not shrunk');
                        return;
                    }

                    for (const [key, el] of [['score', got.score], ['notes', got.notes], ['handoff', got.handoff]]) {
                        assert.ok(el && el.w > 0 && el.h > 0,
                            `${key} has no box: ${JSON.stringify(el)}`);
                        assert.ok(el.tested > 0 && !el.covered,
                            `${key} is covered or has no point to test: ${JSON.stringify(el)}`);
                        assert.deepEqual(el.misses, [],
                            `a ${MIN_GLASS_HIT}px square over ${key} must reach it or a nearer control: `
                            + JSON.stringify(el));
                    }

                    assert.ok(got.notes.bottom <= got.band.reach + 1,
                        `the notes button ends at ${got.notes.bottom} and the band's content `
                        + `reaches ${got.band.reach}`);
                    assert.ok(got.score.top >= got.band.top - 1,
                        `the rating starts above the band's own scroll origin (${got.score.top} `
                        + `against ${got.band.top}) — a scroll container cannot scroll upward`);

                    assert.equal(got.inlineOverflow, false,
                        'the band must not overflow on the inline axis');
                }));
        }

        test('the corner NEVER COSTS THE CHART HEIGHT', () => withShot(FRESH, async (page) => {
            /* The claim is one-way: a corner holding weather may not ask for more band than
               the same corner holding the shot's buttons. */
            const withWeather = await page.eval(READ_BLOCK);
            await configure(page, { weather: null });
            await page.settle(4);
            const without = await page.eval(READ_BLOCK);

            assert.deepEqual(withWeather.children, ['ui-weather-corner']);
            assert.deepEqual(without.children, ['ui-rating-control']);
            assert.ok(withWeather.band.height <= without.band.height + 0.51,
                `weather grew the band from ${without.band.height} to `
                + `${withWeather.band.height} and took it off the chart`);
            assert.ok(withWeather.band.scrollHeight <= without.band.scrollHeight,
                `weather grew what the band has to scroll: ${withWeather.band.scrollHeight} `
                + `against ${without.band.scrollHeight}`);
        }));

        test('the rain strip is drawn, because nothing is sharing the width',
            () => withShot(FRESH, async (page) => {
                const got = await page.eval(READ_BLOCK);
                assert.match(got.weatherInk, /Chance of rain/);
                assert.equal(got.rainDrawn, true,
                    'the rain strip is on the band');
            }));

        test('while the record is still being written, weather still holds the corner',
            () => withShot(FRESH, async (page) => {
                await configure(page, { shotSaving: true });
                await page.settle(4);
                const got = await page.evalFn(() => {
                    const root = window.__h.q('live-screen').shadowRoot;
                    const controls = root.querySelector('.foot-controls');
                    return {
                        children: [...controls.children].map((el) => el.tagName.toLowerCase()),
                        waiting: Boolean(root.querySelector('.rating-waiting')),
                    };
                });
                assert.deepEqual(got.children, ['ui-weather-corner'],
                    'the waiting line waits its turn like the rating does');
                assert.equal(got.waiting, false);
            }));
    });
}

describe('the Live corner, fed by the weather store', () => {
    const geometry = GATE_A_GEOMETRIES[0];

    const withStore = (fn) => browser.withPage({ geometry }, async (page) => {
        await page.mount(STAGE, MODULE);
        await page.settle(6);
        await page.evalFn(async () => {
            const { createWeatherStore } = await import('/src/stores/weather-store.js');
            const { r2MachineLimits } = await import('/src/data/adapters-r.js');
            let listener = null;
            const sockets = {
                channel: () => ({ subscribe: (f) => { listener = f; return () => { listener = null; }; } }),
            };
            const weather = createWeatherStore({ sockets });
            weather.attach();
            window.__writes = [];
            window.__held = [];
            window.__answer = true;
            const plugins = {
                writeSettings: async (id, patch) => {
                    window.__writes.push([id, patch]);
                    const answer = window.__answer;
                    if (answer === 'throw') throw new Error('refused');
                    if (answer === 'hold') {
                        return new Promise((resolve) => {
                            window.__release = resolve;
                            window.__held.push(resolve);
                        });
                    }
                    return answer;
                },
            };
            const screen = window.__h.q('live-screen');
            screen.limits = r2MachineLimits(['cupWarmer']).value;
            screen.boot = { weather, plugins };
            await screen.updateComplete;
            window.__send = (frame) => listener && listener(frame);
        });
        await page.settle(4);
        assert.deepEqual(page.pageErrors, [], 'the screen must mount without throwing');
        await fn(page);
        assert.deepEqual(page.pageErrors, [], 'and run without throwing');
    });

    const corner = (page) => page.evalFn(() => Boolean(window.__h.q('live-screen')
        .shadowRoot.querySelector('ui-weather-corner')));

    test('a frame from the plugin puts the reading in the corner', () => withStore(async (page) => {
        assert.equal(await corner(page), false, 'no frame, no corner');
        await page.evalFn((r) => window.__send(r), FRESH);
        await page.settle(4);
        assert.equal(await corner(page), true);
    }));

    test('pressing the corner opens the detail, and a saved place is written to the plugin',
        () => withStore(async (page) => {
            await page.evalFn((r) => window.__send(r), FRESH);
            await page.settle(4);
            await page.click('live-screen >>> ui-weather-corner >>> .card');
            await page.settle(4);
            const open = await page.evalFn(() => Boolean(window.__h.q('live-screen')
                .shadowRoot.querySelector('weather-modal')));
            assert.equal(open, true, 'the corner opens the detail');
            await page.click('live-screen >>> weather-modal >>> .place .save');
            await page.settle(2);
            await page.evalFn(() => {
                window.__h.q('live-screen').shadowRoot.querySelector('weather-modal')
                    .shadowRoot.querySelector('#place').value = 'Fitzroy, AU';
            });
            await page.click('live-screen >>> weather-modal >>> .place .save');
            await page.settle(4);
            assert.deepEqual(await page.eval('window.__writes'),
                [['weather.reaplugin', { Location: 'Fitzroy, AU' }]]);
        }));

    const openField = async (page, typed) => {
        await page.evalFn((r) => window.__send(r), FRESH);
        await page.settle(4);
        await page.click('live-screen >>> ui-weather-corner >>> .card');
        await page.settle(4);
        await page.click('live-screen >>> weather-modal >>> .place .save');
        await page.settle(2);
        await page.evalFn((value) => {
            window.__h.q('live-screen').shadowRoot.querySelector('weather-modal')
                .shadowRoot.querySelector('#place').value = value;
        }, typed);
    };

    const place = (page) => page.evalFn(() => {
        const modal = window.__h.q('live-screen').shadowRoot.querySelector('weather-modal');
        const root = modal ? modal.shadowRoot : null;
        const field = root ? root.querySelector('#place') : null;
        const button = root ? root.querySelector('.place .save') : null;
        const failure = root ? root.querySelector('.place .failed') : null;
        return {
            open: Boolean(modal),
            field: field ? field.value : null,
            button: button ? button.textContent.trim() : null,
            disabled: button ? button.disabled : null,
            failure: failure ? failure.textContent.replace(/\s+/g, ' ').trim() : '',
        };
    });

    for (const [name, answer] of [['returns false', false], ['throws', 'throw']]) {
        test(`a location write that ${name} keeps the typed place, says so, and a second save tries again`,
            () => withStore(async (page) => {
                await openField(page, 'Fitzroy, AU');
                await page.evalFn((a) => { window.__answer = a; }, answer);
                await page.click('live-screen >>> weather-modal >>> .place .save');
                await page.settle(4);
                const failed = await place(page);
                assert.equal(failed.open, true, 'the detail stays open');
                assert.equal(failed.field, 'Fitzroy, AU', 'the typed place is still in the field');
                assert.equal(failed.button, 'Save');
                assert.equal(failed.disabled, false);
                assert.equal(failed.failure, 'The location was not saved. Try again.');

                await page.evalFn(() => { window.__answer = true; });
                await page.click('live-screen >>> weather-modal >>> .place .save');
                await page.settle(4);
                assert.deepEqual(await page.eval('window.__writes'), [
                    ['weather.reaplugin', { Location: 'Fitzroy, AU' }],
                    ['weather.reaplugin', { Location: 'Fitzroy, AU' }],
                ]);
                const saved = await place(page);
                assert.equal(saved.open, true);
                assert.equal(saved.field, null, 'the field closes once the write lands');
                assert.equal(saved.failure, '');
            }));
    }

    test('while the location write runs, the save says Saving and cannot be pressed again',
        () => withStore(async (page) => {
            await openField(page, 'Fitzroy, AU');
            await page.evalFn(() => { window.__answer = 'hold'; });
            await page.click('live-screen >>> weather-modal >>> .place .save');
            await page.settle(4);
            const running = await place(page);
            assert.equal(running.button, 'Saving');
            assert.equal(running.disabled, true);
            assert.equal(running.field, 'Fitzroy, AU');
            await page.evalFn(() => {
                window.__h.q('live-screen').shadowRoot.querySelector('weather-modal')
                    .shadowRoot.querySelector('#place').focus();
            });
            await page.press('Enter');
            await page.settle(2);
            assert.equal((await page.eval('window.__writes')).length, 1, 'Enter does not send a second write');

            await page.evalFn(() => window.__release(true));
            await page.settle(4);
            const saved = await place(page);
            assert.equal(saved.field, null);
            assert.equal(saved.failure, '');
        }));

    test('a save still running when the detail closes holds the reopened detail until it answers',
        () => withStore(async (page) => {
            await openField(page, 'Fitzroy, AU');
            await page.evalFn(() => { window.__answer = 'hold'; });
            await page.click('live-screen >>> weather-modal >>> .place .save');
            await page.settle(4);
            assert.equal((await place(page)).button, 'Saving');

            await page.press('Escape');
            await page.settle(4);
            assert.equal((await place(page)).open, false, 'Escape closes the detail');

            await page.click('live-screen >>> ui-weather-corner >>> .card');
            await page.settle(4);
            const reopened = await place(page);
            assert.equal(reopened.open, true, 'the corner opens the detail again');
            assert.equal(reopened.field, 'Fitzroy, AU', 'the reopened detail shows the location in flight');
            assert.equal(reopened.button, 'Saving');
            assert.equal(reopened.disabled, true);

            await page.evalFn(() => {
                const field = window.__h.q('live-screen').shadowRoot.querySelector('weather-modal')
                    .shadowRoot.querySelector('#place');
                field.value = 'Carlton, AU';
                field.focus();
            });
            await page.press('Enter');
            await page.settle(4);
            await page.evalFn(() => window.__held[0](true));
            await page.settle(4);

            const writes = await page.eval('window.__writes');
            assert.deepEqual(writes, [['weather.reaplugin', { Location: 'Fitzroy, AU' }]],
                'one write at a time: the reopened detail sends no second write while the first runs');
            const saved = await place(page);
            assert.equal(saved.field, null, 'the field closes when the write in flight lands');
            assert.equal(saved.failure, '');

            await page.evalFn((r) => {
                const stored = window.__writes[window.__writes.length - 1][1].Location;
                window.__send({ ...r, place: stored });
            }, FRESH);
            await page.settle(4);
            const shown = await page.evalFn(() => window.__h.q('live-screen').shadowRoot
                .querySelector('weather-modal').shadowRoot.querySelector('.place .current')
                .textContent.trim());
            assert.equal(shown, reopened.field,
                'the stored location is the one the reopened detail showed as saving');
        }));

    test('a held save that fails after the detail reopens says so there, and a retry writes again',
        () => withStore(async (page) => {
            await openField(page, 'Fitzroy, AU');
            await page.evalFn(() => { window.__answer = 'hold'; });
            await page.click('live-screen >>> weather-modal >>> .place .save');
            await page.settle(4);
            await page.press('Escape');
            await page.settle(4);
            await page.click('live-screen >>> ui-weather-corner >>> .card');
            await page.settle(4);
            assert.equal((await place(page)).button, 'Saving');

            await page.evalFn(() => window.__held[0](false));
            await page.settle(4);
            const failed = await place(page);
            assert.equal(failed.field, 'Fitzroy, AU', 'the held location stays in the field');
            assert.equal(failed.button, 'Save');
            assert.equal(failed.disabled, false);
            assert.equal(failed.failure, 'The location was not saved. Try again.');

            await page.evalFn(() => { window.__answer = true; });
            await page.click('live-screen >>> weather-modal >>> .place .save');
            await page.settle(4);
            assert.deepEqual(await page.eval('window.__writes'), [
                ['weather.reaplugin', { Location: 'Fitzroy, AU' }],
                ['weather.reaplugin', { Location: 'Fitzroy, AU' }],
            ]);
            const saved = await place(page);
            assert.equal(saved.field, null, 'the field closes once the retry lands');
            assert.equal(saved.failure, '');
        }));
});

for (const geometry of GATE_A_GEOMETRIES) {
    describe(`weather that arrives while the rating sheet is open @ ${geometry.name}`, () => {
        const SHEET_STATE = () => {
            const root = window.__h.q('live-screen').shadowRoot;
            const controls = root.querySelector('.foot-controls');
            const rate = root.querySelector('ui-rating-control');
            const sheet = rate ? rate.shadowRoot.getElementById('sheet') : null;
            const slider = sheet ? rate.shadowRoot.getElementById('slider') : null;
            const box = slider ? slider.getBoundingClientRect() : null;
            return {
                children: [...controls.children].map((el) => el.tagName.toLowerCase()),
                sheetOpen: Boolean(sheet && sheet.open),
                sliderDrawn: Boolean(box && box.width > 0 && box.height > 0),
            };
        };

        for (const [name, weather] of [
            ['the place prompt', { ok: false, reason: 'no_location' }],
            ['a fresh reading', FRESH],
        ]) {
            test(`${name} leaves the sheet and the shot actions mounted, then takes the corner on close`,
                () => browser.withPage({ geometry }, async (page) => {
                    await page.mount(STAGE, MODULE);
                    await page.settle(6);
                    await configure(page, { weather: null, shotId: 'shot-1', rating: 73 });
                    await page.settle(3);
                    await page.click('live-screen >>> ui-rating-control >>> #rate');
                    await page.settle(3);
                    const before = await page.evalFn(SHEET_STATE);
                    assert.equal(before.sheetOpen, true, 'the rating sheet is open');

                    await configure(page, { weather });
                    await page.settle(4);
                    const during = await page.evalFn(SHEET_STATE);
                    assert.deepEqual(during.children, ['ui-rating-control'],
                        'the shot actions keep the corner while the sheet is in use');
                    assert.equal(during.sheetOpen, true, 'the rating sheet is still open');
                    assert.equal(during.sliderDrawn, true, 'the rating slider can still be dragged');

                    await page.click('live-screen >>> ui-rating-control >>> #sheet-done');
                    await page.settle(4);
                    const after = await page.evalFn(SHEET_STATE);
                    assert.deepEqual(after.children, ['ui-weather-corner'],
                        'the corner goes to the weather once the sheet closes');
                    assert.deepEqual(page.pageErrors, []);
                }));
        }
    });
}

describe('a skin that cannot set the place', () => {
    const geometry = GATE_A_GEOMETRIES[0];
    const FOOT = () => {
        const root = window.__h.q('live-screen').shadowRoot;
        return [...root.querySelector('.foot-controls').children].map((el) => el.tagName.toLowerCase());
    };

    for (const [name, canManage, foot] of [
        ['without permission, the corner does not ask for a place', false, []],
        ['with permission, the corner asks for a place', true, ['ui-weather-corner']],
    ]) {
        test(name, () => browser.withPage({ geometry }, async (page) => {
            await page.mount(STAGE, MODULE);
            await page.settle(6);
            await page.evalFn(async (manage) => {
                const { createWeatherStore } = await import('/src/stores/weather-store.js');
                const { r2MachineLimits } = await import('/src/data/adapters-r.js');
                let listener = null;
                const sockets = {
                    channel: () => ({ subscribe: (f) => { listener = f; return () => { listener = null; }; } }),
                };
                const weather = createWeatherStore({ sockets });
                weather.attach();
                const screen = window.__h.q('live-screen');
                screen.limits = r2MachineLimits(['cupWarmer']).value;
                screen.boot = { weather, plugins: { canManage: manage } };
                await screen.updateComplete;
                window.__send = (frame) => listener && listener(frame);
            }, canManage);
            await page.settle(4);
            await page.evalFn(() => window.__send({ ok: false, reason: 'no_location' }));
            await page.settle(4);
            assert.deepEqual(await page.evalFn(FOOT), foot);
            assert.deepEqual(page.pageErrors, []);
        }));
    }
});
