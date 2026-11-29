/**
 * The words on a page header's commit button, from what a press of it does.
 */

export const COMMIT_WORD = Object.freeze({
    SAVE: 'Save',
    SAVE_COUNT: 'Save ({count})',
    SAVE_AND_CLOSE: 'Save and close',
    SAVE_AND_CLOSE_COUNT: 'Save and close ({count})',
    DONE: 'Done',
});

export const SAVED_IMMEDIATELY_NOTE = 'Saved immediately.';

export const SETTINGS_COMMIT = Object.freeze({ closes: true, done: false });

export function commitCountOf(changeCount) {
    const n = Number(changeCount);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

export function commitWordOf({ changeCount = 0, closes = false, done = false } = {}) {
    const count = commitCountOf(changeCount);
    const word = (key, params = null) => Object.freeze({ key, params, count });
    if (count === 0 && done) return word(COMMIT_WORD.DONE);
    if (closes) {
        return count > 0
            ? word(COMMIT_WORD.SAVE_AND_CLOSE_COUNT, { count })
            : word(COMMIT_WORD.SAVE_AND_CLOSE);
    }
    return count > 0 ? word(COMMIT_WORD.SAVE_COUNT, { count }) : word(COMMIT_WORD.SAVE);
}
