const REST = Object.freeze({
    run: 0, stage: 0, block: 0, repeat: 0, secondsLeft: 0, result: 0, safeToOpen: false, rinseNecessary: false,
});
const RUNS = Object.freeze({ clean: 1, rinse: 2 });
const REQUEST = Object.freeze({ clean: 18, rinse: 26, flush: 15 });
const ROUTES = Object.freeze({
    'GET /machine/cleaning': 'getMachineCleaning',
    'POST /machine/cleaning/start': 'postMachineCleaningStart',
    'GET /machine/start-refusal': 'getMachineStartRefusal',
});

const answer = (status, data) => (status < 400 ? { ok: true, status, data } : { ok: false, status, problem: data });

export function createCleaningMachine({ publish }) {
    let status = { ...REST };
    let refusal = { count: 0, requestedState: 0, reason: 0 };
    let refuseNext = null;
    let ignoreNext = false;
    let linked = true;
    let held = null;
    const calls = [];

    const begin = (state, requestedState) => {
        if (ignoreNext) {
            ignoreNext = false;
            return false;
        }
        if (refuseNext !== null) {
            refusal = { count: refusal.count + 1, requestedState, reason: refuseNext };
            refuseNext = null;
            return false;
        }
        status = { ...status, safeToOpen: false };
        publish(state);
        return true;
    };

    return {
        calls,
        serves: (method, path) => `${method} ${path}` in ROUTES,
        transport: {
            async request(path, { method, body = null }) {
                const id = ROUTES[`${method} ${path}`];
                if (!id) throw new Error(`no route ${method} ${path}`);
                calls.push([id, body]);
                if (!linked) {
                    return id === 'getMachineStartRefusal'
                        ? answer(404, { error: 'startRefusal not supported' })
                        : answer(500, { error: 'DeviceNotConnectedException: no machine connected' });
                }
                if (held) await held;
                if (id === 'getMachineCleaning') return answer(200, { ...status });
                if (id === 'getMachineStartRefusal') return answer(200, { ...refusal });
                const run = body?.run;
                if (!Object.hasOwn(RUNS, run ?? '')) return answer(400, { error: 'run must be clean or rinse' });
                if (begin('cleaning', REQUEST[run])) {
                    status = { ...REST, run: RUNS[run], stage: 1, secondsLeft: null, rinseNecessary: status.rinseNecessary };
                }
                return answer(202, { requestSent: true });
            },
        },
        async request(state) {
            calls.push([state, null]);
            if (!linked) return false;
            if (state === 'flush') begin('flush', REQUEST.flush);
            else if (status.stage !== 0) status = { ...status, stage: 6, block: 0, secondsLeft: 8 };
            else publish('idle');
            return true;
        },
        hold() {
            let release;
            held = new Promise((done) => { release = done; });
            return () => {
                held = null;
                release();
            };
        },
        refuse(reason) { refuseNext = reason; },
        ignore() { ignoreNext = true; },
        serve(next) { status = { ...status, ...next }; },
        at(stage, block, secondsLeft = 100) {
            status = { ...status, stage, block, secondsLeft, rinseNecessary: status.rinseNecessary || stage > 1 };
            publish('cleaning');
        },
        end(result, safeToOpen = true) {
            const rinsed = status.run === 2 && result === 1;
            status = {
                ...status, stage: 0, block: 0, secondsLeft: 0, result, safeToOpen,
                rinseNecessary: !rinsed && status.rinseNecessary,
            };
            publish('idle');
        },
        unplug() {
            linked = false;
            publish(null);
        },
        plug(next = null) {
            linked = true;
            if (next) status = { ...REST, ...next };
            publish(status.stage === 0 ? 'idle' : 'cleaning');
        },
    };
}
