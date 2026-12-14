export function visibilityResume(win) {
    const doc = win && win.document;
    if (!doc || typeof doc.addEventListener !== 'function') return null;
    return (resume) => {
        const onChange = () => {
            if (doc.visibilityState === 'visible') resume();
        };
        doc.addEventListener('visibilitychange', onChange);
        return () => doc.removeEventListener('visibilitychange', onChange);
    };
}

export function storageChanges(win) {
    if (!win || typeof win.addEventListener !== 'function') return null;
    return (changed) => {
        const onStorage = (event) => {
            if (typeof event?.key === 'string' || event?.key === null) changed(event.key);
        };
        win.addEventListener('storage', onStorage);
        return () => win.removeEventListener('storage', onStorage);
    };
}
