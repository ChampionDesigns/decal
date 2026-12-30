/**
 * The longest steam time, and the write that puts a machine back inside it.
 */

import { limitsFor } from './machine-limits.js';

const BAND = limitsFor(null).steamDuration;

export const STEAM_TIME_MAX = BAND.max;

/** The stored key for the steam time to come back to after a stop on milk temperature. */
export const STEAM_TIME_KEY = 'steamDurationWhenTimed';

function isSteamTime(value) {
    return typeof value === 'number' && value >= BAND.min && value <= BAND.max;
}

/** What a served document needs, or null: the duration to write and the time to keep. */
export function steamTimeRepair(targets) {
    const duration = targets?.steamDuration;
    if (typeof duration !== 'number') return null;
    const milk = targets.milkStopTemp > 0;
    if (milk ? duration >= STEAM_TIME_MAX : duration > 0) return null;
    return Object.freeze({
        write: STEAM_TIME_MAX,
        remember: isSteamTime(duration) ? duration : null,
    });
}
