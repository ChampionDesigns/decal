const ACTION = Object.freeze({
    CONFIRM: 1, ACID_IN: 2, ADD_ACID: 3, FINISH: 4, CLEAR: 5, CLEAR_CONFIRMED: 6, EXTRA_RINSE: 7, CONTINUE: 8,
});
const PROMPT = Object.freeze({
    PLAIN: 1, ACID: 2, OFFER: 3, FRESH: 4, FINAL: 5, FAILED: 6, WARNING: 7, TANK: 8,
});
const REST = Object.freeze({
    step: 0, prompt: 0, promptNumber: 0, mode: 0, passes: 0, acidFlag: false, exposure: 0, heatersLocked: false,
    recommendedLevel: 0, cause: 0, minutesLeft: null, progress: null, flowReference: null, flowFirst: null,
    flowLast: null, lastFlow: null,
});
const NO_RECORD = Object.freeze({ result: 0, mode: null, message: null, sessionCount: null });

const answer = (status, data) => ({ ok: status < 400, status, data });

export function createDescaleMachine({ publish }) {
    let status;
    let record;
    let refusals;
    let refuseNext;
    let mode;
    let log;
    let down;

    const show = (state, substate = 'idle') => publish(state, substate);
    const go = (next, state, substate) => {
        status = { ...status, prompt: 0, progress: null, minutesLeft: null, ...next };
        show(state, substate);
    };
    const ask = (prompt, next, state) => go(
        { ...next, prompt, promptNumber: (status.promptNumber % 255) + 1 }, state,
    );
    const end = (result, message = null) => {
        status = { ...REST };
        record = { result, mode, message, sessionCount: 1 };
        show('idle');
    };

    function reset() {
        status = { ...REST };
        record = { ...NO_RECORD };
        refusals = 0;
        refuseNext = 0;
        mode = 1;
        log = { reads: 0, recordReads: 0, starts: [], commands: [], stops: 0 };
        down = false;
        show('idle');
    }

    function start(phase) {
        log.starts.push(phase);
        if (phase === 'cooldown') ask(PROMPT.PLAIN, { step: 1 }, 'cooldown');
        else if (phase === 'acid') ask(PROMPT.ACID, { step: 3 }, 'descaling');
        else ask(PROMPT.FRESH, { step: 6 }, 'waterPathRinse');
        return answer(202, null);
    }

    function command({ action, promptNumber }) {
        log.commands.push({ action, promptNumber });
        const done = answer(202, { commandSent: true });
        if (action === ACTION.CONTINUE) return done;
        if (action === ACTION.EXTRA_RINSE) {
            ask(PROMPT.FRESH, { step: 6, recommendedLevel: 0, cause: 0 }, 'waterPathRinse');
            return done;
        }
        if (promptNumber !== status.promptNumber) return done;
        if (refuseNext > 0 && action === ACTION.CONFIRM) {
            refuseNext -= 1;
            refusals += 1;
            status = { ...status, cause: 5 };
            if (refusals === 3) ask(PROMPT.FAILED, { step: 10, cause: 29, recommendedLevel: 2 }, 'waterPathRinse');
            return done;
        }
        switch (`${status.prompt}:${action}`) {
            case `${PROMPT.PLAIN}:${ACTION.CONFIRM}`: go({ step: 1, progress: 25 }, 'cooldown'); break;
            case `${PROMPT.ACID}:${ACTION.ACID_IN}`:
                go({
                    step: 4, acidFlag: true, heatersLocked: true, passes: status.passes + 1,
                    exposure: status.exposure + 40, progress: 40, minutesLeft: 150,
                }, 'descaling');
                break;
            case `${PROMPT.OFFER}:${ACTION.ADD_ACID}`: ask(PROMPT.ACID, { step: 3, minutesLeft: 115 }, 'descaling'); break;
            case `${PROMPT.OFFER}:${ACTION.FINISH}`: ask(PROMPT.FRESH, { step: 6 }, 'waterPathRinse'); break;
            case `${PROMPT.FRESH}:${ACTION.CONFIRM}`:
                if (status.exposure === 0) end(2);
                else go({ step: 7, cause: 0, progress: 70, minutesLeft: 90 }, 'waterPathRinse');
                break;
            case `${PROMPT.FINAL}:${ACTION.CONFIRM}`:
                go({ step: 8, cause: 0, progress: 90, minutesLeft: 80 }, 'waterPathRinse');
                break;
            case `${PROMPT.FAILED}:${ACTION.CONFIRM}`:
                refusals = 0;
                ask(PROMPT.FRESH, { step: 6, cause: 0, recommendedLevel: 0 }, 'waterPathRinse');
                break;
            case `${PROMPT.FAILED}:${ACTION.CLEAR}`: ask(PROMPT.WARNING, {}, 'waterPathRinse'); break;
            case `${PROMPT.WARNING}:${ACTION.CONFIRM}`: ask(PROMPT.FAILED, {}, 'waterPathRinse'); break;
            case `${PROMPT.WARNING}:${ACTION.CLEAR_CONFIRMED}`: end(3); break;
            default:
        }
        return done;
    }

    reset();

    return {
        reset,
        log: () => JSON.parse(JSON.stringify(log)),
        status: () => ({ ...status }),
        pick(next) { mode = next; },
        refuse(times) { refusals = 0; refuseNext = times; },
        connection(next) { down = !next; },
        record(next) { record = { ...NO_RECORD, ...next }; },
        set(next, state, substate) {
            status = { ...status, ...next };
            show(state, substate);
        },
        tankOut() { ask(PROMPT.TANK, {}, 'descaling'); },
        stop() {
            log.stops += 1;
            if (status.step > 2) ask(PROMPT.FRESH, { step: 6, cause: 31 }, 'waterPathRinse');
            else if (status.step !== 0) {
                status = { ...REST, cause: 31 };
                show('idle');
            }
        },
        finishStep() {
            if (status.step === 1) go({ step: 2, mode }, 'idle', 'descalePending');
            else if (status.step === 4 && mode === 2 && status.passes < 3) ask(PROMPT.OFFER, { step: 5, minutesLeft: 120 }, 'descaling');
            else if (status.step === 4) ask(PROMPT.FRESH, { step: 6 }, 'waterPathRinse');
            else if (status.step === 7) ask(PROMPT.FINAL, { step: 8 }, 'waterPathRinse');
            else if (status.step === 8) end(1, 1);
        },
        async call(_transport, id, { body } = {}) {
            if (id === 'getMachineDescale') log.reads += 1;
            if (id === 'getMachineDescaleRecord') log.recordReads += 1;
            if (down) return { ok: false, status: null };
            switch (id) {
                case 'getMachineDescale': return answer(200, { ...status });
                case 'getMachineDescaleRecord': return answer(200, { ...record });
                case 'postMachineDescaleStart': return start(body.phase);
                case 'postMachineDescaleCommand': return command(body);
                default: throw new Error(`descale machine: no route ${id}`);
            }
        },
    };
}
