/**
 * A machine that holds no usable steam duration gets the longest one, one time.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { createMemoryBackend } from '../src/lib/storage-backends.js';
import { LAYERS } from '../src/lib/storage-routes.js';
import { STEAM_TIME_KEY, STEAM_TIME_MAX, steamTimeRepair } from '../src/lib/steam-time.js';

const settle = async () => {
    for (let round = 0; round < 40; round += 1) await new Promise((done) => { setImmediate(done); });
};

async function started(steamSettings, { accepts = true } = {}) {
    let workflow = { profile: { title: 'House', steps: [] }, steamSettings };
    const puts = [];
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
        status, headers: { 'content-type': 'application/json' },
    });
    const kv = createMemoryBackend({});
    const boot = createAppBoot({
        fetch: async (url, options = {}) => {
            if (new URL(url).pathname !== '/api/v1/workflow') return json({ error: 'unavailable' }, 503);
            if ((options.method ?? 'GET') === 'PUT') {
                const patch = JSON.parse(options.body);
                puts.push(patch);
                if (!accepts) return json({ error: 'refused' }, 500);
                workflow = {
                    ...workflow, steamSettings: { ...workflow.steamSettings, ...patch.steamSettings },
                };
            }
            return json(workflow);
        },
        createSocket: (url) => ({
            url, addEventListener() {}, removeEventListener() {}, send() {}, close() {},
        }),
        location: { hostname: '127.0.0.1', protocol: 'http:' },
        importModule: async () => ({}),
        wait: async () => {},
        backends: { [LAYERS.kv]: kv },
    });
    await boot.start();
    await boot.workflowSettled();
    await settle();
    const out = {
        durations: puts.map((patch) => patch.steamSettings?.duration),
        targets: boot.workflow.targets(),
        remembered: kv.snapshot()[STEAM_TIME_KEY],
    };
    boot.destroy();
    return out;
}

const steam = (duration, stopAtTemperature) => ({
    targetTemperature: 150, flow: 1, duration, stopAtTemperature,
});

describe('the steam duration a machine must not keep', () => {
    test('a stored 0 becomes the longest duration, with one write', async () => {
        const { durations, targets } = await started(steam(0, 0));
        assert.deepEqual(durations, [STEAM_TIME_MAX]);
        assert.equal(targets.steamDuration, STEAM_TIME_MAX);
    });

    test('a stop on milk temperature with a shorter duration gets the longest, and the time is kept', async () => {
        const { durations, remembered } = await started(steam(45, 62));
        assert.deepEqual(durations, [STEAM_TIME_MAX]);
        assert.equal(remembered, 45);
    });

    test('a refused write is not sent again', async () => {
        const { durations } = await started(steam(0, 0), { accepts: false });
        assert.deepEqual(durations, [STEAM_TIME_MAX]);
    });

    test('a duration the machine can use is left alone', () => {
        assert.equal(steamTimeRepair({ steamDuration: 45, milkStopTemp: 0 }), null);
        assert.equal(steamTimeRepair({ steamDuration: STEAM_TIME_MAX, milkStopTemp: 62 }), null);
        assert.equal(steamTimeRepair({}), null);
        assert.equal(steamTimeRepair(undefined), null);
    });
});
