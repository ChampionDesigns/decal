export const STEP_SHAPER_KEY = 'step_shaper';
export const OLD_STEP_SHAPER_KEY = 'native_shaping';
export const STEP_SHAPER_REPORT_KEY = 'stepShaper';
export const OLD_STEP_SHAPER_REPORT_KEY = 'nativeShaping';

const BOTH_KEYS = Object.freeze([STEP_SHAPER_KEY, OLD_STEP_SHAPER_KEY]);

const isBody = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function newElseOld(body, key, oldKey) {
    if (!isBody(body)) return undefined;
    if (Object.hasOwn(body, key)) return body[key];
    return body[oldKey];
}

export function stepShaperBlockOf(profile) {
    return newElseOld(profile, STEP_SHAPER_KEY, OLD_STEP_SHAPER_KEY);
}

export function stepShaperReportOf(machine) {
    return newElseOld(machine, STEP_SHAPER_REPORT_KEY, OLD_STEP_SHAPER_REPORT_KEY);
}

export function withStepShaperBlock(profile, block) {
    const next = { ...profile };
    for (const key of BOTH_KEYS) delete next[key];
    if (block === null || block === undefined) return next;
    for (const key of BOTH_KEYS) next[key] = block;
    return next;
}

function sameValue(a, b) {
    if (Object.is(a, b)) return true;
    if (Array.isArray(a) || Array.isArray(b)) {
        if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
        return a.every((item, i) => sameValue(item, b[i]));
    }
    if (!isBody(a) || !isBody(b)) return false;
    const keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

function withoutStepShaperBlock(profile) {
    const rest = { ...profile };
    for (const key of BOTH_KEYS) delete rest[key];
    return rest;
}

export function sameProfileBody(a, b) {
    if (!isBody(a) || !isBody(b)) return sameValue(a, b);
    return sameValue(stepShaperBlockOf(a), stepShaperBlockOf(b))
        && sameValue(withoutStepShaperBlock(a), withoutStepShaperBlock(b));
}
