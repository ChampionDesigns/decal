export const INPUT_KIND = Object.freeze({
    NONE: 'none',
    KEY: 'key',
    POINTER: 'pointer',
});

let last = INPUT_KIND.NONE;
let watched = null;

const onKey = (event) => {
    if (event.metaKey || event.altKey || event.ctrlKey) return;
    last = INPUT_KIND.KEY;
};
const onPointer = () => { last = INPUT_KIND.POINTER; };

export function watchInput(doc = globalThis.document) {
    if (!doc || typeof doc.addEventListener !== 'function' || watched === doc) return;
    watched?.removeEventListener('keydown', onKey, true);
    watched?.removeEventListener('pointerdown', onPointer, true);
    watched = doc;
    doc.addEventListener('keydown', onKey, { capture: true, passive: true });
    doc.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
}

export function lastInput() {
    return last;
}

export function focusForEntry(target, { preventScroll = true } = {}) {
    if (!target || typeof target.focus !== 'function') return;
    target.focus({ preventScroll, focusVisible: last === INPUT_KIND.KEY });
}
