export function discardLine(count) {
    const n = Number.isFinite(count) ? count : 0;
    return n === 1
        ? { text: '{count} change will be lost.', params: { count: n } }
        : { text: '{count} changes will be lost.', params: { count: n } };
}
