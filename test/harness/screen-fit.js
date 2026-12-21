export const SCREEN_TAGS = Object.freeze([
    'live-screen', 'settings-screen', 'editor-screen', 'history-screen', 'selector-screen',
]);

const HOST_PROPERTIES = ['zoom', 'inline-size', 'block-size'];

export function installScreenFit(win, { computeFit, applyFit, fitProperties }) {
    const doc = win.document;
    const root = doc.documentElement;
    let host = null;
    let saved = null;
    let fitted = false;

    const findHost = () => {
        for (const screen of doc.querySelectorAll(SCREEN_TAGS.join(','))) {
            if (screen.closest('app-root')) continue;
            return screen.closest('#stage') ?? screen.parentElement;
        }
        return null;
    };

    const release = () => {
        if (host && saved) {
            for (const name of HOST_PROPERTIES) {
                const [value, priority] = saved[name];
                if (value) host.style.setProperty(name, value, priority);
                else host.style.removeProperty(name);
            }
        }
        host = null;
        saved = null;
        if (fitted) {
            if (!doc.querySelector('app-root')) {
                for (const name of fitProperties) root.style.removeProperty(name);
            }
            fitted = false;
        }
    };

    const apply = () => {
        const fit = applyFit(doc, computeFit({ width: win.innerWidth, height: win.innerHeight }));
        fitted = true;
        host.style.setProperty('zoom', String(fit.scale));
        host.style.setProperty('inline-size', `${fit.designWidth}px`);
        host.style.setProperty('block-size', `${fit.designHeight}px`);
        return fit;
    };

    const follow = () => {
        const next = findHost();
        if (next === host) return;
        release();
        if (!next) return;
        host = next;
        saved = Object.fromEntries(HOST_PROPERTIES.map((name) => [
            name, [host.style.getPropertyValue(name), host.style.getPropertyPriority(name)],
        ]));
        apply();
    };

    const observer = new win.MutationObserver(follow);
    observer.observe(doc.documentElement, { childList: true, subtree: true });
    const resize = () => { if (host) apply(); };
    win.addEventListener('resize', resize);
    follow();

    return {
        current: () => (host ? { host, scale: parseFloat(host.style.zoom) } : null),
        scale: () => (host ? parseFloat(host.style.zoom) : 1),
        stop: () => {
            observer.disconnect();
            win.removeEventListener('resize', resize);
            release();
        },
    };
}
