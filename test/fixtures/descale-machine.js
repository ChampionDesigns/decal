const ACTION = Object.freeze({
    CONFIRM: 1, ACID_IN: 2, ADD_ACID: 3, FINISH: 4, CLEAR: 5, CLEAR_CONFIRMED: 6, EXTRA_RINSE: 7, CONTINUE: 8, NO_TANK: 9,
});
const PROMPT = Object.freeze({
    PLAIN: 1, ACID: 2, OFFER: 3, FRESH: 4, FINAL: 5, FAILED: 6, WARNING: 7, TANK: 8,
});
const REST = Object.freeze({
    step: 0, prompt: 0, promptNumber: 0, mode: 0, passes: 0, acidFlag: false, exposure: 0, heatersLocked: false,
    recommendedLevel: 0, cause: 0, minutesLeft: null, progress: null, flowReference: null, flowFirst: null,
    flowLast: null, lastFlow: null, plannedPause: false, plannedPauseSeconds: null,
});
const NO_RECORD = Object.freeze({
    result: 0, mode: null, passes: null, step: null, cause: null, exposure: null, acidMinutes: null, acidVolume: null,
    rinseVolume: null, restrictionBefore: null, restrictionAfter: null, flowBefore: null, flowAfter: null,
    message: null, sessionCount: null,
});
const NORMAL = Object.freeze({ mode: 1, modeAfterCheck: false, flowReference: 900, flowLast: 1200, offers: 0 });
const VOLUMES = Object.freeze({ steam: 600, group: 40, spigot: 20, return: 300 });
const EXPOSURE = Object.freeze({ NONE: 0, POSSIBLE: 1 });
const HOLD = 10;
const STAGES = Object.freeze([
    'idle', 'descalePrecheck', 'descaleCool', 'descaleAcidIn', 'descaleAcidCharge', 'descaleAcidPass',
    'descaleWaterIn', 'descaleRinse', 'descaleFinalWater', 'descaleDone', 'descaleServiceHold',
]);
const TANK_PROMPTS = new Set([PROMPT.ACID, PROMPT.FRESH, PROMPT.FINAL, PROMPT.TANK]);
const DESCALE_STATES = new Set(['cooldown', 'descaling', 'waterPathRinse']);
const START_STATES = Object.freeze({
    cooldown: ['idle'], acid: ['idle', 'needsWater'], rinse: ['idle', 'needsWater', 'busy'],
});

const PAUSE_UNIT_MS = 5000;

const answer = (status, data) => ({ ok: status < 400, status, data });
const isByte = (value) => Number.isInteger(value) && value >= 0 && value <= 255;

export function createDescaleMachine({ publish, now = () => 0 }) {
    let status;
    let record;
    let refusals;
    let refuseNext;
    let refuseCause;
    let causeBefore;
    let pauseEndsAt;
    let reportsPauses;
    let tankCheck;
    let failedAt;
    let acidFailure;
    let plan;
    let log;
    let down;
    let current;
    let lastNumber;
    let failedRinses;
    let rinseAllowed;

    const active = () => status.step !== 0 || status.acidFlag;
    const stage = (state) => {
        if (DESCALE_STATES.has(state)) return STAGES[status.step];
        return state === 'idle' && active() ? 'descalePending' : 'idle';
    };
    const show = (state, substate = stage(state)) => {
        current = state;
        publish(state, substate);
    };
    const nextNumber = () => {
        lastNumber = (lastNumber % 255) + 1;
        return lastNumber;
    };
    const go = (next, state) => {
        pauseEndsAt = null;
        status = { ...status, prompt: 0, promptNumber: 0, progress: null, minutesLeft: null, ...next };
        show(state);
    };
    const ask = (prompt, next, state) => go({ ...next, prompt, promptNumber: nextNumber() }, state);
    const end = (result, message = 0) => {
        record = {
            ...NO_RECORD, result, mode: status.mode, passes: status.passes, step: status.step, cause: status.cause,
            exposure: status.exposure, acidMinutes: 24, acidVolume: VOLUMES, rinseVolume: VOLUMES, message,
            sessionCount: 1,
        };
        status = { ...REST };
        show('idle');
    };

    const runningState = () => {
        if (status.step <= 2) return 'cooldown';
        return status.step <= 5 ? 'descaling' : 'waterPathRinse';
    };
    const served = () => {
        const { plannedPause: _, plannedPauseSeconds: __, ...older } = status;
        const all = {
            ...older, heatersLocked: active(), tankCheck: TANK_PROMPTS.has(status.prompt) ? tankCheck : null,
        };
        if (!reportsPauses) return all;
        const units = pauseEndsAt === null ? 0 : Math.ceil((pauseEndsAt - now()) / PAUSE_UNIT_MS);
        const timed = Number.isFinite(units) && units > 0;
        return {
            ...all, plannedPause: timed || units === Infinity, plannedPauseSeconds: timed ? units * (PAUSE_UNIT_MS / 1000) : null,
        };
    };

    function reset() {
        status = { ...REST };
        record = { ...NO_RECORD };
        refusals = 0;
        refuseNext = 0;
        refuseCause = 5;
        causeBefore = 0;
        pauseEndsAt = null;
        reportsPauses = true;
        tankCheck = null;
        failedAt = PROMPT.FRESH;
        acidFailure = null;
        plan = NORMAL;
        lastNumber = 0;
        failedRinses = 0;
        rinseAllowed = false;
        log = { reads: 0, recordReads: 0, starts: [], commands: [], stops: 0 };
        down = false;
        show('idle');
    }

    function start(phase) {
        log.starts.push(phase);
        if (!Object.hasOwn(START_STATES, phase)) return answer(400, { error: 'phase must be cooldown, acid or rinse' });
        const failure = phase === 'acid' ? acidFailure : null;
        if (failure !== null) acidFailure = null;
        if (failure === 0) return answer(409, { error: 'GuidedDescaleStartPendingException' });
        if (failure !== null) {
            status = { ...status, cause: failure };
            show('idle', 'errorTooHotForDescale');
            return answer(202, { requestSent: true });
        }
        if (!START_STATES[phase].includes(current)) {
            return answer(409, {
                error: `GuidedDescaleStateConflictException: ${phase} cannot start while the machine state is ${current}`,
            });
        }
        if (phase === 'cooldown' && !active()) {
            ask(PROMPT.PLAIN, {
                ...REST, step: 1, mode: plan.modeAfterCheck ? 0 : plan.mode, flowReference: plan.flowReference,
            }, 'cooldown');
        }
        if (phase === 'acid' && status.step === 2) ask(PROMPT.ACID, { step: 3, acidFlag: true, cause: 0 }, 'descaling');
        if (phase === 'rinse' && status.acidFlag) ask(PROMPT.FRESH, { step: 6 }, 'waterPathRinse');
        return answer(202, { requestSent: true });
    }

    function command({ action, promptNumber }) {
        log.commands.push({ action, promptNumber });
        if (!Number.isInteger(action) || action < 1 || action > 9) {
            return answer(400, { error: 'action must be an integer from 1 to 9' });
        }
        if (!isByte(promptNumber)) return answer(400, { error: 'promptNumber must be an integer from 0 to 255' });
        const done = answer(202, { commandSent: true });
        if (action === ACTION.CONTINUE) {
            if (promptNumber === 0 && status.prompt !== 0) status = { ...status, promptNumber: nextNumber() };
            return done;
        }
        if (action === ACTION.EXTRA_RINSE) {
            if (promptNumber === 0 && status.step === HOLD) rinseAllowed = true;
            return done;
        }
        if (status.prompt === 0 || promptNumber !== status.promptNumber) return done;
        const missing = tankCheck >= 2 && tankCheck <= 5 && TANK_PROMPTS.has(status.prompt);
        if (action === ACTION.NO_TANK) {
            if (missing && (status.prompt === PROMPT.FRESH || status.prompt === PROMPT.FINAL)) {
                failedAt = status.prompt;
                ask(PROMPT.FAILED, { cause: tankCheck === 5 ? 5 : 4 }, 'waterPathRinse');
            }
            return done;
        }
        if (missing && action <= ACTION.ACID_IN) {
            status = { ...status, cause: tankCheck === 5 ? 5 : 4 };
            return done;
        }
        if (refuseNext > 0 && action === ACTION.CONFIRM) {
            refuseNext -= 1;
            status = { ...status, cause: refuseCause };
            if (status.prompt === PROMPT.TANK) return done;
            refusals += 1;
            if (refusals === 3) {
                failedRinses = 2;
                ask(PROMPT.FAILED, { step: HOLD, recommendedLevel: 2 }, 'waterPathRinse');
            }
            return done;
        }
        switch (`${status.prompt}:${action}`) {
            case `${PROMPT.PLAIN}:${ACTION.CONFIRM}`: go({ step: 2 }, 'cooldown'); break;
            case `${PROMPT.ACID}:${ACTION.ACID_IN}`:
                go({
                    step: 4, passes: status.passes + 1, exposure: EXPOSURE.POSSIBLE, progress: 40, minutesLeft: 150,
                }, 'descaling');
                break;
            case `${PROMPT.OFFER}:${ACTION.ADD_ACID}`: ask(PROMPT.ACID, { step: 3, minutesLeft: 115 }, 'descaling'); break;
            case `${PROMPT.OFFER}:${ACTION.FINISH}`: ask(PROMPT.FRESH, { step: 6 }, 'waterPathRinse'); break;
            case `${PROMPT.FRESH}:${ACTION.CONFIRM}`:
                if (status.exposure === EXPOSURE.NONE) end(2);
                else go({ step: 7, cause: 0, progress: 70 }, 'waterPathRinse');
                break;
            case `${PROMPT.FINAL}:${ACTION.CONFIRM}`: go({ step: 8, cause: 0, progress: 90 }, 'waterPathRinse'); break;
            case `${PROMPT.TANK}:${ACTION.CONFIRM}`: go({ cause: causeBefore }, runningState()); break;
            case `${PROMPT.FAILED}:${ACTION.CONFIRM}`:
                if (status.step === HOLD && !rinseAllowed) break;
                rinseAllowed = false;
                refusals = 0;
                if (failedAt === PROMPT.FINAL) {
                    failedAt = PROMPT.FRESH;
                    ask(PROMPT.FINAL, { cause: 0 }, 'waterPathRinse');
                    break;
                }
                ask(PROMPT.FRESH, status.step === HOLD ? {} : { step: 6, cause: 0, recommendedLevel: 0 }, 'waterPathRinse');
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
        plan(next) { plan = { ...NORMAL, ...next }; },
        refuse(times, cause = 5) {
            refusals = 0;
            refuseNext = times;
            refuseCause = cause;
        },
        pause(seconds) {
            if (seconds === null) pauseEndsAt = null;
            else pauseEndsAt = seconds === 'open' ? Infinity : now() + seconds * 1000;
        },
        tank(value) { tankCheck = value; },
        olderApp() { reportsPauses = false; },
        failAcidStart(cause) { acidFailure = cause; },
        failCooldown(cause) {
            status = { ...REST, cause };
            show('idle', 'errorTooHotForDescale');
        },
        connection(next) { down = !next; },
        record(next) { record = { ...NO_RECORD, ...next }; },
        set(next, state, substate) {
            status = { ...status, ...next };
            show(state, substate);
        },
        tankOut() {
            causeBefore = status.cause;
            ask(PROMPT.TANK, {}, 'needsWater');
        },
        stop() {
            log.stops += 1;
            if (status.step === 7) {
                failedRinses += 1;
                ask(PROMPT.FAILED, failedRinses > 1 ? { step: HOLD, recommendedLevel: 2 } : { step: 6 }, 'waterPathRinse');
            } else if (status.acidFlag) ask(PROMPT.FRESH, { step: 6, cause: 31 }, 'waterPathRinse');
            else if (status.step !== 0) {
                status = { ...REST, cause: 31 };
                show('idle');
            }
        },
        finishStep() {
            const { step, passes, prompt, acidFlag } = status;
            if (prompt !== 0) return;
            if (step === 2) go({ mode: plan.mode }, 'idle');
            else if (step === 4) go({ step: 5, progress: 40, minutesLeft: 140 }, 'descaling');
            else if (step === 5 && passes <= plan.offers) {
                ask(PROMPT.OFFER, { minutesLeft: 120, flowLast: plan.flowLast }, 'descaling');
            } else if (step === 5) ask(PROMPT.FRESH, { step: 6 }, 'waterPathRinse');
            else if (step === 7) ask(PROMPT.FINAL, { step: 8 }, 'waterPathRinse');
            else if (step === 8) go({ step: 9 }, 'waterPathRinse');
            else if (step === 9) go({ step: 0 }, 'idle');
            else if (step === 0 && acidFlag) end(1, 1);
        },
        async call(_transport, id, { body } = {}) {
            if (id === 'getMachineDescale') log.reads += 1;
            if (id === 'getMachineDescaleRecord') log.recordReads += 1;
            if (down) return { ok: false, status: null };
            switch (id) {
                case 'getMachineDescale': return answer(200, served());
                case 'getMachineDescaleRecord': return answer(200, { ...record });
                case 'postMachineDescaleStart': return start(body.phase);
                case 'postMachineDescaleCommand': return command(body);
                default: throw new Error(`descale machine: no route ${id}`);
            }
        },
    };
}
