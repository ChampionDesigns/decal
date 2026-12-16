
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTtlCache, DE1_CACHE_SPECS, freezeDeep } from '../src/data/rea-cache.js';
import { steppedClocks } from './harness/stepped-clocks.js';
import {
    createDe1SettingsClient,
    DE1_SETTINGS_PATH,
    DE1_ADVANCED_SETTINGS_PATH,
    DE1_SETTINGS_WRITE_KEYS,
    DE1_ADVANCED_WRITE_KEYS,
    DE1_SETTINGS_INVALIDATING_WRITES,
    writeInvalidatesDe1Settings,
} from '../src/data/rea-de1-settings.js';
import { createReaTransport } from '../src/data/rea-transport.js';
import { REA_ROOT } from '../scripts/generate-machine-state.js';
import { stripComments } from '../scripts/lib/source-scan.js';

const BASE = 'http://machine.local:8080/api/v1';

function clock(start = 1000) {
    let t = start;
    const now = () => t;
    now.advance = (ms) => { t += ms; };
    return now;
}

function harness({ plan, now }) {
    const calls = [];
    const fetchImpl = async (url, init) => {
        calls.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
        return plan(url, init, calls.length);
    };
    const transport = createReaTransport({ fetch: fetchImpl, baseUrl: BASE });
    return { calls, transport, client: createDe1SettingsClient(transport, { now }) };
}

const ok = (body, status = 200) => ({
    status,
    ok: true,
    headers: { get: () => null },
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
});
const fail = (status, body) => ({
    status,
    ok: false,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
});

describe('createTtlCache demands a payoff', () => {
    test('a cache without a named payoff cannot be built', () => {
        assert.throws(() => createTtlCache({ name: 'x', ttlMs: 1000 }), /named payoff is required/);
        assert.throws(() => createTtlCache({ name: 'x', ttlMs: 1000, payoff: 'fast' }), /named payoff is required/);
        assert.throws(() => createTtlCache({ name: 'x', ttlMs: 0, payoff: 'a real reason here' }), /positive number/);
    });

    test('an expired entry yields no value at all, not an old one', () => {
        const now = clock();
        const cache = createTtlCache({ name: 'c', ttlMs: 100, payoff: 'a real reason, stated', now });
        cache.write({ fan: 40 });
        assert.deepEqual(cache.read(), { fresh: true, value: { fan: 40 }, ageMs: 0 });
        now.advance(100);
        const stale = cache.read();
        assert.equal(stale.fresh, false);
        assert.equal(stale.value, null, 'an expired read must not carry the old value');
    });

    test('a wall clock that steps back does not keep an expired entry fresh', () => {
        const clocks = steppedClocks();
        try {
            const cache = createTtlCache({ name: 'c', ttlMs: 100, payoff: 'a real reason, stated' });
            cache.write({ fan: 40 });
            clocks.advance(100);
            clocks.stepWall(-3000);
            const stale = cache.read();
            assert.equal(stale.fresh, false);
            assert.equal(stale.value, null, 'an expired read must not carry the old value');
            assert.equal(stale.ageMs, 100);
        } finally {
            clocks.restore();
        }
    });

    test('invalidate is immediate', () => {
        const now = clock();
        const cache = createTtlCache({ name: 'c', ttlMs: 100, payoff: 'a real reason, stated', now });
        cache.write(1);
        cache.invalidate();
        assert.equal(cache.read().fresh, false);
    });
});

describe('exactly two caches exist', () => {
    test('the register has two entries and they are the two named in SCOPE', () => {
        assert.equal(DE1_CACHE_SPECS.length, 2);
        assert.deepEqual(DE1_CACHE_SPECS.map((s) => s.name), ['de1SettingsCache', 'de1AdvancedSettingsCache']);
        assert.deepEqual(DE1_CACHE_SPECS.map((s) => s.ttlMs), [60000, 40000]);
        assert.deepEqual(DE1_CACHE_SPECS.map((s) => s.route), ['/machine/settings', '/machine/settings/advanced']);
    });

    test('createTtlCache is called from exactly one module', () => {
        const dir = new URL('../src/', import.meta.url);
        const hits = grep(dir, /createTtlCache\(/);
        assert.deepEqual(hits, ['data/rea-cache.js', 'data/rea-de1-settings.js']);
    });

    test('reatsettingscache is nowhere in the tree as code', () => {
        assert.deepEqual(
            grep(new URL('../src/', import.meta.url), /reatsettingscache/i, { dropStrings: true }),
            [],
        );
    });
});

describe('the payoff is structural, and the handlers still say so', () => {
    const de1 = join(REA_ROOT, 'lib/src/services/webserver/de1handler.dart');

    test('neither settings GET is conditional', () => {
        assert.ok(existsSync(de1), `ReaPrime source missing: ${de1} (set REA_ROOT)`);
        const source = readFileSync(de1, 'utf8');
        for (const route of ["app.get('/api/v1/machine/settings'", "app.get('/api/v1/machine/settings/advanced'"]) {
            const at = source.indexOf(route);
            assert.ok(at > 0, `route missing: ${route}`);
            const body = source.slice(at, at + 900);
            assert.ok(body.includes('jsonOk('), `${route} should answer with plain jsonOk`);
            assert.ok(!body.includes('jsonOkConditional('), `${route} became conditional — revalidate instead of caching`);
        }
    });

    test('the device-read counts in the register are the handler\'s', () => {
        const source = readFileSync(de1, 'utf8');
        const snapshots = readFileSync(join(REA_ROOT, 'lib/src/models/device/de1_interface.dart'), 'utf8');
        const routeBody = (route) => {
            const at = source.indexOf(route);
            assert.ok(at > 0, `route missing: ${route}`);
            return source.slice(at, source.indexOf('});', source.indexOf('return jsonOk(json);', at)));
        };
        const snapshotReads = (name) => {
            const at = snapshots.indexOf(`${name}() async`);
            assert.ok(at > 0, `${name} missing from de1_interface.dart`);
            return (snapshots.slice(at, snapshots.indexOf(');\n', at)).match(/await get/g) || []).length;
        };
        const basic = routeBody("app.get('/api/v1/machine/settings'");
        const advanced = routeBody("app.get('/api/v1/machine/settings/advanced'");
        assert.match(basic, /await _machineSettingsSnapshot\(de1\)/);
        assert.match(advanced, /await _advancedMachineSettingsSnapshot\(de1\)/);
        assert.match(source, /return de1\.getMachineSettingsSnapshot\(\);/);
        assert.match(source, /return de1\.getAdvancedMachineSettingsSnapshot\(\);/);
        assert.equal((basic.match(/await de1\.get/g) || []).length + snapshotReads('getMachineSettingsSnapshot'), 9);
        assert.equal((advanced.match(/await de1\.get/g) || []).length + snapshotReads('getAdvancedMachineSettingsSnapshot'), 6);
        assert.deepEqual(DE1_CACHE_SPECS.map((s) => s.deviceReads), [9, 6]);
        assert.equal(DE1_CACHE_SPECS.reduce((a, s) => a + s.deviceReads, 0), 15, 'the "15 serialized MMR reads" of the scope');
    });
});

describe('read-through and write-through', () => {
    test('a fresh read does not reach the machine; an expired one does', async () => {
        const now = clock();
        const { calls, client } = harness({ now, plan: () => ok({ fan: 40 }) });

        const first = await client.readSettings();
        assert.equal(first.ok, true);
        assert.equal(first.fromCache, undefined);
        assert.equal(calls.length, 1);

        const second = await client.readSettings();
        assert.equal(second.fromCache, true);
        assert.equal(second.notModified, false, 'a cache hit is not a 304 — the server said nothing');
        assert.deepEqual(second.data, { fan: 40 });
        assert.equal(calls.length, 1);

        now.advance(60000);
        await client.readSettings();
        assert.equal(calls.length, 2);
    });

    test('a wall clock that steps back does not serve an expired read from the cache', async () => {
        const clocks = steppedClocks();
        try {
            const { calls, client } = harness({ plan: () => ok({ fan: 40 }) });
            await client.readSettings();
            assert.equal(calls.length, 1);
            clocks.advance(60000);
            clocks.stepWall(-3000);
            await client.readSettings();
            assert.equal(calls.length, 2);
        } finally {
            clocks.restore();
        }
    });

    test('the two caches have their own TTLs', async () => {
        const now = clock();
        const { calls, client } = harness({ now, plan: () => ok({ x: 1 }) });
        await client.readSettings();
        await client.readAdvancedSettings();
        assert.equal(calls.length, 2);

        now.advance(45000); // past 40 s, inside 60 s
        await client.readSettings();
        await client.readAdvancedSettings();
        assert.equal(calls.length, 3, 'only the 40 s advanced cache should have expired');
        assert.equal(calls[2].url, `${BASE}${DE1_ADVANCED_SETTINGS_PATH}`);
    });

    test('a successful write invalidates BOTH caches', async () => {
        const now = clock();
        const { calls, client } = harness({ now, plan: (url, init) => (init.method === 'GET' ? ok({ x: 1 }) : ok(undefined, 202)) });
        await client.readSettings();
        await client.readAdvancedSettings();
        await client.writeAdvancedSettings({ heaterIdleTemp: 88 });

        await client.readSettings();
        await client.readAdvancedSettings();
        assert.equal(calls.length, 5, 'both reads should have gone back to the machine');
    });

    test('a rejected write does not spend fifteen device reads re-learning nothing', async () => {
        const now = clock();
        const { calls, client } = harness({ now, plan: (url, init) => (init.method === 'GET' ? ok({ x: 1 }) : fail(503, { error: 'Machine unavailable' })) });
        await client.readSettings();
        const written = await client.writeSettings({ fan: 40 });
        assert.equal(written.ok, false);
        await client.readSettings();
        assert.equal(calls.length, 2, 'the read after a failed write should still be cached');
    });

    test('a failed read returns the failure and never a stale copy', async () => {
        const now = clock();
        let mode = 'ok';
        const { client } = harness({ now, plan: () => (mode === 'ok' ? ok({ fan: 40 }) : fail(500, { error: 'de1 gone' })) });
        await client.readSettings();
        now.advance(60000);
        mode = 'fail';
        const result = await client.readSettings();
        assert.equal(result.ok, false);
        assert.equal(result.status, 500);
        assert.equal(result.data, undefined, 'no expired-cache fallback');
    });

    test('usb reads as a bool and writes as the string the handler tests for', async () => {
        const now = clock();
        const { calls, client } = harness({ now, plan: (url, init) => (init.method === 'GET' ? ok({ usb: true }) : ok(undefined, 202)) });
        await client.writeSettings({ usb: true });
        assert.deepEqual(calls[0].body, { usb: 'enable' });
        await client.writeSettings({ usb: false });
        assert.deepEqual(calls[1].body, { usb: 'disable' });
    });

    test('only the keys the handler reads are sent', async () => {
        const now = clock();
        const { calls, client } = harness({ now, plan: () => ok(undefined, 202) });
        await client.writeSettings({ fan: 40, notAThing: 1 });
        assert.deepEqual(calls[0].body, { fan: 40 });
        assert.deepEqual([...DE1_SETTINGS_WRITE_KEYS].sort(), ['fan', 'flushFlow', 'flushTemp', 'flushTimeout', 'hotWaterFlow', 'steamFlow', 'steamPurgeMode', 'tankTemp', 'usb'].sort());
        assert.equal(DE1_ADVANCED_WRITE_KEYS.length, 6);
        assert.equal(DE1_SETTINGS_PATH, '/machine/settings');
    });

    test('the settings reads never send If-None-Match — there is no ETag to send', async () => {
        const now = clock();
        const headers = [];
        const transport = createReaTransport({
            fetch: async (url, init) => { headers.push(init.headers); return ok({ fan: 40 }); },
            baseUrl: BASE,
        });
        const client = createDe1SettingsClient(transport, { now });
        await client.readSettings();
        assert.equal(headers[0]['If-None-Match'], undefined);
    });
});

function grep(dir, re, { dropStrings = false } = {}) {
    const root = fileURLToPath(dir);
    const out = [];
    const walk = (rel) => {
        for (const entry of readdirSync(join(root, rel), { withFileTypes: true })) {
            const next = rel ? `${rel}/${entry.name}` : entry.name;
            if (entry.isDirectory()) walk(next);
            else if (entry.name.endsWith('.js')) {
                const code = stripComments(readFileSync(join(root, next), 'utf8'), { dropStrings });
                if (re.test(code)) out.push(next);
            }
        }
    };
    walk('');
    return out.sort();
}

describe('PUT /workflow invalidates the settings caches', () => {
    test('a workflow write drops both caches, so the next read goes to the machine', async () => {
        const now = clock();
        const settings = { fan: 40, flushFlow: 4.0, steamFlow: 1.2, hotWaterFlow: 3.0 };
        const { calls, transport, client } = harness({
            plan: (url, init) => (init.method === 'GET' ? ok(settings) : ok(undefined, 202)),
            now,
        });
        const reads = () => calls.filter((c) => c.method === 'GET').length;
        await client.readSettings();
        await client.readAdvancedSettings();
        assert.equal(reads(), 2);

        // Read again inside the TTL: served from cache, no request.
        await client.readSettings();
        assert.equal(reads(), 2, 'the cache is doing its job');

        await transport.put('/workflow', { rinseData: { flow: 4.5, targetTemperature: 92, duration: 5 } });

        await client.readSettings();
        await client.readAdvancedSettings();
        assert.equal(reads(), 4, 'both caches were dropped by a route this client does not own');
    });

    test('a REJECTED workflow write leaves the caches alone', async () => {
        const now = clock();
        const { calls, transport, client } = harness({
            plan: (url, init) => (init.method === 'GET' ? ok({ fan: 40 }) : fail(503, { error: 'Machine unavailable' })),
            now,
        });
        await client.readSettings();
        await transport.put('/workflow', { rinseData: { flow: 4.5 } });
        await client.readSettings();
        assert.equal(calls.filter((c) => c.method === 'GET').length, 1, 'nothing changed on the machine');
    });

    test('the invalidating set is data, and names every route with its handler', () => {
        const routes = DE1_SETTINGS_INVALIDATING_WRITES.map((r) => `${r.method} ${r.route}`);
        assert.deepEqual(routes, [
            'POST /machine/settings',
            'POST /machine/settings/advanced',
            'DELETE /machine/settings/reset',
            'PUT /workflow',
        ]);

        const reset = DE1_SETTINGS_INVALIDATING_WRITES.find((r) => r.route === '/machine/settings/reset');
        assert.equal(reset.handlerFile, 'lib/src/services/webserver/de1handler.dart');
        assert.deepEqual(reset.changes, [
            'fan', 'steamPurgeMode',
            'heaterIdleTemp', 'heaterPh1Flow', 'heaterPh2Flow', 'heaterPh2Timeout',
            'refillKitSetting',
        ]);
        for (const key of ['heaterIdleTemp', 'heaterPh1Flow', 'heaterPh2Flow', 'heaterPh2Timeout', 'refillKitSetting']) {
            assert.ok(DE1_ADVANCED_WRITE_KEYS.includes(key), `${key} is one of the advanced route's own keys`);
        }
        for (const key of ['fan', 'steamPurgeMode']) {
            assert.ok(DE1_SETTINGS_WRITE_KEYS.includes(key), `${key} is one of the settings route's own keys`);
        }

        const workflow = DE1_SETTINGS_INVALIDATING_WRITES.find((r) => r.route === '/workflow');
        assert.equal(workflow.handlerFile, 'lib/src/services/webserver/workflow_handler.dart');
        assert.deepEqual(workflow.changes, ['flushTemp', 'flushTimeout', 'flushFlow', 'steamFlow', 'hotWaterFlow']);
        // Five of the nine reads GET /machine/settings performs.
        for (const key of workflow.changes) {
            assert.ok(DE1_SETTINGS_WRITE_KEYS.includes(key), `${key} is one of the settings route's own keys`);
        }
    });

    test('the predicate accepts both spellings of a path and refuses everything else', () => {
        assert.equal(writeInvalidatesDe1Settings('DELETE', '/machine/settings/reset'), true);
        assert.equal(writeInvalidatesDe1Settings('GET', '/machine/settings/reset'), false);
        assert.equal(writeInvalidatesDe1Settings('PUT', '/workflow'), true);
        assert.equal(writeInvalidatesDe1Settings('put', '/api/v1/workflow'), true);
        assert.equal(writeInvalidatesDe1Settings('GET', '/workflow'), false, 'a read changes nothing');
        assert.equal(writeInvalidatesDe1Settings('POST', '/profiles'), false);
        assert.equal(writeInvalidatesDe1Settings('PUT', '/workflows'), false);
    });

    test('the DE1 controller really does write those five setters from the workflow path', () => {
        const handler = readFileSync(join(REA_ROOT, 'lib/src/services/webserver/workflow_handler.dart'), 'utf8');
        assert.match(handler, /_de1controller\.updateWorkflowSettings\(/);
        const controller = readFileSync(join(REA_ROOT, 'lib/src/controllers/de1_controller.dart'), 'utf8');
        const body = controller.slice(controller.indexOf('Future<void> updateWorkflowSettings(')).slice(0, 2000);
        /* THE DISPATCH GAINED A HOP; IT DID NOT GO AWAY. updateWorkflowSettings used to call
         * _writeFlushSettings / _writeSteamSettings / _writeHotWaterSettings inline, inside one
         * runDeviceWrite(retryOnReplacement: true). It now awaits the three PUBLIC wrappers in a
         * Future.wait, and each wrapper is a runReplaceableDeviceWrite carrying its own coalescing
         * key. So the chain is pinned in BOTH halves — wrapper reached, and private write still
         * reached from it — rather than at the single point the old shape allowed. */
        const CHAIN = {
            updateFlushSettings: '_writeFlushSettings',
            updateSteamSettings: '_writeSteamSettings',
            updateHotWaterSettings: '_writeHotWaterSettings',
        };
        for (const [wrapper, write] of Object.entries(CHAIN)) {
            assert.ok(body.includes(`${wrapper}(`), `updateWorkflowSettings dispatches ${wrapper}`);
            /* THE WINDOW MUST END WHERE THE WRAPPER ENDS. A fixed 600-character slice off the
             * signature runs past the closing brace and straight into the private writer's own
             * declaration — `_writeHotWaterSettings` is declared two lines below the wrapper
             * that calls it — so `includes(write)` would go green on the DECLARATION even if
             * the call inside the wrapper were deleted. Cut at the method's closing brace. */
            const from = controller.indexOf(`Future<void> ${wrapper}(`);
            assert.ok(from > -1, `${wrapper} is gone from de1_controller`);
            const close = controller.indexOf('\n  }\n', from);
            assert.ok(close > -1, `${wrapper} has no closing brace at method indentation`);
            const wrapperBody = controller.slice(from, close);
            assert.match(wrapperBody, /runReplaceableDeviceWrite\(/,
                `${wrapper} writes through the replaceable-write path`);
            assert.ok(wrapperBody.includes(write), `${wrapper} still reaches ${write}`);
        }
        /* THE ORDER CHECK MUST NOT PASS ON AN ABSENCE. indexOf answers -1 for a symbol that is
         * gone, and -1 is below every real index, so a bare `guard < wait` goes GREEN the day
         * the capacity guard is deleted — precisely the regression it is here to catch. Both
         * positions are required to be real before they are compared. */
        const guardAt = body.indexOf('_ensureReplaceableDeviceWriteCapacity');
        const waitAt = body.indexOf('Future.wait');
        assert.ok(guardAt > -1,
            'the capacity guard is gone from updateWorkflowSettings — a coalescing key could '
            + 'now be admitted after its own write was launched');
        assert.ok(waitAt > -1, 'the three writes are no longer launched together');
        assert.ok(guardAt < waitAt,
            'the three coalescing keys are admitted before any of them is written');
        for (const setter of ['setFlushTimeout', 'setFlushFlow', 'setFlushTemperature', 'setSteamFlow', 'setHotWaterFlow']) {
            assert.ok(controller.includes(setter), `de1_controller writes ${setter}`);
        }
    });

    test('a client cannot be built on a transport that cannot announce writes', () => {
        assert.throws(
            () => createDe1SettingsClient({ get: async () => ({ ok: true }), post: async () => ({ ok: true }), url: () => '' }),
            /must expose onWrite/,
        );
    });
});

describe('a cached body is handed out frozen', () => {
    test('a caller cannot edit what the next cache hit reports as the server\'s answer', async () => {
        const now = clock();
        const { client } = harness({ plan: () => ok({ fan: 40, flushFlow: 4.0 }), now });
        const first = await client.readSettings();
        assert.equal(first.data.fan, 40);
        assert.throws(() => { first.data.fan = 999; }, TypeError, 'the edit is loud, not silent');
        const second = await client.readSettings();
        assert.equal(second.fromCache, true);
        assert.equal(second.data.fan, 40, 'ReaPrime\'s value, not a locally-modified one');
    });

    test('freezeDeep reaches nested objects and arrays, and tolerates a cycle', () => {
        const value = { a: { b: [1, { c: 2 }] } };
        freezeDeep(value);
        assert.throws(() => { value.a.b[1].c = 3; }, TypeError);
        assert.throws(() => value.a.b.push(4), TypeError);
        const cyclic = { name: 'x' };
        cyclic.self = cyclic;
        assert.equal(freezeDeep(cyclic), cyclic, 'a cycle terminates rather than hanging the cache');
    });
});
