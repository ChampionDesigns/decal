import { MACHINE_STATE } from '../data/machine-state.js';
import { isShotRunning } from '../stores/feed-readers.js';

export const SCALE_SILENT_MS = 1000;

const SHOWN_IN = new Set([MACHINE_STATE.IDLE, MACHINE_STATE.SCHED_IDLE, MACHINE_STATE.ESPRESSO]);

const hasTarget = (weight) => typeof weight === 'number' && weight > 0;

export const initialScaleSilence = () => Object.freeze({ since: null, silent: false });

export const initialShotScale = () => Object.freeze({
    shotId: null, target: null, lost: false, stale: false, tareUnconfirmed: false,
});

export function scaleSilenceAfter(held, { frame, machineState }) {
    if (frame?.stale !== true || machineState === MACHINE_STATE.BOOTING) return initialScaleSilence();
    const at = Date.parse(frame.timestamp);
    const since = held.since ?? at;
    return Object.freeze({ since, silent: at - since > SCALE_SILENT_MS });
}

export function shotScaleAfter(held, reading, drinkWeight) {
    if (!reading || reading.ok !== true) return held;
    if (reading.decision?.reason === 'tareUnconfirmed') {
        return Object.freeze({ ...held, lost: false, stale: false, tareUnconfirmed: true });
    }
    if (!isShotRunning(reading)) {
        return held.lost || held.stale ? Object.freeze({ ...held, lost: false, stale: false }) : held;
    }
    const shot = held.shotId === reading.shotId
        ? held : { ...initialShotScale(), shotId: reading.shotId };
    return Object.freeze({ ...shot, target: shot.target ?? drinkWeight, lost: reading.scaleLost === true });
}

export function shotScaleAfterFrame(held, reading, frame) {
    return frame?.stale === true && !held.stale && isShotRunning(reading)
        ? Object.freeze({ ...held, stale: true }) : held;
}

export function showsScaleSilent({ silence, shot, machineStops, machineState, drinkWeight }) {
    if (machineStops ? shot.stale : shot.lost) return hasTarget(shot.target);
    return silence.silent && SHOWN_IN.has(machineState) && hasTarget(drinkWeight);
}
