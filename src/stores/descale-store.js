import { callRoute } from '../data/rea-routes.js';
import { createStore } from './store.js';
import { valueOf } from './feed-store.js';
import { freshnessOf, READING_FRESHNESS } from '../lib/feed-freshness.js';
import { TANK_UNIT } from '../lib/tank-volume.js';
import { isFrontSwitchOff } from '../screens/live-notices.js';
import {
    ACTION, COMMAND, DESCALE_STATE, PHASE, REFUSAL, descaleScreen, isAcidStep, isAfterCooldown, isBeforeAcid,
    isAnswerFirst, isDescaleOver, isDescaleState, isEndRefused, causeAtStart, isTankMissing, isWaterChanged, pauseSecondsOf, readDescaleRecord, readDescaleStatus,
} from '../lib/descale.js';

export const READ_EVERY_MS = 1000;
export const REFUSED_AFTER_MS = 3000;
const START_WINDOW_MS = 10000;
const CLOSES_WITHIN_MS = 3000;
const RECORD_TRIES = 3;
const SHORT_LOSS_MS = 10000;
const STATUS_OLD_MS = 5000;
const TANK_STUCK_MS = 60000;
const PAUSE_UNIT_MS = 5000;
const PAUSE_SLACK_MS = PAUSE_UNIT_MS + READ_EVERY_MS;

const EMPTY = Object.freeze({
    status: null,
    machineState: null,
    substate: null,
    owned: false,
    settling: false,
    rinseAsked: false,
    waterChanged: false,
    endRefused: false,
    closing: false,
    cooled: false,
    refused: null,
    refusedAction: null,
    rinseAllowed: false,
    sending: false,
    lost: false,
    ended: false,
    acidSeen: false,
    record: null,
    fresh: false,
    pauseLeft: null,
    waits: false,
    tankStuck: false,
    level: null,
    minimum: null,
    tankUnit: TANK_UNIT.MM,
});

export function readingOf(state) {
    const value = freshnessOf(state) === READING_FRESHNESS.FRESH ? valueOf(state) : null;
    return {
        machineState: typeof value?.state === 'string' ? value.state : null,
        substate: typeof value?.substate === 'string' ? value.substate : null,
    };
}

function levelsOf(state) {
    const value = freshnessOf(state) === READING_FRESHNESS.FRESH ? valueOf(state) : null;
    const levelOf = (reading) => (Number.isFinite(reading) ? reading : null);
    return { level: levelOf(value?.currentLevel), minimum: levelOf(value?.refillLevel) };
}

export function createDescaleStore({
    transport,
    machine = null,
    water = null,
    readTankUnit = null,
    requestIdle = null,
    call = callRoute,
    now = () => Date.now(),
    later,
    logger = null,
} = {}) {
    if (!transport || typeof transport.request !== 'function') {
        throw new Error('createDescaleStore: a transport must be injected (see createReaTransport)');
    }
    if (typeof later !== 'function') throw new Error('createDescaleStore: a timer must be injected');
    const log = logger && logger.scope ? logger.scope('descale') : logger;
    const store = createStore({ ...EMPTY }, { label: 'descale', logger: log });

    let epoch = 0;
    let pages = 0;
    let round = 0;
    let cancelNext = null;
    let sawSession = false;
    let recordRead = false;
    let recordTries = 0;
    let sent = null;
    let stopMachine = null;
    let stopWater = null;
    let tankSince = null;
    let latest = null;
    let lostSince = null;
    let closedAt = null;
    let readsBegun = 0;
    let blockedThrough = 0;
    let blocked = false;
    let restsSince = null;
    let stopAsked = false;
    let acidAsked = false;
    let endAsked = false;
    let stillSince = null;
    let waitsFor = null;
    let pauseEndsAt = null;
    let cancelTick = null;
    let cancelOld = null;

    const noteState = (machineState) => {
        if (machineState === null || machineState === DESCALE_STATE.COOLDOWN) restsSince = null;
        else restsSince ??= readsBegun;
    };
    const leaveEnd = () => {
        sawSession = false;
        patch({ ended: false, acidSeen: false });
    };
    const missEnd = () => {
        if (!store.get().acidSeen && !store.get().ended) sawSession = false;
    };
    const patch = (next) => store.set({ ...store.get(), ...next });

    const stopCount = () => {
        cancelTick?.();
        cancelOld?.();
        cancelTick = null;
        cancelOld = null;
    };
    const secondsLeft = () => (pauseEndsAt === null ? null : Math.max(0, Math.ceil((pauseEndsAt - now()) / 1000)));

    function tick() {
        cancelTick = null;
        const pauseLeft = secondsLeft();
        if (pauseLeft !== store.get().pauseLeft) patch({ pauseLeft });
        countOn();
    }

    function countOn() {
        const left = secondsLeft();
        if (left) cancelTick = later(tick, pauseEndsAt - now() - (left - 1) * 1000);
    }

    function takePause(status) {
        stopCount();
        const seconds = pauseSecondsOf(status);
        if (seconds === null) pauseEndsAt = null;
        else {
            const endsAt = now() + seconds * 1000;
            if (pauseEndsAt === null || Math.abs(pauseEndsAt - endsAt) > PAUSE_SLACK_MS) pauseEndsAt = endsAt;
        }
        if (pages > 0) {
            cancelOld = later(() => {
                stopCount();
                patch({ fresh: false });
            }, STATUS_OLD_MS);
            countOn();
        }
        return { fresh: pages > 0, pauseLeft: secondsLeft() };
    }

    function answerWait(watched) {
        if (waitsFor !== watched) return;
        waitsFor = null;
        const { status, lost } = store.get();
        const asked = status?.prompt === watched.prompt && status.promptNumber === watched.number;
        if (sent !== watched || blocked || lost || !asked) {
            patch({ waits: false });
            return;
        }
        sent = null;
        patch({ waits: false, settling: false, refused: REFUSAL.CONFIRM, refusedAction: watched.action });
    }

    function isTankStuck(status) {
        const { prompt, promptNumber, tankCheck } = status;
        if (!prompt || !isTankMissing(status)) tankSince = null;
        else if (tankSince?.number !== promptNumber || (tankSince.value !== tankCheck && !tankSince.stuck)) {
            tankSince = { number: promptNumber, value: tankCheck, at: now(), stuck: false };
        } else if (now() - tankSince.at >= TANK_STUCK_MS) tankSince.stuck = true;
        return tankSince !== null && tankSince.stuck;
    }

    async function takeTankUnit() {
        try {
            patch({ tankUnit: (await readTankUnit()) === 'ml' ? TANK_UNIT.ML : TANK_UNIT.MM });
        } catch (error) {
            if (log && log.warn) log.warn(`the unit of the water tank did not read: ${error && error.message}`);
        }
    }

    async function ask(id, options) {
        try {
            return await call(transport, id, options);
        } catch (error) {
            if (log && log.warn) log.warn(`${id} threw: ${error && error.message}`);
            return { ok: false, status: null };
        }
    }

    async function takeRecord(mine) {
        const result = await ask('getMachineDescaleRecord');
        if (mine !== epoch) return;
        recordTries += 1;
        const record = result.ok ? readDescaleRecord(result.data) : null;
        if (!record && recordTries < RECORD_TRIES) return;
        recordRead = true;
        patch({ record, ended: sawSession });
    }

    const startMeetsSwitchOff = (command) => {
        const { machineState: state, substate } = store.get();
        return command?.kind === COMMAND.START && command.phase === PHASE.COOLDOWN && isFrontSwitchOff({ state, substate });
    };

    function judge(status) {
        const current = store.get();
        const age = sent ? now() - sent.at : Infinity;
        const next = {
            settling: age < REFUSED_AFTER_MS,
            refused: current.refused,
            endRefused: isEndRefused(status, current.status, current.endRefused),
            waterChanged: isWaterChanged(status, current.waterChanged),
        };
        const over = isDescaleOver(status);
        if (!next.settling) next.rinseAsked = false;
        if (over || status.step !== 0) closedAt = null;
        else if (current.status && current.status.step !== 0) closedAt = now();
        next.closing = closedAt !== null && now() - closedAt < CLOSES_WITHIN_MS;
        if (current.status && (current.status.promptNumber !== status.promptNumber
            || current.status.prompt !== status.prompt || current.status.step !== status.step)) {
            next.refused = null;
            next.rinseAllowed = false;
            next.waits = false;
            waitsFor = null;
        }
        if (current.status && current.status.tankCheck !== status.tankCheck) next.refused = null;
        if (sent?.kind === COMMAND.CONFIRM && !next.settling) {
            if (status.prompt === sent.prompt && status.promptNumber === sent.number) {
                next.refused = REFUSAL.CONFIRM;
                next.refusedAction = sent.action;
            }
            next.waits = false;
            waitsFor = null;
            sent = null;
        }
        if (over && !next.settling && !causeAtStart(status) && startMeetsSwitchOff(sent)) next.refused = REFUSAL.FRONT_SWITCH;
        if (!over) {
            sawSession = true;
            next.acidSeen = isAcidStep(status);
            recordRead = false;
            recordTries = 0;
            if (sent?.kind === COMMAND.START && !next.settling) {
                if (sent.phase === PHASE.ACID && isAfterCooldown(status) && !status.cause) next.refused = REFUSAL.COMMAND;
                sent = null;
            }
        } else if (current.owned && (sawSession || age >= START_WINDOW_MS)) {
            next.owned = false;
        }
        return next;
    }

    function isAtRestAfterCooldown(status) {
        const { machineState } = store.get();
        return isAfterCooldown(status) && machineState !== null && !isDescaleState(true, machineState);
    }

    function restsAfterCooldown(status, turn) {
        if (restsSince === null || turn <= restsSince) return false;
        if (isBeforeAcid(status)) restsSince = null;
        return isAtRestAfterCooldown(status);
    }

    function isStill(status) {
        if (isAtRestAfterCooldown(status)) stillSince ??= now();
        else stillSince = null;
        return stillSince !== null && now() - stillSince >= REFUSED_AFTER_MS;
    }

    async function read() {
        const mine = epoch;
        readsBegun += 1;
        const turn = readsBegun;
        const result = await ask('getMachineDescale');
        if (mine !== epoch) return;
        const status = result.ok ? readDescaleStatus(result.data) : null;
        if (!status) {
            lostSince ??= now();
            if (now() - lostSince >= SHORT_LOSS_MS) missEnd();
            stopCount();
            patch({ lost: true, fresh: false });
            return;
        }
        if (lostSince !== null && now() - lostSince >= SHORT_LOSS_MS) missEnd();
        lostSince = null;
        const over = isDescaleOver(status);
        const needsRecord = over && !recordRead && (!sawSession || store.get().acidSeen);
        if (needsRecord) await takeRecord(mine);
        if (mine !== epoch) return;
        if (needsRecord && !recordRead && sawSession) return;
        const next = judge(status);
        if (turn > blockedThrough) blocked = false;
        if (over) {
            stopAsked = false;
            acidAsked = false;
        }
        const { owned, cooled } = store.get();
        const here = owned && pages > 0;
        const still = isStill(status);
        const rests = restsAfterCooldown(status, turn);
        const due = here && rests && !status.cause && !stopAsked && !acidAsked;
        const waits = here && !due && (rests || still);
        patch({
            ...next, ...takePause(status), tankStuck: isTankStuck(status), status, lost: false, ended: over && sawSession, cooled: waits && (!next.settling || cooled),
        });
        if (due && !endAsked) void press({ kind: COMMAND.START, phase: PHASE.ACID });
    }

    function poll(mine) {
        if (mine !== round) return;
        const wait = new Promise((done) => {
            cancelNext = later(() => {
                cancelNext = null;
                done();
            }, READ_EVERY_MS);
        });
        void read().then(() => wait).then(() => poll(mine));
    }

    async function send(command) {
        if (command.kind === COMMAND.START) {
            return ask('postMachineDescaleStart', { body: { phase: command.phase } });
        }
        if (command.kind === COMMAND.CONFIRM) {
            return ask('postMachineDescaleCommand', {
                body: { action: command.action, promptNumber: command.promptNumber },
            });
        }
        try {
            return { ok: typeof requestIdle === 'function' && (await requestIdle()) === true };
        } catch (error) {
            if (log && log.warn) log.warn(`descale stop threw: ${error && error.message}`);
            return { ok: false };
        }
    }

    async function press(command) {
        if (command.kind === COMMAND.DONE) {
            leaveEnd();
            return store.get();
        }
        const { sending, status, waits } = store.get();
        const stops = command.kind === COMMAND.STOP;
        if ((blocked || waits) && !stops) return store.get();
        if (sending && (!stops || latest.kind === COMMAND.STOP)) return store.get();
        if (stops) stopAsked = true;
        if (command.phase === PHASE.ACID) acidAsked = true;
        const mine = epoch;
        const watched = {
            kind: command.kind, phase: command.phase ?? null, action: command.action ?? null, at: Infinity,
            prompt: status?.prompt ?? 0, number: status?.promptNumber ?? 0,
        };
        latest = watched;
        sent = watched;
        const holds = command.kind === COMMAND.CONFIRM && command.action !== ACTION.CONTINUE
            && Boolean(status) && isAnswerFirst(status);
        if (holds) waitsFor = watched;
        patch({ sending: true, settling: true, refused: null, rinseAllowed: false, waits: holds || waits });
        const result = await send(command);
        if (mine !== epoch) return store.get();
        if (result.ok) {
            blocked = true;
            blockedThrough = readsBegun;
        }
        if (waitsFor === watched) {
            if (result.ok) later(() => answerWait(watched), REFUSED_AFTER_MS);
            else {
                waitsFor = null;
                patch({ waits: false });
            }
        }
        const adopts = result.ok && (command.kind === COMMAND.START || command.action === ACTION.CONTINUE);
        const owned = store.get().owned || adopts;
        if (latest !== watched) return patch({ owned });
        if (!result.ok) {
            sent = null;
            const { status: at, cooled } = store.get();
            const acid = command.phase === PHASE.ACID && Boolean(at);
            const waits = acid ? isAfterCooldown(at) : cooled;
            const refused = startMeetsSwitchOff(command) ? REFUSAL.FRONT_SWITCH : REFUSAL.COMMAND;
            return patch({
                sending: false, settling: false, cooled: waits, refused: acid && !waits ? null : refused,
            });
        }
        const extra = command.action === ACTION.EXTRA_RINSE;
        if (extra || command.action === ACTION.CONTINUE) sent = null;
        else watched.at = now();
        const { status: latestStatus } = store.get();
        const samePrompt = latestStatus?.prompt === watched.prompt && latestStatus.promptNumber === watched.number;
        return patch({
            rinseAllowed: extra && samePrompt,
            sending: false, owned, settling: sent !== null, rinseAsked: command.phase === PHASE.RINSE,
        });
    }

    return {
        get: store.get,
        subscribe: store.subscribe,
        screen: () => descaleScreen(store.get()),

        attach() {
            if (stopMachine || !machine || typeof machine.subscribe !== 'function') return;
            const take = (state) => {
                const next = readingOf(state);
                const current = store.get();
                if (next.machineState !== current.machineState) noteState(next.machineState);
                if (next.machineState !== current.machineState || next.substate !== current.substate) patch(next);
            };
            if (typeof machine.get === 'function') take(machine.get());
            stopMachine = machine.subscribe(take);
            if (!water) return;
            const takeLevels = (state) => {
                const next = levelsOf(state);
                const { level, minimum } = store.get();
                if (next.level !== level || next.minimum !== minimum) patch(next);
            };
            takeLevels(water.get());
            stopWater = water.subscribe(takeLevels);
        },

        detach() {
            if (typeof stopMachine === 'function') stopMachine();
            stopMachine = null;
            stopWater?.();
            stopWater = null;
        },

        open() {
            pages += 1;
            if (pages === 1) poll(++round);
            if (readTankUnit) void takeTankUnit();
            let closed = false;
            return () => {
                if (closed) return;
                closed = true;
                pages -= 1;
                if (pages > 0) return;
                round += 1;
                if (cancelNext) cancelNext();
                cancelNext = null;
                stopCount();
                pauseEndsAt = null;
                tankSince = null;
                patch({ fresh: false, pauseLeft: null, tankStuck: false });
                lostSince = null;
                recordRead = false;
                recordTries = 0;
                if (store.get().ended) leaveEnd();
                else missEnd();
            };
        },

        forget() {
            epoch += 1;
            sawSession = false;
            recordRead = false;
            recordTries = 0;
            sent = null;
            latest = null;
            lostSince = null;
            closedAt = null;
            blocked = false;
            stopAsked = false;
            acidAsked = false;
            waitsFor = null;
            stopCount();
            pauseEndsAt = null;
            tankSince = null;
            const { machineState, substate, level, minimum, tankUnit } = store.get();
            restsSince = null;
            noteState(machineState);
            store.set({ ...EMPTY, machineState, substate, level, minimum, tankUnit });
        },

        press,

        asks(open) { endAsked = open; },
    };
}
