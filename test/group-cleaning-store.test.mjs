import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createGroupCleaningStore } from '../src/stores/group-cleaning-store.js';
import { callRoute } from '../src/data/rea-routes.js';
import { createStartRefusalWatch } from '../src/stores/start-refusal-watch.js';
import { createStore } from '../src/stores/store.js';
import { createCleaningMachine } from './fixtures/cleaning-machine.js';

const turn = () => new Promise((done) => setImmediate(done));
const TAKE_OFF = 'Take the portafilter off';
const PRESSURE = 'The portafilter can be under pressure. Do not force it.';

function bench({ readsReason = true } = {}) {
    const frame = (state) => ({
        status: state === null ? 'stale' : 'live', value: { state: state ?? 'idle', substate: 'idle' }, receivedAt: 1,
    });
    const feed = createStore(frame('idle'));
    const machine = createCleaningMachine({ publish: (state) => feed.set(frame(state)) });
    let clock = 0;
    let timers = [];
    const later = (fn, ms) => {
        const timer = { fn, at: clock + ms };
        timers.push(timer);
        return () => { timers = timers.filter((t) => t !== timer); };
    };
    const transport = {
        request: (path, options) => (!readsReason && path.endsWith('/start-refusal')
            ? new Promise(() => {})
            : machine.transport.request(path, options)),
    };
    const refusals = createStartRefusalWatch({ transport, machine: feed, later });
    void refusals.read();
    const store = createGroupCleaningStore({
        transport,
        machine: feed,
        supported: () => true,
        canFlush: () => true,
        requestState: machine.request,
        refusals,
        now: () => clock,
        later,
    });
    store.attach();
    const settle = async () => { for (let i = 0; i < 6; i += 1) await turn(); };
    return {
        store,
        machine,
        settle,
        reads: () => machine.calls.filter(([id]) => id === 'getMachineCleaning').length,
        name: () => store.screen().name,
        words: () => {
            const { heading, alerts, lines, steps } = store.screen();
            return [heading, ...alerts, ...lines, ...steps].filter(Boolean);
        },
        async open() {
            const close = store.open();
            await settle();
            return close;
        },
        async press(id) {
            const button = store.screen().buttons.find((entry) => entry.id === id);
            assert.ok(button, `no ${id} on ${store.screen().name}`);
            void store.press(button.command);
            await settle();
        },
        async pass(ms) {
            const end = clock + ms;
            await settle();
            for (;;) {
                const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!next) break;
                timers = timers.filter((t) => t !== next);
                clock = next.at;
                next.fn();
                await settle();
            }
            clock = end;
        },
    };
}

const says = (b, text) => b.words().some((words) => words.startsWith(text));

async function inRun(b, run = 'clean') {
    const close = await b.open();
    await b.press(run);
    await b.press('start');
    b.machine.at(3, run === 'clean' ? 2 : 4, 184);
    await b.pass(1000);
    assert.equal(b.name(), 'working');
    return close;
}

test('the route table knows the three routes of the page', async () => {
    const sent = [];
    const transport = { request: async (path, { method, body }) => sent.push([method, path, body]) };
    await callRoute(transport, 'getMachineCleaning');
    await callRoute(transport, 'getMachineStartRefusal');
    await callRoute(transport, 'postMachineCleaningStart', { body: { run: 'rinse' } });
    assert.deepEqual(sent, [
        ['GET', '/machine/cleaning', undefined],
        ['GET', '/machine/start-refusal', undefined],
        ['POST', '/machine/cleaning/start', { run: 'rinse' }],
    ]);
});

test('a full cleaning goes from Choose to Done', async () => {
    const b = bench();
    await b.open();
    assert.equal(b.name(), 'choose');
    await b.press('clean');
    assert.equal(b.name(), 'prepare');
    await b.press('start');
    await b.pass(1000);
    assert.equal(b.store.screen().heading, 'The machine heats the water.');
    b.machine.at(3, 2, 184);
    await b.pass(1000);
    assert.equal(b.store.screen().heading, 'The cleaner soaks.');
    assert.equal(b.store.screen().time, '3:04');
    b.machine.end(1);
    await b.pass(1000);
    assert.equal(b.name(), 'empty');
    assert.ok(says(b, TAKE_OFF));
    await b.press('flush');
    b.machine.end(1, false);
    await b.pass(1000);
    assert.equal(b.name(), 'empty');
    assert.ok(!says(b, TAKE_OFF));
    await b.press('next');
    assert.equal(b.name(), 'again');
    await b.press('start');
    b.machine.at(3, 4, 60);
    await b.pass(1000);
    assert.equal(b.store.screen().heading, 'The machine rinses the group.');
    b.machine.end(1);
    await b.pass(1000);
    assert.equal(b.name(), 'finish');
    await b.press('done');
    assert.equal(b.name(), 'choose');
    assert.equal(b.store.screen().buttons[0].kind, 'main');
    assert.deepEqual(b.machine.calls.filter(([, body]) => body).map(([, body]) => body.run), ['clean', 'rinse']);
});

test('the time left is the time of the last answer', async () => {
    const b = bench();
    await inRun(b);
    assert.equal(b.store.screen().time, '3:04');
    const answer = b.machine.hold();
    await b.pass(4000);
    assert.equal(b.store.screen().time, '3:04');
    b.machine.serve({ secondsLeft: 178 });
    answer();
    await b.settle();
    assert.equal(b.store.screen().time, '2:58');
});

test('a Stop in the soak shows the safe end, and then that the user stopped it', async () => {
    const b = bench();
    await inRun(b);
    await b.press('stop');
    await b.pass(1000);
    assert.equal(b.store.screen().heading, 'The pressure goes down.');
    assert.deepEqual(b.store.screen().buttons, []);
    b.machine.end(2);
    await b.pass(1000);
    assert.equal(b.name(), 'ended');
    assert.ok(says(b, 'You stopped it.'));
    assert.ok(says(b, TAKE_OFF));
    await b.press('rinse');
    assert.equal(b.store.screen().buttons[0].label, 'Start the rinse');
});

test('a start that the machine refuses stays on its screen and shows the reason', async () => {
    const b = bench();
    await b.open();
    await b.press('clean');
    b.machine.refuse(25);
    await b.press('start');
    assert.equal(b.store.get().starting, true);
    await b.pass(2000);
    assert.equal(b.name(), 'prepare');
    assert.equal(b.store.get().refused, 'Fill the water tank first.');
    assert.equal(b.store.get().starting, false);
    await b.press('start');
    await b.pass(1000);
    assert.equal(b.name(), 'working');
    assert.equal(b.store.get().refused, null);
});

test('an old refusal is not the reason of a new press', async () => {
    const b = bench();
    await b.open();
    await b.press('clean');
    b.machine.refuse(25);
    await b.press('start');
    await b.pass(2000);
    assert.equal(b.store.get().refused, 'Fill the water tank first.');
    b.machine.ignore();
    await b.press('start');
    await b.pass(10000);
    assert.equal(b.name(), 'prepare');
    assert.equal(b.store.get().refused, 'The machine cannot do this now.');
});

test('a cleaning goes out when the read of the reason never answers', async () => {
    const b = bench({ readsReason: false });
    await b.open();
    await b.press('clean');
    await b.press('start');
    assert.ok(b.machine.calls.some(([id]) => id === 'postMachineCleaningStart'));
    await b.pass(1000);
    assert.equal(b.name(), 'working');
});

for (const [run, start] of [['rinse', 'start'], ['clean', 'flush']]) {
    test(`a refused ${start === 'flush' ? 'flush' : run} shows the reason`, async () => {
        const b = bench();
        await b.open();
        await b.press(run);
        if (start === 'flush') {
            await b.press('start');
            b.machine.end(1);
            await b.pass(1000);
        }
        b.machine.refuse(25);
        await b.press(start);
        await b.pass(2000);
        assert.equal(b.store.get().refused, 'Fill the water tank first.');
    });
}

test('a start that the app cannot send shows that the machine cannot do this now', async () => {
    const b = bench();
    await b.open();
    await b.press('clean');
    b.machine.unplug();
    await b.press('start');
    assert.equal(b.store.get().refused, 'The machine cannot do this now.');
    assert.equal(b.store.get().starting, false);
});

test('a run with no blind basket names the basket', async () => {
    const b = bench();
    await inRun(b);
    b.machine.end(3);
    await b.pass(1000);
    assert.ok(says(b, 'The pressure did not go up. Check that the blind basket is in.'));
});

test('a drain that did not open keeps its page until the machine says something else', async () => {
    const b = bench();
    const close = await inRun(b);
    b.machine.end(4, false);
    await b.pass(1000);
    assert.ok(!says(b, TAKE_OFF));
    assert.ok(says(b, 'Do not take the portafilter off. It is under pressure.'));
    assert.deepEqual(b.store.screen().buttons, []);
    close();
    await b.pass(5000);
    await b.open();
    assert.ok(says(b, 'Do not take the portafilter off. It is under pressure.'));
    assert.deepEqual(b.store.screen().buttons, []);
    b.machine.unplug();
    await b.pass(1000);
    b.machine.plug({ rinseNecessary: true });
    await b.pass(1000);
    assert.ok(says(b, PRESSURE));
    assert.deepEqual(b.store.screen().buttons.map(({ id }) => id), ['rinse', 'back']);
});

test('a flush after a slow drain ends the take-off line and keeps the rinse', async () => {
    const b = bench();
    await inRun(b);
    b.machine.end(9);
    await b.pass(1000);
    assert.ok(says(b, 'The drain opened late.'));
    assert.ok(says(b, TAKE_OFF));
    await b.machine.request('flush');
    await b.pass(1000);
    await b.machine.request('idle');
    await b.pass(1000);
    assert.equal(b.store.get().status.safeToOpen, false);
    assert.equal(b.name(), 'ended');
    assert.deepEqual(b.store.screen().lines, ['The drain opened late.']);
    assert.ok(!b.words().some((words) => words.includes('pressure')));
    assert.deepEqual(b.store.screen().buttons.map(({ id }) => id), ['rinse', 'back']);
    await b.press('rinse');
    assert.equal(b.store.screen().buttons[0].label, 'Start the rinse');
});

for (const [name, end] of [
    ['the front switch ended', async (b) => b.machine.end(7, false)],
    ['a power cut ended', async (b) => b.machine.plug({ rinseNecessary: true })],
    ['the page lost', async (b) => {
        b.machine.unplug();
        await b.pass(1000);
        b.machine.plug({ run: 1, result: 2, rinseNecessary: true });
    }],
]) {
    test(`the pressure warning of a run that ${name} stays until a new run starts`, async () => {
        const b = bench();
        const close = await inRun(b);
        const warns = (screen) => {
            assert.equal(b.name(), screen);
            assert.ok(says(b, PRESSURE), screen);
            assert.ok(says(b, 'Empty the water tank and rinse it.'), screen);
        };
        await end(b);
        await b.pass(1000);
        warns('ended');
        await b.press('back');
        warns('choose');
        close();
        await b.open();
        warns('choose');
        await b.press('rinse');
        warns('prepare');
        await b.press('start');
        await b.pass(1000);
        assert.equal(b.name(), 'working');
        assert.ok(!says(b, PRESSURE));
    });
}

test('a connection that ends in a run shows the loss, and the true state when it is back', async () => {
    const b = bench();
    await inRun(b);
    b.machine.unplug();
    await b.pass(1000);
    assert.equal(b.name(), 'lost');
    assert.deepEqual(b.store.screen().alerts, [PRESSURE]);
    assert.equal(b.store.screen().buttons[0].id, 'stop');
    b.machine.plug();
    await b.pass(1000);
    assert.equal(b.store.screen().heading, 'The cleaner soaks.');
    b.machine.unplug();
    await b.pass(1000);
    b.machine.plug({ run: 1, result: 2, rinseNecessary: true });
    await b.pass(1000);
    assert.equal(b.name(), 'ended');
    assert.ok(says(b, PRESSURE));
});

test('a power cut in a run warns about the pressure and asks for the rinse', async () => {
    const b = bench();
    await inRun(b);
    b.machine.unplug();
    await b.pass(1000);
    b.machine.plug({ rinseNecessary: true });
    await b.pass(1000);
    assert.equal(b.name(), 'ended');
    assert.ok(says(b, PRESSURE));
    assert.ok(!says(b, TAKE_OFF));
    await b.press('back');
    assert.equal(b.name(), 'choose');
    assert.equal(b.store.screen().buttons.find(({ kind }) => kind === 'main').id, 'rinse');
});

test('a page that opens in a run shows the step of the machine', async () => {
    const b = bench();
    b.machine.serve({ run: 2 });
    b.machine.at(3, 4, 75);
    await b.open();
    assert.equal(b.store.screen().heading, 'The machine rinses the group.');
    assert.equal(b.store.screen().time, '1:15');
});

test('with the page closed one read follows the end of a run, and nothing polls', async () => {
    const b = bench();
    await b.pass(5000);
    assert.equal(b.reads(), 0);
    b.machine.at(3, 2);
    await b.pass(5000);
    assert.equal(b.reads(), 0);
    b.machine.end(2);
    await b.pass(5000);
    assert.equal(b.reads(), 1);
    assert.equal(b.store.get().status.rinseNecessary, true);
    b.store.check();
    await b.pass(5000);
    assert.equal(b.reads(), 2);
});
