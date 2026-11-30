const INPUT_KIND = Object.freeze({
    NONE: 'none',
    KEY: 'key',
    POINTER: 'pointer',
});

const INPUT_KIND_ATTRIBUTE = 'data-last-input';

const mark = (doc, kind) => {
    doc?.documentElement?.setAttribute?.(INPUT_KIND_ATTRIBUTE, kind);
};

const onKey = (event) => {
    if (event.metaKey || event.altKey || event.ctrlKey) return;
    mark(event.currentTarget, INPUT_KIND.KEY);
};

const onPointer = (event) => {
    mark(event.currentTarget, INPUT_KIND.POINTER);
};

export function watchInput(doc = globalThis.document) {
    if (!doc || typeof doc.addEventListener !== 'function') return;
    doc.addEventListener('keydown', onKey, { capture: true, passive: true });
    doc.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
}

export function focusForEntry(target, { preventScroll = true } = {}) {
    if (!target || typeof target.focus !== 'function') return;
    const kind = target.ownerDocument?.documentElement?.getAttribute?.(INPUT_KIND_ATTRIBUTE);
    target.focus({ preventScroll, focusVisible: kind === INPUT_KIND.KEY });
}
