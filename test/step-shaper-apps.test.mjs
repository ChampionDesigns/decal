import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { FAVOURITES_KEY, FAVOURITES_SEEDED_KEY } from '../src/lib/profile-rules.js';
import { SAVE_STATUS } from '../src/stores/profile-editor-store.js';
import { changeCountOf } from '../src/lib/editor-commit.js';
import { stepShaperBlockOf, withStepShaperBlock } from '../src/lib/step-shaper-key.js';

const LOCATION = { hostname: '127.0.0.1', protocol: 'http:' };

const BLOCK = Object.freeze({
    version: 2,
    pump_curve: [
        { pressure: 1, flow: 20 }, { pressure: 3, flow: 12 }, { pressure: 6, flow: 6 },
        { pressure: 9, flow: 5 }, { pressure: 12, flow: 4 },
    ],
    flow_tau: 0.5,
    flow_mode: 'both',
    pressure_tau: 0,
    pressure_mode: 'both',
    pressure_filter_tau: 0,
    pressure_ramp_tau: 1,
    flow_ramp_tau: 0,
});

const EDITED = Object.freeze({ ...BLOCK, flow_tau: 1.5, pressure_mode: 'rise' });

const APPS = Object.freeze({
    older: Object.freeze({
        storeKey: 'native_shaping',
        read: (profile) => profile.native_shaping,
    }),
    current: Object.freeze({
        storeKey: 'step_shaper',
        read: (profile) => (Object.hasOwn(profile, 'step_shaper') ? profile.step_shaper : profile.native_shaping),
    }),
});

function stored(app, profile) {
    const { step_shaper: _a, native_shaping: _b, ...rest } = profile;
    const block = app.read(profile);
    return block === undefined ? rest : { ...rest, [app.storeKey]: structuredClone(block) };
}

const recipe = (extra = {}) => ({
    version: '2',
    title: 'Shaped',
    author: 'Decal',
    notes: '',
    beverage_type: 'espresso',
    steps: [{
        name: 'pour',
        pump: 'pressure',
        transition: 'fast',
        exit: { type: 'pressure', condition: 'over', value: 6 },
        pressure: 9,
        temperature: 93,
        seconds: 30,
    }],
    target_volume: 0,
    target_weight: 36,
    target_volume_count_start: 0,
    tank_temperature: 0,
    ...extra,
});

const record = (id, profile) => ({
    id,
    profile,
    metadataHash: `meta-${id}`,
    compoundHash: `compound-${id}`,
    parentId: null,
    visibility: 'visible',
    isDefault: false,
    createdAt: '2026-11-20T10:00:00.000Z',
    updatedAt: '2026-11-20T10:00:00.000Z',
    metadata: null,
});

function appServer(app, profile) {
    const held = new Map([['open-1', record('open-1', stored(app, profile))]]);
    const posts = [];
    const workflowPuts = [];
    let serial = 0;
    let workflowProfile = null;
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status, headers: { 'content-type': 'application/json' },
    });
    const impl = async (url, options = {}) => {
        const target = new URL(url);
        const method = (options.method ?? 'GET').toUpperCase();
        if (target.pathname === '/api/v1/profiles' && method === 'POST') {
            const body = JSON.parse(options.body);
            posts.push(body);
            serial += 1;
            const made = { ...record(`new-${serial}`, stored(app, body.profile)), parentId: body.parentId ?? null };
            held.set(made.id, made);
            return json(made, 201);
        }
        if (target.pathname === '/api/v1/profiles' && method === 'GET') return json([...held.values()]);
        if (target.pathname === '/api/v1/machine/profile' && method === 'POST') return new Response(null, { status: 200 });
        if (target.pathname === '/api/v1/workflow' && method === 'GET') return json({ profile: workflowProfile, context: null });
        if (target.pathname === '/api/v1/workflow' && method === 'PUT') {
            const body = JSON.parse(options.body);
            workflowPuts.push(body);
            if (body.profile) workflowProfile = stored(app, body.profile);
            return json({ profile: workflowProfile, context: body.context ?? null });
        }
        return json({ error: 'no recording' }, 503);
    };
    impl.posts = posts;
    impl.workflowPuts = workflowPuts;
    impl.held = held;
    impl.workflowProfile = () => workflowProfile;
    return impl;
}

const fakeSocket = () => (url) => ({
    url, addEventListener() {}, removeEventListener() {}, send() {}, close() {},
});

async function settle(times = 8) {
    for (let round = 0; round < times; round += 1) {
        await new Promise((done) => { setImmediate(done); });
    }
}

async function withApp(app, profile, fn) {
    const server = appServer(app, profile);
    const boot = createAppBoot({
        fetch: server,
        createSocket: fakeSocket(),
        location: LOCATION,
        importModule: async () => ({}),
        wait: async () => {},
        backends: {
            [LAYERS.kv]: createMemoryBackend({ [FAVOURITES_KEY]: { 0: 'open-1' }, [FAVOURITES_SEEDED_KEY]: true }),
        },
    });
    await boot.library.load();
    boot.profileEditor.open(boot.library.recordFor('open-1'));
    try {
        await fn({ boot, server });
    } finally {
        boot.library.stop();
    }
}

async function save(boot, server, draft) {
    const change = changeCountOf(draft, boot.profileEditor.get().record.profile);
    const state = await boot.profileEditor.saveAsNewVersion(draft);
    assert.equal(state.save, SAVE_STATUS.SAVED);
    await settle();
    return { change, sent: server.posts.at(-1), saved: server.held.get(state.record.id) };
}

for (const [name, app] of Object.entries(APPS)) {
    const other = app.storeKey === 'step_shaper' ? 'native_shaping' : 'step_shaper';

    describe(`the Step Shaper block on the ${name} app`, () => {
        test('the record from the app carries the block under the key of the app', async () => {
            await withApp(app, recipe({ native_shaping: BLOCK }), async ({ boot }) => {
                const open = boot.profileEditor.get().record.profile;
                assert.deepEqual(open[app.storeKey], BLOCK);
                assert.equal(Object.hasOwn(open, other), false);
                assert.deepEqual(stepShaperBlockOf(open), BLOCK);
            });
        });

        test('a save of another edit sends the key that the app reads, and the block survives', async () => {
            await withApp(app, recipe({ native_shaping: BLOCK }), async ({ boot, server }) => {
                const open = boot.profileEditor.get().record.profile;
                const { change, sent, saved } = await save(boot, server, { ...open, target_weight: 40 });
                assert.deepEqual(change.fields, ['target_weight']);
                assert.deepEqual(sent.profile.step_shaper, BLOCK);
                assert.deepEqual(sent.profile.native_shaping, BLOCK);
                assert.deepEqual(app.read(sent.profile), BLOCK);
                assert.deepEqual(saved.profile[app.storeKey], BLOCK);
                assert.deepEqual(app.read(server.workflowPuts.at(-1).profile), BLOCK);
                assert.deepEqual(server.workflowProfile()[app.storeKey], BLOCK);
            });
        });

        test('a block edit is one change, and the app stores the edited block', async () => {
            await withApp(app, recipe({ native_shaping: BLOCK }), async ({ boot, server }) => {
                const open = boot.profileEditor.get().record.profile;
                const draft = withStepShaperBlock(open, EDITED);
                const { change, sent, saved } = await save(boot, server, draft);
                assert.deepEqual(change.fields, ['step_shaper']);
                assert.deepEqual(sent.profile.step_shaper, EDITED);
                assert.deepEqual(sent.profile.native_shaping, EDITED);
                assert.deepEqual(app.read(sent.profile), EDITED);
                assert.deepEqual(saved.profile[app.storeKey], EDITED);
                assert.deepEqual(app.read(server.workflowPuts.at(-1).profile), EDITED);
            });
        });

        test('a block added to a profile with no block is stored by the app', async () => {
            await withApp(app, recipe(), async ({ boot, server }) => {
                const open = boot.profileEditor.get().record.profile;
                const draft = withStepShaperBlock(open, BLOCK);
                const { change, sent, saved } = await save(boot, server, draft);
                assert.deepEqual(change.fields, ['step_shaper']);
                assert.deepEqual(app.read(sent.profile), BLOCK);
                assert.deepEqual(saved.profile[app.storeKey], BLOCK);
                assert.equal(Object.hasOwn(saved.profile, other), false);
                assert.deepEqual(app.read(server.workflowPuts.at(-1).profile), BLOCK);
            });
        });

        test('a profile that carries the block under the new key only keeps it', async () => {
            await withApp(app, recipe(), async ({ boot, server }) => {
                const open = boot.profileEditor.get().record.profile;
                const draft = { ...open, step_shaper: structuredClone(BLOCK) };
                const { sent, saved } = await save(boot, server, draft);
                assert.deepEqual(sent.profile.step_shaper, BLOCK);
                assert.deepEqual(sent.profile.native_shaping, BLOCK);
                assert.deepEqual(saved.profile[app.storeKey], BLOCK);
                assert.deepEqual(app.read(server.workflowPuts.at(-1).profile), BLOCK);
                assert.deepEqual(server.workflowProfile()[app.storeKey], BLOCK);
            });
        });

        test('a profile that carries the block under the new key only is created with it', async () => {
            await withApp(app, recipe(), async ({ boot, server }) => {
                const open = boot.profileEditor.get().record.profile;
                const { native_shaping: _old, ...rest } = open;
                const draft = { ...rest, title: 'From a file', step_shaper: structuredClone(EDITED) };
                const state = await boot.profileEditor.saveAsNewVersion(draft);
                assert.equal(state.save, SAVE_STATUS.SAVED);
                await settle();
                const saved = server.held.get(state.record.id);
                assert.deepEqual(saved.profile[app.storeKey], EDITED);
                assert.deepEqual(stepShaperBlockOf(saved.profile), EDITED);
            });
        });

        test('a block removed in the editor is removed by the app', async () => {
            await withApp(app, recipe({ native_shaping: BLOCK }), async ({ boot, server }) => {
                const open = boot.profileEditor.get().record.profile;
                const draft = withStepShaperBlock(open, null);
                const { change, sent, saved } = await save(boot, server, draft);
                assert.deepEqual(change.fields, ['step_shaper']);
                assert.equal(app.read(sent.profile), undefined);
                assert.equal(Object.hasOwn(saved.profile, app.storeKey), false);
            });
        });

        test('the saved block is read, changed and saved again', async () => {
            await withApp(app, recipe({ native_shaping: BLOCK }), async ({ boot, server }) => {
                const first = await save(boot, server, withStepShaperBlock(boot.profileEditor.get().record.profile, EDITED));
                await boot.library.load();
                boot.profileEditor.open(boot.library.recordFor(first.saved.id));
                const reopened = boot.profileEditor.get().record.profile;
                assert.deepEqual(stepShaperBlockOf(reopened), EDITED);
                const second = await save(boot, server, { ...reopened, target_weight: 42 });
                assert.deepEqual(second.saved.profile[app.storeKey], EDITED);
                assert.equal(second.saved.profile.target_weight, 42);
            });
        });
    });
}
