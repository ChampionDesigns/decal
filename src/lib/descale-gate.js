import { hasReading } from '../data/reading.js';

export const DESCALE_STEAM_MAX_C = 60;

export function steamCoolEnoughToDescale(steamTemperature) {
    return hasReading(steamTemperature) && steamTemperature <= DESCALE_STEAM_MAX_C;
}
