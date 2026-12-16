import { test, describe, mock } from 'node:test';
import assert from 'node:assert/strict';

import { createDe1SettingsClient, DE1_ADVANCED_READ_TIMEOUT_MS } from '../src/data/rea-de1-settings.js';
import { createReaTransport, DEFAULT_TIMEOUT_MS } from '../src/data/rea-transport.js';
import { REA_ERROR } from '../src/data/rea-errors.js';

const BASE = 'http://machine.local:8080/api/v1';

function slowServer() {
    const waiting = [];
    const fetchImpl = (url, init) => new Promise((resolve, reject) => {
        waiting.push({ url, resolve });
        init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
        }, { once: true });
    });
    return { fetchImpl, waiting };
}

const answer = (body) => ({
    status: 200,
    ok: true,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
});

async function flush() {
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

describe('the advanced settings read waits longer than other reads', () => {
    test('the wait is longer than the default and longer than six machine reads of four seconds', () => {
        assert.ok(DE1_ADVANCED_READ_TIMEOUT_MS > DEFAULT_TIMEOUT_MS);
        assert.ok(DE1_ADVANCED_READ_TIMEOUT_MS >= 6 * 3000);
        assert.equal(DE1_ADVANCED_READ_TIMEOUT_MS, 20000);
    });

    test('an advanced read still in flight after the default wait is not cut off', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const server = slowServer();
        const client = createDe1SettingsClient(createReaTransport({ fetch: server.fetchImpl, baseUrl: BASE }));
        const read = client.readAdvancedSettings();
        await flush();
        t.mock.timers.tick(DEFAULT_TIMEOUT_MS + 1);
        await flush();
        assert.equal(server.waiting.length, 1);
        server.waiting[0].resolve(answer({ heaterPh1Flow: 2.5 }));
        const result = await read;
        assert.equal(result.ok, true, `the read was cut off: ${result.kind}`);
        assert.equal(result.data.heaterPh1Flow, 2.5);
        client.stop();
    });

    test('an advanced read that never answers ends at its own longer wait', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const server = slowServer();
        const client = createDe1SettingsClient(createReaTransport({ fetch: server.fetchImpl, baseUrl: BASE }));
        let settled = null;
        const read = client.readAdvancedSettings().then((result) => { settled = result; return result; });
        await flush();
        t.mock.timers.tick(DE1_ADVANCED_READ_TIMEOUT_MS - 1);
        await flush();
        assert.equal(settled, null, 'the read ended before its wait');
        t.mock.timers.tick(1);
        const result = await read;
        assert.equal(result.ok, false);
        assert.equal(result.kind, REA_ERROR.TIMEOUT);
        client.stop();
    });

    test('the basic settings read keeps the default wait', async (t) => {
        t.mock.timers.enable({ apis: ['setTimeout'] });
        const server = slowServer();
        const client = createDe1SettingsClient(createReaTransport({ fetch: server.fetchImpl, baseUrl: BASE }));
        const read = client.readSettings();
        await flush();
        t.mock.timers.tick(DEFAULT_TIMEOUT_MS);
        const result = await read;
        assert.equal(result.ok, false);
        assert.equal(result.kind, REA_ERROR.TIMEOUT);
        client.stop();
    });

    test('a transport set to a longer wait than the advanced one keeps its own', async () => {
        const seen = [];
        const transport = {
            timeoutMs: 60000,
            get: async (path, options) => { seen.push(options); return { ok: true, status: 200, data: {} }; },
            post: async () => ({ ok: true }),
            url: (path) => path,
            onWrite: () => () => {},
        };
        const client = createDe1SettingsClient(transport);
        await client.readAdvancedSettings();
        assert.equal(seen[0].timeoutMs, undefined, 'a longer transport wait was cut down');
        client.stop();
    });
});
