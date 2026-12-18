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

function stepShaperKeysOf(profile) {
    if (!isBody(profile)) return BOTH_KEYS;
    const held = BOTH_KEYS.filter((key) => Object.hasOwn(profile, key));
    return held.length ? Object.freeze(held) : BOTH_KEYS;
}

export function withStepShaperBlock(profile, block) {
    const keys = stepShaperKeysOf(profile);
    const next = { ...profile };
    for (const key of BOTH_KEYS) delete next[key];
    if (block === null || block === undefined) return next;
    for (const key of keys) next[key] = block;
    return next;
}
