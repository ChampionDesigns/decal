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
