import { shotRanOnDe1Machine, shotTargetWeight } from './puck-fit.js';
import { profileTotals } from './profile-totals.js';
import { shotRanAsDe1 } from './de1-emulation.js';
import { machineClassFromModel } from './firmware-image.js';
import { stepShaperReportOf } from './step-shaper-key.js';

export const STOP_REASON = Object.freeze({
    TARGET_WEIGHT: 'targetWeight',
    TARGET_VOLUME: 'targetVolume',
    PROFILE_ENDED: 'profileEnded',
    UNKNOWN: 'unknown',
});

export const STOP_HIT_SHARE = 0.93;
export const STOP_TIME_SHARE = 0.95;

const MACHINE_ENDED = 'machineEnded';

const number = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

function reached(value, target, share) {
    const got = number(value);
    const want = number(target);
    return got !== null && want !== null && want > 0 && got >= want * share;
}

export function shotStopReason(reason, {
    machineHasAutonomousSAW = false,
    scaleConnected = false,
    weight = null,
    targetWeight = 0,
    volume = null,
    targetVolume = 0,
    seconds = null,
    profileSeconds = 0,
} = {}) {
    const known = typeof reason === 'string' && reason !== '';
    if (known && reason !== MACHINE_ENDED) return reason;
    if (reached(seconds, profileSeconds, STOP_TIME_SHARE)) return STOP_REASON.PROFILE_ENDED;
    const weightTarget = scaleConnected === true && (number(targetWeight) ?? 0) > 0;
    if (known) {
        if (machineHasAutonomousSAW !== true || !weightTarget) return STOP_REASON.PROFILE_ENDED;
        if (number(weight) === null) return STOP_REASON.UNKNOWN;
        return reached(weight, targetWeight, STOP_HIT_SHARE) ? STOP_REASON.TARGET_WEIGHT : STOP_REASON.PROFILE_ENDED;
    }
    if (weightTarget && reached(weight, targetWeight, STOP_HIT_SHARE)) return STOP_REASON.TARGET_WEIGHT;
    if (!weightTarget && reached(volume, targetVolume, STOP_HIT_SHARE)) return STOP_REASON.TARGET_VOLUME;
    return STOP_REASON.UNKNOWN;
}

const STOP_TEXT = Object.freeze({
    [STOP_REASON.TARGET_WEIGHT]: 'Stopped at target weight',
    [STOP_REASON.TARGET_VOLUME]: 'Stopped at target volume',
    [STOP_REASON.PROFILE_ENDED]: 'Profile ended',
    appStop: 'Stopped by hand',
    apiStop: 'Stopped by hand',
    error: 'Stopped by a machine error',
});

const MACHINE_CLASSES = Object.freeze(['de1', 'bengle']);

function shotMachineClass(shot) {
    const machine = shot.workflow && typeof shot.workflow === 'object' ? shot.workflow.machine : null;
    const report = machine ? stepShaperReportOf(machine) : null;
    const bengle = shotRanAsDe1(shot)
        || machine?.de1Emulation === true
        || (Boolean(report) && typeof report === 'object')
        || machineClassFromModel(machine?.model) === 'bengle';
    const de1 = shotRanOnDe1Machine(shot);
    if (bengle === de1) return null;
    return bengle ? 'bengle' : 'de1';
}

export function shotStopText(shot, derivation, machineClass) {
    const recorded = shot && typeof shot === 'object' ? shot.stopReason : null;
    if (typeof recorded !== 'string' || recorded === '') return null;
    const read = derivation && derivation.ok === true ? derivation : null;
    if (recorded === MACHINE_ENDED
        && (!read || !MACHINE_CLASSES.includes(machineClass) || shotMachineClass(shot) !== machineClass)) return null;
    const scalars = read ? read.scalars : null;
    const profile = shot.workflow && typeof shot.workflow === 'object' ? shot.workflow.profile : null;
    const reason = shotStopReason(recorded, {
        machineHasAutonomousSAW: machineClass === 'bengle',
        scaleConnected: read ? read.availability?.scale === true : false,
        weight: scalars && scalars.yieldSource === 'observed' ? scalars.yield : null,
        targetWeight: shotTargetWeight(shot) ?? 0,
        volume: read ? read.phases?.total?.volume ?? null : null,
        targetVolume: profile ? Number(profile.target_volume) || 0 : 0,
        seconds: scalars ? scalars.durationSeconds : null,
        profileSeconds: profile ? profileTotals(profile).maxSeconds ?? 0 : 0,
    });
    return Object.hasOwn(STOP_TEXT, reason) ? STOP_TEXT[reason] : null;
}
