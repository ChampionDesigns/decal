/**
 * The app can keep a posted profile until the running shot ends, and says so in its answer.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ARM_STATUS, createProfileArmStore } from '../src/stores/profile-arm-store.js';
import { createReaTransport } from '../src/data/rea-transport.js';

const profile = { title: 'Next', steps: [] };

const armedWith = async (body) => {
    const transport = createReaTransport({
        baseUrl: 'http://127.0.0.1:8080',
        fetch: async () => new Response(body, {
            status: 200, headers: { 'content-type': 'application/json' },
        }),
    });
    const store = createProfileArmStore({ transport });
    await store.arm(profile, { profileId: 'next' });
    return store.get();
};

test('an answer that says held reaches the store', async () => {
    const state = await armedWith('{"held": true}');
    assert.equal(state.status, ARM_STATUS.ARMED);
    assert.equal(state.held, true);
});

test('an answer with no field is a profile that the machine has now', async () => {
    for (const body of ['null', '']) {
        const state = await armedWith(body);
        assert.equal(state.status, ARM_STATUS.ARMED);
        assert.equal(state.held, false);
    }
});
