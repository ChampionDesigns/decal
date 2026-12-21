export function shownProfileName(profile, fallback = '') {
    return profile && typeof profile.title === 'string' && profile.title !== ''
        ? profile.title : fallback;
}
