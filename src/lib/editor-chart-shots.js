import { holdsActiveRecipe } from '../stores/profile-library-store.js';
import { shotInstantMs } from '../data/rea-shot-record.js';

export const PROFILE_SCAN_PAGE = 100;
export const PROFILE_SCAN_PAGES = 2;

const isBody = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function plainTitle(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function shotProfileTitle(summary) {
    return plainTitle(summary?.workflow?.profile?.title);
}

export function profileTitleOf(profile) {
    return plainTitle(profile?.title);
}

export function shotMadeWith(summary, title) {
    const wanted = plainTitle(title);
    return wanted !== '' && shotProfileTitle(summary) === wanted;
}

export function newestShotOf(items, title) {
    const list = Array.isArray(items) ? items : [];
    let best = null;
    let bestAt = -Infinity;
    for (const item of list) {
        if (!isBody(item) || typeof item.id !== 'string' || item.id === '') continue;
        if (!shotMadeWith(item, title)) continue;
        const at = shotInstantMs(item) ?? -Infinity;
        if (best === null || at > bestAt) {
            best = item;
            bestAt = at;
        }
    }
    return best;
}

export function shotDiffersFromOpen(shotProfile, openProfile) {
    if (!isBody(shotProfile)) return false;
    if (!isBody(openProfile)) return true;
    return !holdsActiveRecipe({ profile: openProfile }, shotProfile);
}
