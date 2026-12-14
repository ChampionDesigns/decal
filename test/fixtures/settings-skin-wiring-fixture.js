export let ready;

if (typeof window !== 'undefined') {

const [
    { createAppBoot },
    { settingsModelFor, settingsBespokeFor },
    { createMemoryBackend },
    { LAYERS, STORAGE_PREFIX },
    { MANAGE_TOKEN_KEY },
    { MANAGE_PROBE_PLUGIN_ID },
    { reaBaseUrl },
] = await Promise.all([
    import('../../src/lib/app-boot.js'),
    import('../../src/screens/settings-model.js'),
    import('../../src/lib/storage-backends.js'),
    import('../../src/lib/storage-routes.js'),
    import('../../src/stores/manage-access.js'),
    import('../../src/stores/plugins-store.js'),
    import('../../src/data/rea-transport.js'),
]);

const PROBE = `POST /api/v1/plugins/${encodeURIComponent(MANAGE_PROBE_PLUGIN_ID)}/disable`;
const GUARDED = [
    /^POST \/api\/v1\/plugins\/[^/]+\/(enable|disable|settings)$/,
    /^PUT \/api\/v1\/webui\/skins\/default$/,
    /^POST \/api\/v1\/webui\/skins\/update$/,
    /^DELETE \/api\/v1\/webui\/skins\/[^/]+$/,
    /^POST \/api\/v1\/webui\/server\/(start|stop)$/,
];

const answer = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => JSON.stringify(body ?? null),
    json: async () => body ?? null,
});

const createSocket = () => ({
    addEventListener() {}, removeEventListener() {}, close() {}, send() {},
});

let current = null;

function serverFor(token) {
    const app = {
        token,
        chosen: 'decal',
        serving: 'decal',
        trusted: true,
        skins: [
            { id: 'decal', name: 'Decal', version: '0.1.0', isBundled: false },
            { id: 'other', name: 'Other', version: '1.0.0', isBundled: false },
        ],
    };
    const calls = [];
    const fetchImpl = async (url, options = {}) => {
        const method = options.method ?? 'GET';
        const path = String(url).replace(/^https?:\/\/[^/]+/, '');
        const key = `${method} ${path}`;
        const auth = options.headers?.Authorization ?? null;
        calls.push({ key, auth });
        if (key === 'GET /api/v1/plugins') return answer(200, []);
        if (key === 'GET /api/v1/webui/skins') return answer(200, app.skins);
        if (key === 'GET /api/v1/webui/skins/default') return answer(200, { id: app.chosen });
        if (GUARDED.some((route) => route.test(key))) {
            if (!app.trusted) return answer(403, { error: 'Extension management is not allowed from this browser origin' });
            const found = typeof auth === 'string' ? /^Bearer\s+(\S+)$/.exec(auth) : null;
            if (!found) return answer(401, { error: 'Missing or malformed bearer token' });
            if (found[1] !== app.token) return answer(401, { error: 'Invalid token' });
            if (key === PROBE) return answer(404, { error: 'Plugin not found' });
            if (key === 'PUT /api/v1/webui/skins/default') {
                app.chosen = JSON.parse(options.body).skinId;
                return answer(200, { success: true, skinId: app.chosen });
            }
            if (key === 'POST /api/v1/webui/server/stop') {
                app.serving = null;
                app.trusted = false;
            }
            if (key === 'POST /api/v1/webui/server/start') app.serving = app.chosen;
            return answer(200, { message: 'ok' });
        }
        return answer(503, { error: 'not part of this case' });
    };
    return { app, calls, fetchImpl };
}

globalThis.__sw = {
    async start({ token = null, saved = token } = {}) {
        current?.boot?.destroy?.();
        const server = serverFor(token);
        const local = createMemoryBackend();
        const location = { hostname: '127.0.0.1', protocol: 'http:' };
        const host = new URL(reaBaseUrl(location)).origin;
        if (saved !== null) local.set(`${STORAGE_PREFIX}${MANAGE_TOKEN_KEY}`, { token: saved, host });
        const boot = createAppBoot({
            fetch: server.fetchImpl,
            createSocket,
            location,
            backends: { [LAYERS.local]: local },
        });
        const model = settingsModelFor(boot);
        const bespoke = settingsBespokeFor(boot);
        current = { boot, model, bespoke, server };
        await bespoke.plugins.load();
        await bespoke.skins.load();
        return {
            model: model !== null,
            sharesPlugins: bespoke.plugins === boot.plugins,
            canManage: bespoke.skins.canManage,
        };
    },

    async switchTo(id) {
        const done = await current.bespoke.skins.switchTo(id);
        const { app } = current.server;
        return { done, chosen: app.chosen, serving: app.serving, trusted: app.trusted, pending: current.bespoke.skins.get().pending };
    },

    calls: () => current.server.calls.map((call) => ({ ...call })),
};

ready = Promise.resolve(true);

}
