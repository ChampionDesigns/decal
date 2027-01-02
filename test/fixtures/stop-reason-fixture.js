/**
 * stop-reason-fixture: a boot over a scripted server whose stored shots carry each kind
 * of recorded stop reason, for the Live foot and the History data page.
 */

export let ready;

if (typeof HTMLElement !== 'undefined') {

const { createAppBoot } = await import('../../src/lib/app-boot.js');
await import('../../src/screens/live-screen.js');
await import('../../src/screens/history-screen.js');

const PROFILE = {
    version: '2',
    title: 'Stop fixture',
    notes: '',
    author: 'Decal fixture',
    beverage_type: 'espresso',
    steps: [{
        name: 'pour', pump: 'pressure', transition: 'fast', exit: null,
        volume: 0, seconds: 30, weight: 0, temperature: 92,
        sensor: 'coffee', pressure: 9, flow: 0, limiter: null,
    }],
    tank_temperature: 0,
    target_weight: 36,
    target_volume: 0,
    target_volume_count_start: 0,
};

const WORKFLOW = {
    id: 'wf-stop',
    name: 'Stop fixture',
    description: '',
    profile: PROFILE,
    context: { targetYield: 40, targetDoseWeight: 18, grinderSetting: '5.00' },
    steamSettings: { targetTemperature: 155, duration: 45, flow: 2.1, stopAtTemperature: 0 },
    hotWaterData: { targetTemperature: 98, volume: 240, duration: 30 },
    rinseData: { targetTemperature: 90, flow: 4, duration: 5 },
};

const sample = (index) => ({
    machine: {
        timestamp: new Date(Date.UTC(2026, 8, 9, 8, 0, index)).toISOString(),
        state: { state: 'espresso', substate: 'pouring' },
        flow: 2.1,
        pressure: 6 + index * 0.1,
        targetFlow: 2.4,
        targetPressure: 6,
        mixTemperature: 92,
        groupTemperature: 92,
        targetMixTemperature: 92,
        targetGroupTemperature: 92,
        profileFrame: 0,
        steamTemperature: 150,
        weight: index * 2,
        weightFlow: 1.9,
    },
    scale: { weight: index * 2, weightFlow: 1.9 },
    volume: index * 2,
});

const MACHINES = Object.freeze({
    de1: Object.freeze({ provenanceStatus: 'captured', model: 'DE1Pro' }),
    bengle: Object.freeze({ provenanceStatus: 'captured', model: 'Bengle' }),
});

const MEASUREMENTS = Array.from({ length: 12 }, (unused, index) => sample(index));
const FULL_LENGTH = MEASUREMENTS.map((entry, index) => ({
    ...entry,
    machine: { ...entry.machine, timestamp: new Date(Date.UTC(2026, 8, 9, 8, 0, index * 3)).toISOString() },
}));
const WEIGHTLESS = MEASUREMENTS.map((entry) => ({ ...entry, scale: { weight: 0, weightFlow: 0 } }));

const shot = (id, stopReason) => {
    const record = {
        id,
        workflow: WORKFLOW,
        annotations: { actualDoseWeight: 18 },
    };
    if (stopReason !== undefined) record.stopReason = stopReason;
    return record;
};

const SHOTS = Object.freeze({
    weight: shot('shot-weight', 'targetWeight'),
    hand: shot('shot-hand', 'appStop'),
    ended: shot('shot-ended', 'machineEnded'),
    full: shot('shot-full', 'machineEnded'),
    weightless: shot('shot-weightless', 'machineEnded'),
    none: shot('shot-none'),
    unknown: shot('shot-unknown', 'aNewReason'),
});

const SAMPLES = Object.freeze({
    [SHOTS.full.id]: FULL_LENGTH,
    [SHOTS.weightless.id]: WEIGHTLESS,
});

let stored = Object.values(SHOTS);
let capabilities = [];

const json = (body, status = 200) => new Response(
    body === undefined ? '' : JSON.stringify(body),
    { status, headers: { 'content-type': 'application/json' } },
);

const scriptedFetch = async (input, init = {}) => {
    const href = typeof input === 'string' ? input : input.url;
    const url = new URL(href, globalThis.location.href);
    const method = (init.method || 'GET').toUpperCase();
    if (/^\/api\/v1\/store\/decal\//.test(url.pathname)) {
        return method === 'GET' ? json(null) : json({ ok: true });
    }
    if (method === 'GET' && url.pathname === '/api/v1/machine/capabilities') return json({ capabilities });
    if (method === 'GET' && url.pathname === '/api/v1/profiles') return json([]);
    if (method === 'GET' && url.pathname === '/api/v1/workflow') return json(WORKFLOW);
    if (method === 'GET' && url.pathname === '/api/v1/settings') return json({ stopHotWaterAtWeight: false });
    if (method === 'GET' && url.pathname === '/api/v1/plugins') return json([]);
    if (method === 'GET' && url.pathname === '/api/v1/shots') {
        return json({ items: stored, total: stored.length, limit: 20, offset: 0 });
    }
    const shotMatch = /^\/api\/v1\/shots\/(.+)$/.exec(url.pathname);
    if (method === 'GET' && shotMatch) {
        const found = stored.find((s) => s.id === decodeURIComponent(shotMatch[1]));
        return found ? json({ ...found, measurements: SAMPLES[found.id] ?? MEASUREMENTS }) : json({ error: 'Shot not found' }, 404);
    }
    return json({ error: 'no recording' }, 503);
};

const createSocket = () => ({
    addEventListener() {}, removeEventListener() {}, send() {}, close() {},
    readyState: 3,
});

const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });

let boot = null;
let screen = null;

const squash = (text) => String(text ?? '').replace(/\s+/g, ' ').trim();

const boxOf = (node) => {
    if (!node) return null;
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
};

const lineOf = (node, frame) => (node ? {
    text: squash(node.textContent),
    box: boxOf(node),
    frame: boxOf(frame),
    clipped: node.scrollWidth > node.clientWidth + 1,
    viewport: { width: window.innerWidth, height: window.innerHeight },
} : null);

const api = {
    async mount({ first = 'weight', machineClass = 'de1', madeOn = machineClass, late = false } = {}) {
        const order = [SHOTS[first], ...Object.values(SHOTS).filter((s) => s !== SHOTS[first])];
        stored = order.map((record, index) => ({
            ...record,
            workflow: { ...record.workflow, machine: MACHINES[madeOn] },
            timestamp: `2026-09-09T08:${String(50 - index * 5).padStart(2, '0')}:00.000`,
        }));
        capabilities = machineClass === 'bengle' ? ['cupWarmer'] : [];
        boot = createAppBoot({
            fetch: scriptedFetch,
            createSocket,
            location: { hostname: '127.0.0.1', protocol: 'http:', port: '8080' },
        });
        if (!late) await boot.capabilities.load();
        await boot.shotHistory.readPage({ limit: 20, offset: 0 });
        await boot.shotHistory.loadShot(stored[0].id);
        await boot.workflow.load();
        return { shots: boot.shotHistory.get().items.length, machineClass: boot.capabilities.machineClass() };
    },

    async show(which) {
        const stage = document.getElementById('stage');
        stage.replaceChildren();
        screen = document.createElement(which === 'live' ? 'live-screen' : 'history-screen');
        screen.boot = boot;
        if (which === 'history') screen.page = 'data';
        stage.appendChild(screen);
        await screen.updateComplete;
        await sleep(120);
        await screen.updateComplete;
        return which;
    },

    async pick(slot, id) {
        const data = screen.shadowRoot.querySelector('history-data-page');
        data.dispatchEvent(new CustomEvent('shot-change', {
            detail: { slot, value: id }, bubbles: true, composed: true,
        }));
        await sleep(120);
        await screen.updateComplete;
        await data.updateComplete;
        return id;
    },

    async answerCapabilities() {
        await boot.capabilities.load();
        await sleep(120);
        await screen.updateComplete;
        await screen.shadowRoot.querySelector('history-data-page')?.updateComplete;
        return boot.capabilities.machineClass();
    },

    liveStop() {
        const root = screen.shadowRoot;
        return lineOf(root.getElementById('shot-stop'), root.querySelector('.foot-shot'));
    },

    liveShot() {
        return screen.shotId ?? '';
    },

    historyStop(slot) {
        const data = screen.shadowRoot.querySelector('history-data-page');
        const root = data?.shadowRoot;
        if (!root) return null;
        return lineOf(root.getElementById(`stop-${slot}`), root.getElementById(`phase-${slot}`));
    },

    historyShot(slot) {
        const data = screen.shadowRoot.querySelector('history-data-page');
        return squash(data?.shadowRoot?.getElementById(`shot-${slot}`)?.textContent);
    },
};

window.__stop = api;
ready = Promise.resolve(true);

}
