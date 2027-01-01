const REST = Object.freeze({
    run: 0, stage: 0, block: 0, repeat: 0, secondsLeft: 0, result: 0, safeToOpen: false, rinseNecessary: false,
});
const RUNS = Object.freeze({ clean: 1, rinse: 2 });
const SENT = Object.freeze({ ok: true, status: 202, data: { requestSent: true } });

export function createCleaningMachine({ publish }) {
    let status = { ...REST };
    let refusal = { count: 0, requestedState: 0, reason: 0 };
    let refuseNext = null;
    let ignoreNext = false;
    let linked = true;
    let held = null;
    const calls = [];

    const begin = (state) => {
        if (ignoreNext) {
            ignoreNext = false;
            return false;
        }
        if (refuseNext !== null) {
            refusal = { count: refusal.count + 1, requestedState: 0, reason: refuseNext };
            refuseNext = null;
            return false;
        }
        status = { ...status, safeToOpen: false };
        publish(state);
        return true;
    };

    return {
        calls,
        async call(transport, id, options = {}) {
            calls.push([id, options.body ?? null]);
            if (!linked) return { ok: false, status: 503 };
            if (held) await held;
            if (id === 'getMachineCleaning') return { ok: true, status: 200, data: { ...status } };
            if (id === 'getMachineStartRefusal') return { ok: true, status: 200, data: { ...refusal } };
            if (id !== 'postMachineCleaningStart') throw new Error(`no route ${id}`);
            const { run } = options.body;
            if (begin('cleaning')) {
                status = { ...REST, run: RUNS[run], stage: 1, secondsLeft: null, rinseNecessary: status.rinseNecessary };
            }
            return SENT;
        },
        async request(state) {
            calls.push([state, null]);
            if (!linked) return false;
            if (state === 'flush') begin('flush');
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
