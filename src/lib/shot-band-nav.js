const LOCKED = Object.freeze({ older: false, newer: false });

export function clampShotIndex(index, rows) {
    const count = Number.isInteger(rows) && rows > 0 ? rows : 0;
    const at = Number.isInteger(index) ? index : 0;
    return Math.min(Math.max(at, 0), Math.max(count - 1, 0));
}

export function shotBandReach({ index = 0, rows = 0, pending = false, running = false } = {}) {
    if (running) return LOCKED;
    const count = Number.isInteger(rows) && rows > 0 ? rows : 0;
    const at = clampShotIndex(index, count);
    if (pending && index === 0) return Object.freeze({ older: count > 0, newer: false });
    return Object.freeze({ older: count > 0 && at < count - 1, newer: count > 0 && at > 0 });
}

export function followShotIndex({ index = 0, shownId = null, ids = [] } = {}) {
    if (!Number.isInteger(index) || index <= 0) return 0;
    if (typeof shownId !== 'string' || shownId === '') return index;
    const list = Array.isArray(ids) ? ids : [];
    if (list[index] === shownId) return index;
    const found = list.indexOf(shownId);
    return found >= 0 ? found : index;
}
