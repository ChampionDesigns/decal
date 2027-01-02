import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createDescaleStore, READ_EVERY_MS, REFUSED_AFTER_MS } from '../src/stores/descale-store.js';
import { ACTION, CAUSE_WORDS, COMMAND, PHASE, SCREEN, REFUSAL } from '../src/lib/descale.js';
import { createStore } from '../src/stores/store.js';

const IDLE = {
    step: 0, prompt: 0, promptNumber: 0, mode: 0, acidFlag: false, recommendedLevel: 0, cause: 0,
    minutesLeft: null, progress: null,
};
const ok = (data, status = 200) => ({ ok: true, status, data });
const turn = () => new Promise((done) => setImmediate(done));

function bench({ status = IDLE, state = 'idle', idle = true, water = null, unit = null } = {}) {
    const calls = [];
    const machine = createStore({ status: 'live', value: { state, substate: 'idle' }, receivedAt: 1 });
    let clock = 0;
    let timers = [];
    const world = {
        status, record: { result: 0, message: null }, fail: false, startAnswer: ok({}, 202), commandAnswer: ok({}, 202),
        idle, stops: 0,
    };
    const store = createDescaleStore({
        transport: { request: async () => assert.fail('every request goes through the route call') },
        machine,
        water,
        readTankUnit: async () => unit,
        requestIdle: async () => { world.stops += 1; return world.idle; },
        now: () => clock,
        later: (fn, ms) => {
            const timer = { fn, at: clock + ms };
            timers.push(timer);
            return () => { timers = timers.filter((t) => t !== timer); };
        },
        call: async (transport, id, { body } = {}) => {
            calls.push(body === undefined ? id : [id, body]);
            if (id === 'getMachineDescale') {
                const got = world.fail ? { ok: false, status: 503 } : ok(structuredClone(world.status));
                if (world.holdRead) await world.holdRead;
                return got;
            }
            if (id === 'getMachineDescaleRecord') return world.fail ? { ok: false, status: 503 } : ok({ ...world.record });
            if (world.hold) await world.hold;
            if (id === 'postMachineDescaleStart') return world.startAnswer;
            return world.commandAnswer;
        },
    });
    store.attach();
    return {
        store, calls, world, machine,
        reads: () => calls.filter((c) => c === 'getMachineDescale').length,
        records: () => calls.filter((c) => c === 'getMachineDescaleRecord').length,
        writes: () => calls.filter(Array.isArray),
        timers: () => timers.length,
        name: () => store.screen().name,
        says: (key) => {
            const { alerts, cause, before, after } = store.screen();
            return [...alerts, cause, ...before, ...after].some((l) => l?.key === key);
        },
        is(value, substate = 'idle') { machine.set({ status: 'live', value: { state: value, substate }, receivedAt: 1 }); },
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

const START = { kind: COMMAND.START, phase: PHASE.COOLDOWN };
const answer = (action, promptNumber) => ({ kind: COMMAND.CONFIRM, action, promptNumber });

describe('the reads', () => {
    test('one read each second while open and none when closed', async () => {
        const b = bench();
        await b.pass(5000);
        assert.equal(b.reads(), 0);
        const close = b.store.open();
        await b.pass(0);
        assert.equal(b.reads(), 1);
        await b.pass(READ_EVERY_MS * 5);
        assert.equal(b.reads(), 6);
        close();
        close();
        await b.pass(10000);
        assert.equal(b.reads(), 6);
        assert.equal(b.timers(), 0);
        assert.equal(READ_EVERY_MS, 1000);
    });

    test('two open pages share one read', async () => {
        const b = bench();
        const first = b.store.open();
        b.store.open();
        await b.pass(3000);
        assert.equal(b.reads(), 4);
        first();
        await b.pass(1000);
        assert.equal(b.reads(), 5);
    });

    test('a whole session with no press writes nothing', async () => {
        const b = bench();
        b.store.open();
        for (const [step, prompt] of [[1, 1], [2, 0], [3, 2], [4, 0], [5, 3], [6, 4], [10, 6], [10, 7], [7, 8]]) {
            b.world.status = { ...IDLE, step, prompt, promptNumber: step, mode: 1, acidFlag: step > 2 };
            await b.pass(5000);
        }
        b.world.fail = true;
        await b.pass(5000);
        b.world.fail = false;
        b.world.status = IDLE;
        await b.pass(5000);
        assert.deepEqual(b.writes(), []);
        assert.equal(b.world.stops, 0);
    });

    test('a short loss keeps the screen, and the page that ran the session goes on by itself', async () => {
        for (const [step, prompt, name] of [[1, 1, SCREEN.PLAIN_WATER], [6, 4, SCREEN.FRESH_WATER]]) {
            const b = bench();
            b.store.open();
            await b.pass(0);
            await b.store.press(START);
            b.world.status = { ...IDLE, step, prompt, promptNumber: 4, acidFlag: step > 2 };
            await b.pass(1000);
            assert.equal(b.name(), name);
            assert.equal(b.store.screen().lost, false);
            b.world.fail = true;
            await b.pass(20000);
            assert.equal(b.name(), name);
            assert.equal(b.store.screen().lost, true);
            b.world.fail = false;
            await b.pass(1000);
            assert.equal(b.store.screen().lost, false);
            assert.equal(b.name(), name);
            assert.equal(b.writes().length, 1);
        }
    });

    test('a page that did not run the session asks to continue, also after a loss', async () => {
        const b = bench({ status: { ...IDLE, step: 1, prompt: 1, promptNumber: 4 } });
        b.store.open();
        await b.pass(0);
        assert.equal(b.name(), SCREEN.OPEN);
        b.world.fail = true;
        await b.pass(2000);
        b.world.fail = false;
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.OPEN);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        assert.equal(b.name(), SCREEN.PLAIN_WATER);
        assert.deepEqual(b.writes(), [['postMachineDescaleCommand', { action: 8, promptNumber: 0 }]]);
    });
});

describe('the record', () => {
    test('it is read one time at rest, and never while a step is open or acid is in the machine', async () => {
        const b = bench({ status: { ...IDLE, step: 4, acidFlag: true }, state: 'descaling' });
        b.store.open();
        await b.pass(3000);
        b.world.status = { ...IDLE, acidFlag: true };
        await b.pass(3000);
        assert.equal(b.records(), 0);
        b.world.status = IDLE;
        b.world.record = { result: 1, message: 1 };
        await b.pass(3000);
        assert.equal(b.records(), 1);
        assert.equal(b.name(), SCREEN.ENDED);
        assert.equal(b.store.screen().heading.key, 'Descale complete');
        await b.store.press({ kind: COMMAND.DONE });
        assert.equal(b.name(), SCREEN.START);
        assert.equal(b.store.screen().last.text, 'Water flows better now.');
    });

    test('a session that ends before the acid does not show the record of an earlier one', async () => {
        for (const step of [1, 2]) {
            const b = bench();
            b.world.record = { result: 1, message: 1 };
            b.store.open();
            await b.pass(0);
            await b.store.press(START);
            b.world.status = { ...IDLE, step, prompt: 1, promptNumber: 4 };
            await b.pass(2000);
            b.world.status = { ...IDLE, cause: 31 };
            await b.pass(2000);
            assert.equal(b.name(), SCREEN.ENDED);
            assert.equal(b.store.screen().heading.key, 'The descale ended');
            assert.equal(b.says('You stopped the descale.'), true);
            assert.equal(b.says('No acid went into the machine.'), true);
            assert.equal(b.records(), 1);
        }
    });

    test('the acid of one session does not count for the next one', async () => {
        const b = bench();
        b.world.record = { result: 1, message: 1 };
        b.store.open();
        await b.pass(0);
        for (const step of [4, 1]) {
            b.world.status = { ...IDLE, step, acidFlag: step > 2 };
            await b.pass(1000);
            b.world.status = IDLE;
            await b.pass(1000);
            assert.equal(b.store.screen().heading.key, step === 4 ? 'Descale complete' : 'The descale ended');
        }
    });

    test('one lost read does not hide the end that the press asked for', async () => {
        const b = bench();
        b.world.record = { result: 1, message: 1 };
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 2, mode: 1 };
        await b.pass(1000);
        await b.store.press({ kind: COMMAND.STOP });
        b.world.fail = true;
        await b.pass(1000);
        b.world.fail = false;
        b.world.status = { ...IDLE, cause: 31 };
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.ENDED);
        assert.equal(b.says('You stopped the descale.'), true);
        assert.equal(b.says('No acid went into the machine.'), true);
    });

    test('a page that opens again reads the last record again', async () => {
        const b = bench();
        b.world.record = { result: 1, message: 1 };
        const close = b.store.open();
        await b.pass(1000);
        close();
        b.world.record = { result: 3, message: 0 };
        b.store.open();
        await b.pass(1000);
        assert.equal(b.store.screen().last.heading, 'The machine is unlocked');
    });

    test('an end that happened out of sight makes no claim about acid', async () => {
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 2, mode: 1 };
        await b.pass(1000);
        b.world.fail = true;
        await b.pass(20000);
        b.world.fail = false;
        b.world.status = IDLE;
        b.world.record = { result: 3, message: 0 };
        await b.pass(2000);
        assert.equal(b.says('No acid went into the machine.'), false);
        assert.equal(b.name(), SCREEN.START);
        assert.equal(b.store.screen().last.heading, 'The machine is unlocked');
    });

    test('a good end does not read as unfinished while the machine still stores its record', async () => {
        const b = bench({ state: 'waterPathRinse' });
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 9, acidFlag: true };
        await b.pass(4000);
        assert.equal(b.name(), SCREEN.FINISHING);
        b.world.status = { ...IDLE, acidFlag: true };
        b.is('idle');
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.FINISHING);
        assert.equal(b.records(), 1);
        b.world.status = IDLE;
        b.world.record = { result: 1, message: 1 };
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.ENDED);
        assert.equal(b.store.screen().heading.key, 'Descale complete');
    });

    test('the page reads Finishing from the last confirm to the result', async () => {
        const b = bench({ state: 'waterPathRinse' });
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        const shows = async (over, name) => {
            b.world.status = { ...IDLE, acidFlag: true, ...over };
            await b.pass(1000);
            assert.equal(b.name(), name, JSON.stringify(over));
        };
        await shows({ step: 8 }, SCREEN.RINSING);
        await shows({ step: 8, prompt: 5, promptNumber: 9 }, SCREEN.FINAL_WATER);
        await b.store.press(answer(ACTION.CONFIRM, 9));
        await shows({ step: 8 }, SCREEN.FINISHING);
        await b.pass(5000);
        assert.equal(b.name(), SCREEN.FINISHING);
        b.is('idle');
        assert.equal(b.name(), SCREEN.FINISHING);
        await shows({ step: 9 }, SCREEN.FINISHING);
        await shows({}, SCREEN.FINISHING);
        b.world.record = { result: 1, message: 1 };
        await shows({ acidFlag: false }, SCREEN.ENDED);
    });

    test('the page reads Finishing after the last confirm at each step that can follow it', async () => {
        const b = bench({ state: 'waterPathRinse' });
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        for (const [over, name] of [
            [{ step: 10, prompt: 5, promptNumber: 9 }, SCREEN.FINAL_WATER],
            [{ step: 10 }, SCREEN.FINISHING],
            [{ step: 8 }, SCREEN.FINISHING],
            [{ step: 9 }, SCREEN.FINISHING],
        ]) {
            b.world.status = { ...IDLE, acidFlag: true, ...over };
            await b.pass(4000);
            assert.equal(b.name(), name, JSON.stringify(over));
        }
    });

    test('a new descale after a last confirm out of sight does not read as Finishing', async () => {
        for (const [step, state, name] of [
            [1, 'cooldown', SCREEN.COOLING], [4, 'descaling', SCREEN.DESCALING],
            [6, 'waterPathRinse', SCREEN.RINSING], [7, 'waterPathRinse', SCREEN.RINSING],
        ]) {
            const b = bench({ state: 'waterPathRinse' });
            const close = b.store.open();
            await b.pass(0);
            await b.store.press(START);
            b.world.status = { ...IDLE, step: 8, prompt: 5, promptNumber: 9, acidFlag: true };
            await b.pass(1000);
            close();
            b.world.status = { ...IDLE, step, acidFlag: step > 2 };
            b.is(state);
            b.store.open();
            await b.pass(1000);
            assert.equal(b.name(), name);
        }
    });

    test('the acid of a descale that another tablet finished does not count for the next one', async () => {
        for (const rest of [false, true]) {
            const b = bench({ status: { ...IDLE, step: 4, acidFlag: true }, state: 'descaling' });
            const close = b.store.open();
            await b.pass(1000);
            close();
            b.world.record = { result: 1, message: 1 };
            if (rest) {
                b.world.status = IDLE;
                const look = b.store.open();
                await b.pass(1000);
                look();
            }
            b.world.status = { ...IDLE, step: 1 };
            b.is('cooldown');
            b.store.open();
            await b.pass(1000);
            await b.store.press({ kind: COMMAND.STOP });
            b.world.status = { ...IDLE, cause: 31 };
            b.is('idle');
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.ENDED);
            assert.equal(b.store.screen().heading.key, 'The descale ended', `a read at rest: ${rest}`);
            assert.equal(b.says('No acid went into the machine.'), true);
        }
    });

    test('a rinse that runs again after the last confirm reads as the rinse', async () => {
        const b = bench({ state: 'waterPathRinse' });
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        for (const [over, name] of [
            [{ step: 8, prompt: 5, promptNumber: 9 }, SCREEN.FINAL_WATER],
            [{ step: 10, prompt: 6, promptNumber: 10 }, SCREEN.RINSE_FAILED],
            [{ step: 7 }, SCREEN.RINSING],
            [{ step: 8 }, SCREEN.RINSING],
        ]) {
            b.world.status = { ...IDLE, acidFlag: true, ...over };
            await b.pass(4000);
            assert.equal(b.name(), name, JSON.stringify(over));
        }
    });

    test('acid that stays after the last step reads as unfinished', async () => {
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 9, acidFlag: true };
        await b.pass(1000);
        b.world.status = { ...IDLE, acidFlag: true };
        await b.pass(1000 + REFUSED_AFTER_MS);
        assert.equal(b.name(), SCREEN.UNFINISHED);
    });

    test('a page that saw no step shows the start screen with the last record', async () => {
        const b = bench();
        b.world.record = { result: 3, message: 0 };
        b.store.open();
        await b.pass(3000);
        assert.equal(b.name(), SCREEN.START);
        assert.equal(b.store.screen().last.heading, 'The machine is unlocked');
        assert.equal(b.records(), 1);
    });
});

describe('the presses', () => {
    test('each press sends its own request one time', async () => {
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        await b.pass(1000);
        await b.store.press({ kind: COMMAND.START, phase: PHASE.RINSE });
        await b.pass(1000);
        await b.store.press(answer(3, 9));
        await b.store.press({ kind: COMMAND.STOP });
        assert.deepEqual(b.writes(), [
            ['postMachineDescaleStart', { phase: 'cooldown' }],
            ['postMachineDescaleStart', { phase: 'rinse' }],
            ['postMachineDescaleCommand', { action: 3, promptNumber: 9 }],
        ]);
        assert.equal(b.world.stops, 1);
    });

    test('the same prompt number after 3 s is a refusal, and a new press or number clears it', async () => {
        const TANK = 'Take the water tank out, put it back and push it in all the way. Then press again.';
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 6, prompt: 4, promptNumber: 7, acidFlag: true };
        await b.pass(1000);
        await b.store.press(answer(1, 7));
        await b.pass(REFUSED_AFTER_MS - 1000);
        assert.equal(b.says(TANK), false);
        await b.pass(2000);
        assert.equal(b.says(TANK), true);
        await b.store.press(answer(1, 7));
        assert.equal(b.says(TANK), false);
        await b.pass(5000);
        assert.equal(b.says(TANK), true);
        b.world.status = { ...b.world.status, promptNumber: 8 };
        await b.pass(1000);
        assert.equal(b.says(TANK), false);
        assert.equal(REFUSED_AFTER_MS, 3000);
    });

    const ALLOWED = 'One more rinse is allowed. Press Try again.';
    const NO_MORE = 'No more tries now. Turn the machine off at the back. Wait 10 seconds. Turn it on again, then press the front switch. The rinse goes on after the start.';
    const HELD_RINSE = { ...IDLE, step: 10, prompt: 6, promptNumber: 7, acidFlag: true, cause: 12, recommendedLevel: 2 };
    const ownedAt = async (status, options = {}) => {
        const b = bench({ status, ...options });
        b.store.open();
        await b.pass(0);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        await b.pass(1000);
        b.calls.length = 0;
        return b;
    };

    test('an extra rinse keeps its prompt, is no refusal, and the next try opens the fresh water', async () => {
        const b = await ownedAt(HELD_RINSE);
        await b.store.press(answer(ACTION.EXTRA_RINSE, 0));
        assert.equal(b.says(ALLOWED), true);
        for (let second = 0; second < 8; second += 1) {
            await b.pass(1000);
            assert.equal(b.store.get().refused, null);
            assert.equal(b.says(ALLOWED), true);
        }
        await b.store.press(answer(ACTION.CONFIRM, 7));
        assert.equal(b.says(ALLOWED), false);
        b.world.status = { ...HELD_RINSE, prompt: 4, promptNumber: 8 };
        await b.pass(5000);
        assert.equal(b.name(), SCREEN.FRESH_WATER);
        assert.equal(b.store.get().refused, null);
        assert.deepEqual(b.writes(), [
            ['postMachineDescaleCommand', { action: 7, promptNumber: 0 }],
            ['postMachineDescaleCommand', { action: 1, promptNumber: 7 }],
        ]);
    });

    test('the allowed rinse is not said after a refused request or on a later prompt', async () => {
        const refused = await ownedAt(HELD_RINSE);
        refused.world.commandAnswer = { ok: false, status: 409 };
        await refused.store.press(answer(ACTION.EXTRA_RINSE, 0));
        assert.equal(refused.says(ALLOWED), false);
        assert.equal(refused.says('The machine did not accept this.'), true);
        const later = await ownedAt(HELD_RINSE);
        await later.store.press(answer(ACTION.EXTRA_RINSE, 0));
        later.world.status = { ...HELD_RINSE, promptNumber: 8 };
        await later.pass(1000);
        assert.equal(later.says(ALLOWED), false);
        await later.store.press(answer(ACTION.CONFIRM, 8));
        await later.pass(5000);
        assert.equal(later.says(NO_MORE), true);
    });

    test('a second tap after the answer sends nothing until the next status', async () => {
        const fresh = { ...IDLE, step: 3, prompt: 2, promptNumber: 7, acidFlag: true };
        for (const [status, first, second] of [
            [fresh, answer(ACTION.CONFIRM, 7), answer(ACTION.CONFIRM, 7)],
            [IDLE, START, START],
            [fresh, answer(ACTION.CONTINUE, 0), answer(ACTION.CONTINUE, 0)],
            [fresh, answer(ACTION.CONTINUE, 0), answer(ACTION.CONFIRM, 7)],
        ]) {
            const b = await ownedAt(status);
            await b.store.press(first);
            await b.pass(200);
            await b.store.press(second);
            assert.equal(b.writes().length, 1, JSON.stringify([first, second]));
            await b.pass(1000);
            await b.store.press(second);
            assert.equal(b.writes().length, 2, 'the next status opens the button again');
        }
    });

    test('a status read that began before the answer does not open the button', async () => {
        const b = await ownedAt({ ...IDLE, step: 3, prompt: 2, promptNumber: 7, acidFlag: true });
        let release;
        b.world.holdRead = new Promise((done) => { release = done; });
        await b.pass(1000);
        await b.store.press(answer(ACTION.CONFIRM, 7));
        b.world.holdRead = null;
        release();
        await b.pass(0);
        await b.store.press(answer(ACTION.CONFIRM, 7));
        assert.equal(b.writes().length, 1);
        await b.pass(1000);
        await b.store.press(answer(ACTION.CONFIRM, 7));
        assert.equal(b.writes().length, 2);
    });

    test('a failed read does not open the button', async () => {
        const b = await ownedAt({ ...IDLE, step: 6, prompt: 4, promptNumber: 7, acidFlag: true });
        await b.store.press(answer(ACTION.CONFIRM, 7));
        b.world.fail = true;
        await b.pass(3000);
        await b.store.press(answer(ACTION.CONFIRM, 7));
        assert.equal(b.writes().length, 1);
        b.world.fail = false;
        await b.pass(1000);
        await b.store.press(answer(ACTION.CONFIRM, 7));
        assert.equal(b.writes().length, 2);
    });

    test('Stop goes out between an answer and the next status', async () => {
        const b = await ownedAt({ ...IDLE, step: 3, prompt: 2, promptNumber: 5, acidFlag: true });
        await b.store.press(answer(ACTION.ACID_IN, 5));
        await b.store.press({ kind: COMMAND.STOP });
        assert.equal(b.world.stops, 1);
        await b.store.press(answer(ACTION.ACID_IN, 5));
        assert.equal(b.writes().length, 1);
        await b.store.press({ kind: COMMAND.STOP });
        assert.equal(b.world.stops, 2);
    });

    test('a prompt that closed is no refusal', async () => {
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 1, prompt: 1, promptNumber: 7 };
        await b.pass(1000);
        await b.store.press(answer(1, 7));
        b.world.status = { ...IDLE, step: 1, prompt: 0, promptNumber: 7 };
        b.is('cooldown');
        await b.pass(6000);
        assert.equal(b.store.get().refused, null);
        assert.equal(b.name(), SCREEN.COOLING);
    });

    test('a request that the app refuses says so at once', async () => {
        const b = bench();
        b.world.startAnswer = { ok: false, status: 409 };
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        assert.equal(b.store.get().refused, REFUSAL.COMMAND);
        assert.equal(b.says('The machine did not accept this.'), true);
        b.world.status = { ...IDLE, step: 1 };
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.OPEN);
    });

    test('a stop that fails says so and stays on the screen', async () => {
        const b = bench({ idle: false });
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 4, acidFlag: true };
        b.is('descaling');
        await b.pass(1000);
        await b.store.press({ kind: COMMAND.STOP });
        assert.equal(b.name(), SCREEN.DESCALING);
        assert.equal(b.says('The machine did not accept this.'), true);
    });

    const held = async (over) => {
        const b = bench({ status: { ...IDLE, ...over } });
        b.store.open();
        await b.pass(0);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        await b.pass(1000);
        let release;
        b.world.hold = new Promise((done) => { release = done; });
        return { b, release: () => { b.world.hold = null; release(); } };
    };

    test('a slow answer to an accepted confirm is no refusal, and the screen moves on in the meantime', async () => {
        const { b, release } = await held({ step: 6, prompt: 4, promptNumber: 7, acidFlag: true });
        const pressed = b.store.press(answer(ACTION.CONFIRM, 7));
        b.world.status = { ...IDLE, step: 7, promptNumber: 7, acidFlag: true };
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.RINSING);
        release();
        await pressed;
        b.is('waterPathRinse');
        for (let second = 0; second < 6; second += 1) {
            await b.pass(1000);
            assert.equal(b.store.get().refused, null);
        }
    });

    test('Stop goes out while another answer is late, and that answer changes nothing', async () => {
        const { b, release } = await held({ step: 3, prompt: 2, promptNumber: 5 });
        b.world.commandAnswer = { ok: false, status: 409 };
        const pressed = b.store.press(answer(ACTION.ACID_IN, 5));
        await b.store.press({ kind: COMMAND.STOP });
        assert.equal(b.world.stops, 1);
        release();
        await pressed;
        assert.equal(b.store.get().refused, null);
        assert.equal(b.store.get().sending, false);
    });

    test('an end that was on screen is gone after the page closes, and one that was not still shows', async () => {
        const b = bench({ status: { ...IDLE, step: 8 } });
        const first = b.store.open();
        await b.pass(1000);
        first();
        b.world.status = IDLE;
        b.world.record = { result: 1, message: 1 };
        const second = b.store.open();
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.ENDED);
        second();
        b.store.open();
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.START);
        assert.equal(b.store.screen().last.heading, 'Descale complete');
    });

    test('a start that no step follows gives the session up', async () => {
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        await b.pass(12000);
        b.world.status = { ...IDLE, step: 1 };
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.OPEN);
    });

    test('another machine starts with nothing', async () => {
        const b = bench();
        b.store.open();
        await b.pass(0);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 1, prompt: 1, promptNumber: 2 };
        await b.pass(1000);
        b.store.forget();
        assert.equal(b.name(), SCREEN.WAITING);
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.OPEN);
    });
});

describe('a start that the machine refused', () => {
    const HEATS_UP = 'The machine heats up. Wait until it is ready. Then press Start again.';
    const SWITCH_OFF = 'Press the switch on the front of the machine. The machine cannot heat or pour until it is on.';
    const startWaits = (b) => b.store.screen().buttons.find(({ id }) => id === 'start').waits;

    for (const [name, substate, words, cause] of [
        ['in the heat-up', 'preparingForShot', HEATS_UP, 7],
        ['with the front switch off', 'errorFrontSwitchOff', SWITCH_OFF, 7],
        ['with the front switch off and the cause for no power', 'errorFrontSwitchOff', SWITCH_OFF, 6],
        ['with the front switch off and no cause', 'errorFrontSwitchOff', SWITCH_OFF, 0],
        ['with the front switch off after a descale that the user stopped', 'errorFrontSwitchOff', SWITCH_OFF, 31],
    ]) {
        test(`${name}: the page gives the reason until the machine is ready, and Start stays on`, async () => {
            const b = bench();
            b.is('idle', substate);
            b.store.open();
            await b.pass(1000);
            assert.equal(b.store.screen().cause, null);
            assert.equal(startWaits(b), false);
            await b.store.press(START);
            assert.equal(b.writes().length, 1);
            b.world.status = { ...IDLE, cause };
            await b.pass(5000);
            assert.equal(b.name(), SCREEN.START);
            assert.equal(b.store.screen().cause?.key, words);
            assert.equal(startWaits(b), false);
            b.is('idle');
            await b.pass(1000);
            assert.equal(b.store.screen().cause, null);
            assert.equal(startWaits(b), false);
            assert.equal(b.writes().length, 1);
        });
    }

    test('a request that fails with the front switch off names the switch, not the machine', async () => {
        const b = bench();
        b.is('idle', 'errorFrontSwitchOff');
        b.store.open();
        await b.pass(1000);
        b.world.startAnswer = { ok: false, status: 409 };
        await b.store.press(START);
        assert.equal(b.store.screen().cause?.key, SWITCH_OFF);
        assert.equal(b.says('The machine did not accept this.'), false);
        b.is('idle');
        assert.equal(b.store.screen().cause, null);
    });
});

describe('the start of the acid step after the cool-down', () => {
    const COOL = { ...IDLE, step: 2 };
    const ACID_START = ['postMachineDescaleStart', { phase: 'acid' }];
    const ACID = { kind: COMMAND.START, phase: PHASE.ACID };
    const NOT_ACCEPTED = 'The machine did not accept this.';
    const acidStarts = (b) => b.writes().filter(([, body]) => body.phase === 'acid').length;
    const buttonIds = (b) => b.store.screen().buttons.map(({ id }) => id);
    const cooling = async () => {
        const b = bench();
        b.close = b.store.open();
        await b.pass(100);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 1, prompt: 1, promptNumber: 1 };
        b.is('cooldown');
        await b.pass(1000);
        await b.store.press(answer(ACTION.CONFIRM, 1));
        b.world.status = COOL;
        await b.pass(5000);
        assert.equal(b.name(), SCREEN.COOLING);
        assert.equal(acidStarts(b), 0);
        b.names = [];
        b.store.subscribe(() => b.names.push(b.name()));
        return b;
    };
    const holdReads = (b) => {
        let release;
        b.world.holdRead = new Promise((done) => { release = done; });
        return () => { b.world.holdRead = null; release(); };
    };
    const holdAnswers = (b) => {
        let release;
        b.world.hold = new Promise((done) => { release = done; });
        return () => { b.world.hold = null; release(); };
    };

    test('a good cool-down starts the acid one time, and Cooling down stays until its prompt', async () => {
        for (const rest of ['idle', 'needsWater']) {
            const b = await cooling();
            b.is(rest);
            assert.equal(acidStarts(b), 0, 'the status is older than the end of the cool-down');
            await b.pass(1000);
            assert.deepEqual(b.writes().at(-1), ACID_START);
            b.world.status = { ...IDLE, step: 3, passes: 0, acidFlag: true };
            await b.pass(1000);
            b.is('descaling');
            await b.pass(1000);
            assert.equal(b.store.get().status.step, 3);
            b.world.status = { ...IDLE, step: 3, prompt: 2, promptNumber: 2, acidFlag: true };
            await b.pass(10000);
            assert.equal(b.name(), SCREEN.ACID_IN);
            assert.equal(acidStarts(b), 1);
            assert.deepEqual([...new Set(b.names)], [SCREEN.COOLING, SCREEN.ACID_IN]);
        }
    });

    test('the next cool-down has its own start', async () => {
        const b = await cooling();
        for (let count = 1; count <= 2; count += 1) {
            b.is('idle');
            await b.pass(1000);
            assert.equal(acidStarts(b), count);
            b.world.status = { ...IDLE, cause: 31 };
            await b.pass(4000);
            await b.store.press({ kind: COMMAND.DONE });
            await b.store.press(START);
            b.world.status = { ...IDLE, step: 1, prompt: 1, promptNumber: 5 };
            b.is('cooldown');
            await b.pass(1000);
            b.world.status = COOL;
            await b.pass(4000);
        }
    });

    test('a cool-down that another tablet began later has its own start after Continue on this tablet', async () => {
        const b = await cooling();
        b.is('idle');
        await b.pass(1000);
        await b.store.press({ kind: COMMAND.STOP });
        b.world.status = { ...IDLE, cause: 31 };
        await b.pass(1000);
        b.world.status = { ...IDLE, step: 1 };
        b.is('cooldown');
        await b.pass(1000);
        b.world.status = COOL;
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.OPEN);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        b.is('idle');
        await b.pass(2000);
        assert.equal(acidStarts(b), 2);
    });

    test('a cool-down that fails starts nothing and shows its own cause', async () => {
        const b = await cooling();
        b.world.status = { ...IDLE, cause: 13 };
        b.is('idle');
        assert.equal(b.name(), SCREEN.COOLING);
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.ENDED);
        assert.equal(b.says(CAUSE_WORDS[13]), true);
        assert.deepEqual([...new Set(b.names)], [SCREEN.COOLING, SCREEN.ENDED]);
    });

    test('a stop in the cool-down starts nothing and goes to the result', async () => {
        const b = await cooling();
        await b.store.press({ kind: COMMAND.STOP });
        b.is('idle');
        assert.equal(b.name(), SCREEN.COOLING);
        b.world.status = { ...IDLE, cause: 31 };
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.ENDED);
        assert.equal(b.says('You stopped the descale.'), true);
        assert.deepEqual([...new Set(b.names)], [SCREEN.COOLING, SCREEN.ENDED]);
    });

    test('a stop in the second that the cool-down ends starts nothing, also while the stop is on its way', async () => {
        for (const late of [false, true]) {
            const b = await cooling();
            let release;
            if (late) b.world.idle = new Promise((done) => { release = done; });
            b.is('idle');
            const pressed = b.store.press({ kind: COMMAND.STOP });
            await b.pass(2000);
            if (late) release(true);
            await pressed;
            await b.pass(1000);
            assert.equal(acidStarts(b), 0);
            b.world.status = { ...IDLE, cause: 31 };
            await b.pass(1000);
            assert.equal(acidStarts(b), 0);
            assert.equal(b.name(), SCREEN.ENDED);
            assert.deepEqual([...new Set(b.names)], [SCREEN.COOLING, SCREEN.ENDED], `a late answer: ${late}`);
        }
    });

    test('a stop that the app refuses leaves the choice to the user', async () => {
        const b = await cooling();
        b.world.idle = false;
        await b.store.press({ kind: COMMAND.STOP });
        b.is('idle');
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.equal(b.says(NOT_ACCEPTED), true);
        b.names.length = 0;
        await b.store.press({ kind: COMMAND.STOP });
        assert.deepEqual([...new Set(b.names)], [SCREEN.COOLED]);
        await b.store.press(ACID);
        assert.equal(acidStarts(b), 1);
    });

    test('a stop goes out while the start is on its way, and nothing starts after it', async () => {
        const b = await cooling();
        const release = holdAnswers(b);
        b.is('idle');
        await b.pass(1000);
        assert.equal(acidStarts(b), 1);
        await b.store.press({ kind: COMMAND.STOP });
        assert.equal(b.world.stops, 1);
        b.world.status = { ...IDLE, cause: 31 };
        release();
        await b.pass(5000);
        assert.equal(acidStarts(b), 1);
        assert.equal(b.name(), SCREEN.ENDED);
    });

    test('a status from before the end of the cool-down starts nothing', async () => {
        const b = await cooling();
        const release = holdReads(b);
        await b.pass(1000);
        b.is('idle');
        b.world.status = { ...IDLE, cause: 13 };
        release();
        await b.pass(0);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.COOLING);
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.says(CAUSE_WORDS[13]), true);
    });

    test('a tank check in the cool-down starts nothing until the cool-down really ends', async () => {
        const b = await cooling();
        b.is('needsWater');
        b.world.status = { ...COOL, prompt: 8, promptNumber: 2 };
        await b.pass(2000);
        assert.equal(b.name(), SCREEN.CHECK_TANK);
        b.world.status = COOL;
        await b.pass(2000);
        assert.equal(b.name(), SCREEN.COOLING);
        assert.equal(acidStarts(b), 0);
        b.is('cooldown');
        await b.pass(2000);
        assert.equal(acidStarts(b), 0);
        b.is('needsWater');
        await b.pass(1000);
        assert.equal(acidStarts(b), 1);
    });

    test('a tank check that ends with the machine still at rest gives Continue and starts nothing by itself', async () => {
        for (const refused of [false, true]) {
            const b = await cooling();
            if (refused) {
                b.world.startAnswer = { ok: false, status: 409 };
                b.is('needsWater');
                await b.pass(2000);
            }
            b.world.status = { ...COOL, prompt: 8, promptNumber: 2 };
            b.is('needsWater');
            await b.pass(5000);
            const before = acidStarts(b);
            b.world.status = COOL;
            await b.pass(REFUSED_AFTER_MS - 1000);
            assert.equal(b.name(), SCREEN.COOLING);
            await b.pass(3000);
            assert.equal(b.name(), SCREEN.COOLED);
            assert.deepEqual(buttonIds(b), ['continue', 'end']);
            assert.equal(acidStarts(b), before);
            b.world.startAnswer = ok({}, 202);
            await b.store.press(ACID);
            assert.equal(acidStarts(b), before + 1);
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.COOLED);
        }
    });

    test('a tank check that goes back to the cool-down takes Continue away', async () => {
        const b = await cooling();
        b.world.status = { ...COOL, prompt: 8, promptNumber: 2 };
        b.is('needsWater');
        await b.pass(2000);
        b.world.status = COOL;
        await b.pass(6000);
        assert.equal(b.name(), SCREEN.COOLED);
        b.is('cooldown');
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.COOLING);
        b.world.status = { ...COOL, prompt: 8, promptNumber: 3 };
        b.is('needsWater');
        await b.pass(2000);
        b.world.status = COOL;
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.COOLING);
        assert.equal(acidStarts(b), 0);
    });

    test('a cool-down whose state was never seen gives Continue and starts nothing by itself', async () => {
        const b = bench();
        b.store.open();
        await b.pass(100);
        await b.store.press(START);
        b.world.status = { ...IDLE, step: 1, prompt: 1, promptNumber: 1 };
        await b.pass(1000);
        await b.store.press(answer(ACTION.CONFIRM, 1));
        b.world.status = COOL;
        await b.pass(10000);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.equal(acidStarts(b), 0);
    });

    test('nothing starts while the page asks to end the descale', async () => {
        const b = await cooling();
        b.store.asks(true);
        b.is('idle');
        await b.pass(10000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.COOLING);
        b.store.asks(false);
        await b.pass(1000);
        assert.equal(acidStarts(b), 1);
    });

    test('a start with no reply shows Continue at once, also when the connection stays lost', async () => {
        const b = await cooling();
        const release = holdAnswers(b);
        b.world.startAnswer = { ok: false, status: 504 };
        b.is('idle');
        await b.pass(1000);
        b.world.fail = true;
        b.names.length = 0;
        release();
        await b.pass(0);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.equal(b.says(NOT_ACCEPTED), true);
        await b.pass(20000);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.deepEqual([...new Set(b.names)], [SCREEN.COOLED]);
        assert.equal(acidStarts(b), 1);
    });

    test('a connection lost at the end of the cool-down starts the acid when it is back', async () => {
        const b = await cooling();
        b.world.fail = true;
        b.machine.set({ status: 'stale', value: { state: 'cooldown', substate: 'idle' }, receivedAt: 1 });
        await b.pass(5000);
        b.is('idle');
        await b.pass(20000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.COOLING);
        assert.equal(b.store.screen().lost, true);
        b.world.fail = false;
        await b.pass(1000);
        assert.equal(acidStarts(b), 1);
    });

    test('a machine state that is not known starts nothing', async () => {
        const b = await cooling();
        b.machine.set({ status: 'stale', value: { state: 'idle', substate: 'idle' }, receivedAt: 1 });
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.COOLING);
        b.is('idle');
        await b.pass(1000);
        assert.equal(acidStarts(b), 1);
    });

    test('a closed page starts nothing, and starts the acid when it opens again', async () => {
        const b = await cooling();
        const release = holdReads(b);
        b.is('idle');
        await b.pass(1000);
        b.close();
        release();
        await b.pass(60000);
        assert.equal(acidStarts(b), 0);
        b.names.length = 0;
        b.store.open();
        await b.pass(0);
        assert.equal(acidStarts(b), 1);
        assert.deepEqual([...new Set(b.names)], [SCREEN.COOLING]);
    });

    test('a page that opens after the time ran out shows the start screen and starts nothing', async () => {
        const b = await cooling();
        b.is('idle');
        b.close();
        b.world.status = IDLE;
        b.store.open();
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.START);
    });

    test('another tablet starts the acid only after Continue on this tablet', async () => {
        const b = bench({ status: COOL, state: 'cooldown' });
        b.store.open();
        await b.pass(1000);
        b.is('idle');
        await b.pass(5000);
        assert.equal(b.name(), SCREEN.OPEN);
        assert.deepEqual(b.writes(), []);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        assert.equal(b.name(), SCREEN.COOLING);
        await b.pass(1000);
        assert.deepEqual(b.writes(), [['postMachineDescaleCommand', { action: 8, promptNumber: 0 }], ACID_START]);
        assert.equal(b.name(), SCREEN.COOLING);
    });

    test('a start of another tablet is not sent again', async () => {
        const b = await cooling();
        const release = holdReads(b);
        b.is('idle');
        await b.pass(1000);
        b.is('descaling');
        release();
        await b.pass(0);
        assert.equal(acidStarts(b), 0);
        b.world.status = { ...IDLE, step: 3, prompt: 2, promptNumber: 2, acidFlag: true };
        await b.pass(1000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.ACID_IN);
    });

    test('a start that the app refuses or does not answer waits for Continue', async () => {
        for (const status of [409, null]) {
            const b = await cooling();
            b.world.startAnswer = { ok: false, status };
            b.is('idle');
            await b.pass(2000);
            assert.equal(b.name(), SCREEN.COOLED);
            assert.equal(b.says(NOT_ACCEPTED), true);
            assert.deepEqual(buttonIds(b), ['continue', 'end']);
            await b.pass(20000);
            assert.equal(acidStarts(b), 1);
            b.world.startAnswer = ok({}, 202);
            await b.store.press(ACID);
            assert.equal(acidStarts(b), 2);
            assert.equal(b.name(), SCREEN.COOLED);
            assert.equal(b.says(NOT_ACCEPTED), false);
            b.world.status = { ...IDLE, step: 3, prompt: 2, promptNumber: 2, acidFlag: true };
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.ACID_IN);
            assert.equal(acidStarts(b), 2);
        }
    });

    test('a start that the machine refuses shows the cause, and Continue starts again', async () => {
        const b = await cooling();
        b.is('idle');
        await b.pass(1000);
        b.world.status = { ...COOL, cause: 7 };
        await b.pass(5000);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.equal(b.says('The pump is not ready.'), true);
        assert.equal(b.says(NOT_ACCEPTED), false);
        assert.equal(acidStarts(b), 1);
        await b.store.press(ACID);
        assert.equal(acidStarts(b), 2);
    });

    test('a start that changes nothing says that the machine did not accept it', async () => {
        const b = await cooling();
        b.is('idle');
        await b.pass(1000 + REFUSED_AFTER_MS - 1000);
        assert.equal(b.name(), SCREEN.COOLING);
        await b.pass(2000);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.equal(b.says(NOT_ACCEPTED), true);
        assert.equal(acidStarts(b), 1);
    });

    test('a cause at the end of the cool-down waits for Continue', async () => {
        const b = await cooling();
        b.world.status = { ...COOL, cause: 5 };
        b.is('idle');
        await b.pass(5000);
        assert.equal(acidStarts(b), 0);
        assert.equal(b.name(), SCREEN.COOLED);
        assert.equal(b.says('The water tank is low.'), true);
    });

    test('a lost answer of a start that worked is no refusal', async () => {
        const b = await cooling();
        const release = holdAnswers(b);
        b.world.startAnswer = { ok: false, status: null };
        b.is('idle');
        await b.pass(1000);
        b.world.status = { ...IDLE, step: 3, prompt: 2, promptNumber: 2, acidFlag: true };
        await b.pass(1000);
        release();
        await b.pass(100);
        assert.equal(b.name(), SCREEN.ACID_IN);
        assert.equal(b.says(NOT_ACCEPTED), false);
    });
});

describe('a press at a prompt whose refusals count', () => {
    const WAITING = [
        [{ step: 6, prompt: 4, acidFlag: true }, 'waterPathRinse'],
        [{ step: 8, prompt: 5, acidFlag: true }, 'waterPathRinse'],
        ...[2, 4, 7].map((step) => [{ step, prompt: 8, acidFlag: step > 2 }, 'needsWater']),
    ];
    const at = async ([over, state], more = {}) => {
        const b = bench({ status: { ...IDLE, promptNumber: 7, ...over, ...more }, state });
        b.store.open();
        await b.pass(0);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        await b.pass(1000);
        b.calls.length = 0;
        return b;
    };
    const press = (b) => b.store.press(answer(ACTION.CONFIRM, b.store.get().status.promptNumber));
    const main = (b) => b.store.screen().buttons[0];

    for (const place of WAITING) {
        const name = `prompt ${place[0].prompt} at step ${place[0].step}`;

        test(`${name} takes one press for each answer that shows`, async () => {
            for (const offset of [0, 300, 900]) {
                const b = await at(place, { cause: 5 });
                await b.pass(offset);
                let shown = 0;
                for (let count = 1; count <= 6; count += 1) {
                    const { refused } = b.store.get();
                    const before = b.writes().length;
                    await press(b);
                    const went = b.writes().length - before;
                    if (went) assert.equal(refused === REFUSAL.CONFIRM, before > 0, `offset ${offset}, press ${count}`);
                    shown += went;
                    await b.pass(1500);
                }
                assert.equal(shown, 3, `offset ${offset}`);
            }
        });

        test(`${name} opens its button 3 s after the press, with the answer`, async () => {
            const b = await at(place, { cause: 5 });
            await b.pass(300);
            assert.equal(main(b).waits, false);
            await press(b);
            assert.equal(main(b).waits, true);
            await b.pass(REFUSED_AFTER_MS - 1);
            assert.equal(main(b).waits, true);
            assert.equal(b.store.get().refused, null);
            await b.pass(1);
            assert.equal(main(b).waits, false);
            assert.equal(b.store.get().refused, REFUSAL.CONFIRM);
        });

        test(`${name} waits for the time and never for the water tank`, async () => {
            for (const cause of [0, 4, 5, 29]) {
                const b = await at(place, { cause });
                for (let count = 1; count <= 3; count += 1) {
                    assert.equal(main(b).waits, false, `cause ${cause}`);
                    await press(b);
                    assert.equal(b.writes().length, count, `cause ${cause}`);
                    await b.pass(REFUSED_AFTER_MS);
                }
            }
        });

        test(`${name} never holds its stop`, async () => {
            const b = await at(place);
            await press(b);
            for (const button of b.store.screen().buttons.slice(1)) assert.equal(button.waits, false);
            await b.pass(1500);
            await b.store.press({ kind: COMMAND.STOP });
            assert.equal(b.world.stops, 1);
        });
    }

    test('the next prompt takes a press at once', async () => {
        const b = await at(WAITING[0]);
        await press(b);
        b.world.status = { ...IDLE, step: 7, prompt: 8, promptNumber: 8, acidFlag: true };
        await b.pass(1000);
        assert.equal(main(b).waits, false);
        await press(b);
        assert.equal(b.writes().length, 2);
        await b.pass(REFUSED_AFTER_MS - 1000);
        assert.equal(main(b).waits, true, 'the time of the first press does not open the second one');
        assert.equal(b.store.get().refused, null);
    });

    test('a request that the app refuses opens the button at once', async () => {
        const b = await at(WAITING[0]);
        b.world.commandAnswer = { ok: false, status: 409 };
        await press(b);
        assert.equal(main(b).waits, false);
        assert.equal(b.store.get().refused, REFUSAL.COMMAND);
        await press(b);
        assert.equal(b.writes().length, 2);
    });

    test('a loss of the connection claims no refusal, and the next read gives the answer', async () => {
        const b = await at(WAITING[0], { cause: 5 });
        await press(b);
        await b.pass(1000);
        b.world.fail = true;
        await b.pass(3000);
        assert.equal(b.store.get().refused, null);
        assert.equal(main(b).waits, false);
        b.world.fail = false;
        await b.pass(1000);
        assert.equal(b.store.get().refused, REFUSAL.CONFIRM);
    });

    test('another machine does not wait for the press of the first one', async () => {
        const b = await at(WAITING[0]);
        await press(b);
        b.store.forget();
        await b.pass(1000);
        assert.equal(b.store.get().waits, false);
        await b.pass(REFUSED_AFTER_MS);
        assert.equal(b.store.get().refused, null);
    });
});

describe('the time left of a planned pause', () => {
    const PUMPS = {
        ...IDLE, step: 7, acidFlag: true, passes: 1, exposure: 1, plannedPause: false, plannedPauseSeconds: null,
    };
    const rounded = (ms) => Math.ceil(ms / 5000) * 5;
    const soaking = async (status = PUMPS, state = 'waterPathRinse') => {
        const b = bench({ status, state });
        const close = b.store.open();
        await b.pass(0);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        await b.pass(1000);
        return { b, close };
    };
    const time = (b) => b.store.screen().flow?.text.params?.time ?? null;
    const word = (b) => b.store.screen().flow?.text.key ?? null;
    const toSeconds = (text) => Number(text.split(':')[0]) * 60 + Number(text.split(':')[1]);

    test('it counts each second down, and the reads never move it up or skip', async () => {
        for (const late of [0, 1, 1700, 3400, 4999]) {
            const { b } = await soaking();
            let left = 120000 - late;
            const pause = () => {
                b.world.status = left > 0
                    ? { ...PUMPS, plannedPause: true, plannedPauseSeconds: rounded(left) } : PUMPS;
            };
            pause();
            await b.pass(1000);
            left -= 1000;
            let last = toSeconds(time(b));
            while (left > 1000) {
                pause();
                await b.pass(1000);
                left -= 1000;
                const now = toSeconds(time(b));
                assert.equal(last - now, 1, `late ${late}, ${left} ms left`);
                assert.ok(now * 1000 >= left - 1000 && now * 1000 <= left + 6000, `late ${late}: ${now} s for ${left} ms`);
                last = now;
            }
        }
    });

    test('it counts between two reads, stays at 0:00, and a read corrects it', async () => {
        const { b } = await soaking();
        b.world.status = { ...PUMPS, plannedPause: true, plannedPauseSeconds: 5 };
        await b.pass(1000);
        let release;
        b.world.holdRead = new Promise((done) => { release = done; });
        assert.equal(time(b), '0:05');
        await b.pass(3000);
        assert.equal(time(b), '0:02');
        b.world.status = { ...PUMPS, plannedPause: true, plannedPauseSeconds: 60 };
        b.world.holdRead = null;
        release();
        await b.pass(0);
        assert.equal(time(b), '1:00');
    });

    test('it does not go below 0:00', async () => {
        const { b } = await soaking();
        b.world.status = { ...PUMPS, plannedPause: true, plannedPauseSeconds: 5 };
        await b.pass(1000);
        for (const wanted of ['0:04', '0:03', '0:02', '0:01', '0:00', '0:00']) {
            await b.pass(1000);
            assert.equal(time(b), wanted);
        }
    });

    test('the soak that comes a second time starts at its full time', async () => {
        const { b } = await soaking();
        const soak = { ...PUMPS, plannedPause: true, plannedPauseSeconds: 600 };
        for (const between of [
            { ...PUMPS }, { ...PUMPS, prompt: 8, promptNumber: 4 }, { ...soak, plannedPauseSeconds: null },
        ]) {
            b.world.status = soak;
            await b.pass(1000);
            assert.equal(time(b), '10:00');
            await b.pass(4000);
            assert.equal(time(b), '9:56');
            b.world.status = between;
            await b.pass(1000);
            assert.equal(time(b), null);
        }
    });

    test('a pause with no time says Paused, and the pump that starts again says Pumping', async () => {
        const { b } = await soaking();
        assert.equal(word(b), 'Pumping');
        b.world.status = { ...PUMPS, plannedPause: true };
        await b.pass(1000);
        assert.equal(word(b), 'Paused');
        b.world.status = PUMPS;
        await b.pass(1000);
        assert.equal(word(b), 'Pumping');
    });

    test('a lost connection and an old status take the line away', async () => {
        const { b } = await soaking();
        b.world.fail = true;
        await b.pass(1000);
        assert.equal(word(b), null);
        b.world.fail = false;
        await b.pass(1000);
        assert.equal(word(b), 'Pumping');
        b.world.holdRead = new Promise(() => {});
        await b.pass(4000);
        assert.equal(word(b), 'Pumping');
        await b.pass(3000);
        assert.equal(word(b), null);
        assert.equal(b.store.get().lost, false);
    });

    test('a page that opens again says nothing before its first read', async () => {
        const { b, close } = await soaking({ ...PUMPS, plannedPause: true, plannedPauseSeconds: 300 });
        assert.equal(time(b), '4:59');
        close();
        assert.equal(b.timers(), 0);
        await b.pass(60000);
        let release;
        b.world.holdRead = new Promise((done) => { release = done; });
        b.store.open();
        await b.pass(500);
        assert.equal(word(b), null);
        b.world.holdRead = null;
        release();
        await b.pass(0);
        assert.equal(time(b), '5:00');
    });

    test('another machine starts with no time', async () => {
        const { b } = await soaking({ ...PUMPS, plannedPause: true, plannedPauseSeconds: 300 });
        b.store.forget();
        assert.equal(b.store.get().pauseLeft, null);
        assert.equal(b.store.screen().flow, null);
    });

    test('a machine that does not report its pauses has no line and no countdown', async () => {
        const { plannedPause: _, plannedPauseSeconds: __, ...older } = PUMPS;
        const { b } = await soaking(older);
        await b.pass(5000);
        assert.equal(b.name(), SCREEN.RINSING);
        assert.equal(b.store.screen().flow, null);
    });
});

describe('the water tank at an open prompt', () => {
    const FRESH = { ...IDLE, step: 6, prompt: 4, promptNumber: 7, acidFlag: true, exposure: 1 };
    const levels = (currentLevel, refillLevel = 17) => ({
        status: 'live', receivedAt: 1, value: { ok: true, currentLevel, refillLevel },
    });
    const at = async (over, more) => {
        const b = bench({ status: { ...FRESH, ...over }, state: 'waterPathRinse', ...more });
        const close = b.store.open();
        await b.pass(0);
        await b.store.press(answer(ACTION.CONTINUE, 0));
        await b.pass(1000);
        b.calls.length = 0;
        return { ...b, close };
    };
    const main = (b) => b.store.screen().buttons[0];
    const link = (b) => b.store.screen().buttons.find(({ id }) => id === 'not-seen');
    const LONG_WAIT = 60000;

    test('the button turns on by itself when the water tank is back, with no press', async () => {
        const b = await at({ tankCheck: 3 });
        const seen = [main(b).waits];
        for (const tankCheck of [4, 1]) {
            b.world.status = { ...FRESH, tankCheck };
            await b.pass(READ_EVERY_MS);
            seen.push(main(b).waits);
        }
        assert.deepEqual(seen, [true, true, false]);
        assert.deepEqual(b.writes(), []);
        await b.store.press(main(b).command);
        assert.deepEqual(b.writes(), [['postMachineDescaleCommand', { action: ACTION.CONFIRM, promptNumber: 7 }]]);
    });

    test('the way out comes after 60 s with the same value and sends its action one time', async () => {
        for (const over of [{}, { step: 8, prompt: 5 }]) {
            const b = await at({ ...over, tankCheck: 3 });
            await b.pass(LONG_WAIT - 2000);
            assert.equal(link(b), undefined);
            await b.pass(1000);
            await b.store.press(link(b).command);
            await b.store.press(link(b).command);
            assert.equal(link(b).waits, true);
            assert.deepEqual(b.writes(), [['postMachineDescaleCommand', { action: 9, promptNumber: 7 }]]);
            b.world.status = { ...FRESH, step: 6, prompt: 6, promptNumber: 8, cause: 4 };
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.RINSE_FAILED);
            assert.equal(b.store.get().refused, null);
        }
    });

    test('the way out stays while the user takes the water tank out and puts it back', async () => {
        const b = await at({ tankCheck: 5 });
        await b.pass(LONG_WAIT);
        const seen = [Boolean(link(b))];
        for (const tankCheck of [3, 4, 5, 1]) {
            b.world.status = { ...FRESH, tankCheck };
            await b.pass(1000);
            seen.push(Boolean(link(b)));
        }
        assert.deepEqual(seen, [true, true, true, true, false]);
    });

    test('a value that changes, another prompt and a page that opens again start the 60 s again', async () => {
        const waits = async (b) => {
            assert.equal(link(b), undefined);
            await b.pass(LONG_WAIT - 1000);
            assert.equal(link(b), undefined);
            await b.pass(1000);
            assert.ok(link(b));
        };
        for (const [before, next] of [
            [LONG_WAIT - 2000, { tankCheck: 5 }],
            [LONG_WAIT, { step: 8, prompt: 5, promptNumber: 8, tankCheck: 3 }],
        ]) {
            const b = await at({ tankCheck: 3 });
            await b.pass(before);
            assert.equal(Boolean(link(b)), before === LONG_WAIT);
            b.world.status = { ...FRESH, ...next };
            await b.pass(1000);
            await waits(b);
        }
        const b = await at({ tankCheck: 3 });
        await b.pass(LONG_WAIT);
        b.close();
        await b.pass(5000);
        b.store.open();
        await b.pass(0);
        await waits(b);
    });

    test('a rinse that stops at the last water shows the failed rinse, and Try again goes back there', async () => {
        const FINAL = { ...FRESH, step: 8, prompt: 5, tankCheck: 1 };
        const b = await at(FINAL);
        await b.store.press(main(b).command);
        for (const step of [6, 8, 10]) {
            b.world.status = { ...FINAL, step, prompt: 6, promptNumber: 8, cause: 7, tankCheck: null };
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.RINSE_FAILED, `step ${step}`);
        }
        await b.store.press(main(b).command);
        b.world.status = { ...FINAL, promptNumber: 9 };
        await b.pass(1000);
        assert.equal(b.name(), SCREEN.FINAL_WATER);
        assert.equal(main(b).waits, false);
    });

    test('an end that the machine refuses for good takes Try again away until another prompt comes', async () => {
        const LAST = { ...FRESH, step: 8, prompt: 5, tankCheck: 1 };
        const WORDS = 'One water path is not rinsed, and the machine does not pump through it again. Only "Unlock without a rinse" ends the descale. Contact support first.';
        const ids = (b) => b.store.screen().buttons.map(({ id }) => id);
        const refusedEnd = async (cause) => {
            const b = await at(LAST);
            await b.store.press(main(b).command);
            b.world.status = { ...LAST, step: 10, prompt: 6, promptNumber: 8, cause, recommendedLevel: 2, tankCheck: null };
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.RINSE_FAILED);
            return b;
        };
        for (const cause of [20, 21, 32]) {
            const b = await refusedEnd(cause);
            const refused = b.world.status;
            const gone = () => {
                assert.deepEqual(ids(b), ['clear'], `cause ${cause}`);
                assert.equal(b.says(WORDS), true);
                assert.equal(b.says('Contact support.'), false);
            };
            gone();
            await b.pass(3000);
            gone();
            b.world.status = { ...refused, prompt: 7, promptNumber: 9 };
            await b.pass(1000);
            assert.equal(b.name(), SCREEN.CLEAR_WARNING);
            b.world.status = { ...refused, promptNumber: 10 };
            await b.pass(1000);
            gone();
            b.world.status = { ...FRESH, step: 10, prompt: 4, promptNumber: 11 };
            await b.pass(1000);
            b.world.status = { ...refused, promptNumber: 12 };
            await b.pass(1000);
            assert.equal(ids(b).includes('try-again'), true);
            assert.equal(b.says(WORDS), false);
        }
        for (const cause of [4, 5, 6, 7, 8, 9, 10, 23]) {
            const b = await refusedEnd(cause);
            assert.equal(ids(b)[0], 'try-again', `cause ${cause}`);
            assert.equal(b.says(WORDS), false);
        }
    });

    test('a rinse that failed keeps Try again with a cause that refuses an end', async () => {
        const b = await at({ tankCheck: 1 });
        await b.store.press(main(b).command);
        b.world.status = { ...FRESH, step: 7, prompt: 0, tankCheck: null };
        await b.pass(1000);
        b.world.status = { ...FRESH, step: 10, prompt: 6, promptNumber: 8, cause: 20, recommendedLevel: 2, tankCheck: null };
        await b.pass(1000);
        assert.deepEqual(b.store.screen().buttons.map(({ id }) => id), ['try-again', 'clear', 'extra-rinse']);
        assert.equal(b.says('Contact support.'), true);
    });

    test('an answer about the water tank as it was goes away when the water tank changes', async () => {
        const b = await at({ tankCheck: 1 });
        await b.store.press(main(b).command);
        await b.pass(REFUSED_AFTER_MS);
        assert.equal(b.store.screen().alerts.length, 1);
        for (const tankCheck of [3, 4, 1]) {
            b.world.status = { ...FRESH, tankCheck };
            await b.pass(1000);
            assert.deepEqual(b.store.screen().alerts, []);
        }
    });

    test('the level and the minimum follow the water level channel in the unit of the user', async () => {
        const NONE = { ok: false, reason: 'absent' };
        for (const [unit, first, next] of [
            [null, ['21 mm', '17 mm'], ['30 mm', '17 mm']],
            ['mm', ['21 mm', '17 mm'], ['30 mm', '17 mm']],
            ['ml', ['840 mL', '680 mL'], ['1200 mL', '680 mL']],
        ]) {
            const water = createStore(levels(21));
            const b = await at({ tankCheck: 1 }, { water, unit });
            const bar = () => {
                const { level, minimum } = b.store.screen().tank;
                return [level, minimum];
            };
            assert.deepEqual(bar(), first);
            water.set(levels(30));
            assert.deepEqual(bar(), next);
            water.set(levels(30, NONE));
            assert.equal(bar()[1], null);
            water.set(levels(NONE));
            assert.equal(b.store.screen().tank.state, null);
            water.set(levels(21));
            water.set({ ...levels(21), status: 'stale' });
            assert.equal(b.store.screen().tank.state, null);
        }
    });
});
