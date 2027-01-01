import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createAppBoot } from '../src/lib/app-boot.js';
import { WS_CHANNELS } from '../src/data/rea-ws-channels.js';

const settle = async () => {
    for (let i = 0; i < 8; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

async function checksAfterConnect(served) {
    const sockets = [];
    const boot = createAppBoot({
        fetch: async (url) => {
            const found = String(url).includes('/machine/capabilities');
            return {
                ok: found, status: found ? 200 : 500, headers: { get: () => null },
                text: async () => JSON.stringify(found ? { capabilities: served } : { e: 'not here' }),
            };
        },
        createSocket: (url) => {
            const listeners = {};
            const socket = {
                url,
                addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
                removeEventListener() {},
                close() {},
                send() {},
                emit(type, event = {}) { for (const listener of listeners[type] ?? []) listener({ type, ...event }); },
            };
            sockets.push(socket);
            return socket;
        },
        location: { hostname: '127.0.0.1', protocol: 'http:' },
        importModule: async () => ({}),
        later: () => () => {},
    });
    try {
        await boot.start();
        const devices = sockets.findLast(({ url }) => String(url).includes(WS_CHANNELS.devices.path));
        devices.emit('open');
        devices.emit('message', { data: JSON.stringify({
            devices: [{ id: 'm-1', name: 'a machine', type: 'machine', state: 'connected' }], scanning: false,
            connectionStatus: { phase: 'ready', foundMachines: [], foundScales: [], pendingAmbiguity: null },
        }) });
        await settle();
        return boot.groupCleaning.get();
    } finally {
        boot.destroy();
    }
}

test('the state of the group is read after a connect only when the machine has the cleaning', async () => {
    assert.equal((await checksAfterConnect(['scaleCalibration', 'groupCleaning'])).lost, true);
    assert.equal((await checksAfterConnect(['scaleCalibration'])).lost, false);
});
