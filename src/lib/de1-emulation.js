export const DE1_EMULATION_KEY = 'de1_emulation';

export function de1EmulationOf(profile) {
    return Boolean(profile) && profile[DE1_EMULATION_KEY] === true;
}

export function withoutDe1Emulation(profile) {
    if (!profile || typeof profile !== 'object' || !Object.hasOwn(profile, DE1_EMULATION_KEY)) return profile;
    const rest = { ...profile };
    delete rest[DE1_EMULATION_KEY];
    return rest;
}

export const DE1_EMULATION_PREFIX = 'B-DE1 · ';

export const DE1_EMULATION_SHOT_KEY = 'de1Emulation';

export function shotRanAsDe1(shot) {
    return Boolean(shot) && typeof shot === 'object' && shot[DE1_EMULATION_SHOT_KEY] === true;
}

export function de1EmulationName(title, emulated) {
    if (typeof title !== 'string' || title === '') return title;
    if (emulated !== true || title.startsWith(DE1_EMULATION_PREFIX)) return title;
    return `${DE1_EMULATION_PREFIX}${title}`;
}
