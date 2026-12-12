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
