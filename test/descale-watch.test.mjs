import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createDescaleWatch, RETRY_EVERY_MS } from '../src/stores/descale-watch.js';
import { READ_EVERY_MS } from '../src/stores/descale-store.js';
import { createStore } from '../src/stores/store.js';

const REST = { step: 0, prompt: 0, promptNumber: 0, acidFlag: false };
const TANK = { step: 4, prompt: 8, promptNumber: 3, acidFlag: true };
const turn = () => new Promise((done) => setImmediate(done));

function bench({ status = REST, state = 'idle', substate = 'idle', open = true } = {}) {
    const frame = (value, feed = 'live') => ({ status: feed, value, receivedAt: 1 });
    const machine = createStore(frame({ state, substate }));
    const calls = [];
    const world = { status, fail: false, hold: null };
    let clock = 0;
    let timers = [];
    const watch = createDescaleWatch({
        transport: { request: async () => assert.fail('every request goes through the route call') },
        machine,
        later: (fn, ms) => {
            const timer = { fn, at: clock + ms };
            timers.push(timer);
            return () => { timers = timers.filter((t) => t !== timer); };
        },
        call: async (transport, id) => {
            calls.push(id);
            const body = { ...world.status };
            if (world.hold) await world.hold;
            return world.fail ? { ok: false, status: 503 } : { ok: true, status: 200, data: body };
        },
    });
    if (open) watch.open();
    return {
        watch, calls, world,
        tank: () => watch.get().tankCheck,
        timers: () => timers.length,
        is: (next, sub = 'idle') => machine.set(frame({ state: next, substate: sub })),
        stale: () => machine.set(frame(machine.get().value, 'stale')),
        async pass(ms) {
            const end = clock + ms;
            await turn();
            for (;;) {
                const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!next) break;
                timers = timers.filter((t) => t !== next);
                clock = next.at;
                next.fn();
                await turn();
            }
            clock = end;
        },
    };
}

describe('the watch for the tank check', () => {
    test('nothing is read before it opens or after it closes', async () => {
        const b = bench({ status: TANK, open: false });
        await b.pass(5000);
        assert.deepEqual(b.calls, []);
        b.watch.open();
        await b.pass(0);
        assert.equal(b.tank(), true);
        b.watch.close();
        const { length } = b.calls;
        b.is('descaling');
        await b.pass(5000);
        assert.equal(b.calls.length, length);
        assert.equal(b.timers(), 0);
    });

    test('a machine with no descale is read one time', async () => {
        const b = bench();
        await b.pass(60000);
        b.is('espresso');
        b.is('idle');
        await b.pass(60000);
        assert.deepEqual(b.calls, ['getMachineDescale']);
    });

    for (const state of ['idle', 'needsWater', 'waterPathRinse']) {
        test(`the tank check shows in ${state}, and goes away one second after it ends`, async () => {
            const b = bench({ status: TANK, state });
            await b.pass(0);
            assert.equal(b.tank(), true);
            b.world.status = { ...TANK, prompt: 0, promptNumber: 0 };
            await b.pass(READ_EVERY_MS);
            assert.equal(b.tank(), false);
        });
    }

    test('a descale that starts later is followed until the session ends', async () => {
        const b = bench();
        await b.pass(10000);
        b.world.status = { step: 1, prompt: 1, promptNumber: 1, acidFlag: false };
        b.is('cooldown', 'descalePrecheck');
        await b.pass(READ_EVERY_MS);
        b.is('needsWater');
        b.world.status = { ...TANK, step: 2, acidFlag: false };
        await b.pass(READ_EVERY_MS);
        assert.equal(b.tank(), true);
        b.world.status = REST;
        b.is('idle');
        await b.pass(READ_EVERY_MS);
        assert.equal(b.tank(), false);
        const { length } = b.calls;
        await b.pass(60000);
        assert.equal(b.calls.length, length);
    });

    test('an unfinished descale at rest is read one time for each change', async () => {
        const b = bench({ status: { ...REST, acidFlag: true }, substate: 'descalePending' });
        await b.pass(60000);
        assert.equal(b.calls.length, 1);
    });

    test('a failed read keeps the last answer and is made again', async () => {
        const b = bench({ status: TANK });
        await b.pass(0);
        b.world.fail = true;
        await b.pass(3 * READ_EVERY_MS);
        assert.equal(b.tank(), true);
        assert.equal(b.calls.length, 4);
        const first = bench({ status: TANK, open: false });
        first.world.fail = true;
        first.watch.open();
        await first.pass(RETRY_EVERY_MS - 1);
        assert.equal(first.calls.length, 1);
        first.world.fail = false;
        await first.pass(1);
        assert.equal(first.tank(), true);
    });

    test('a watch that opens again keeps the last answer until the next one', async () => {
        const b = bench({ status: TANK, state: 'needsWater' });
        await b.pass(0);
        b.watch.close();
        b.world.fail = true;
        b.watch.open();
        assert.equal(b.tank(), true);
        await b.pass(READ_EVERY_MS - 1);
        assert.equal(b.calls.length, 2);
        b.world.fail = false;
        b.world.status = REST;
        await b.pass(1);
        assert.equal(b.tank(), false);
    });

    test('another machine does not get the last answer', async () => {
        const b = bench({ status: TANK });
        await b.pass(0);
        b.watch.close();
        b.watch.forget();
        assert.equal(b.tank(), false);
        await b.pass(5000);
        assert.equal(b.calls.length, 1);
    });

    test('an old machine reading stops the reads, and a fresh one starts them', async () => {
        const b = bench({ status: TANK });
        await b.pass(0);
        b.stale();
        await b.pass(10000);
        assert.equal(b.calls.length, 1);
        assert.equal(b.tank(), true);
        b.world.status = REST;
        b.is('idle');
        await b.pass(0);
        assert.equal(b.tank(), false);
    });

    test('an answer from the machine before is dropped', async () => {
        const b = bench({ open: false });
        let release;
        b.world.hold = new Promise((done) => { release = done; });
        b.world.status = TANK;
        b.watch.open();
        await turn();
        b.world.status = REST;
        b.watch.forget();
        release();
        await b.pass(0);
        assert.equal(b.calls.length, 2);
        assert.equal(b.tank(), false);
    });
});
