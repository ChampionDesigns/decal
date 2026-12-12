import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { stripComments } from '../scripts/lib/source-scan.js';
import { createScaleConnectStore } from '../src/stores/scale-connect-store.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'src');

function sources(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...sources(full));
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

const CODE = sources(SRC).map((file) => ({
    file: relative(ROOT, file).split('\\').join('/'),
    code: stripComments(readFileSync(file, 'utf8')),
}));

function filesMatching(pattern) {
    return CODE.filter(({ code }) => pattern.test(code)).map(({ file }) => file).sort();
}

describe('a device scan starts only from a press', () => {
    test('only the scale store reads the scan route', () => {
        const callers = filesMatching(/['"]getDevicesScan['"]/).filter((file) => file !== 'src/data/rea-routes.generated.js');
        assert.deepEqual(callers, ['src/stores/scale-connect-store.js']);
    });

    test('nothing sends the scan command over the devices socket', () => {
        const callers = CODE.filter(({ code }) => /\.scanOverSocket\s*\??\.?\s*\(/.test(code)).map(({ file }) => file);
        assert.deepEqual(callers, []);
    });

    test('the store scan is called only by the scan button and by a reconnect', () => {
        assert.deepEqual(filesMatching(/\.scan\s*\??\.?\s*\(/), [
            'src/screens/settings-screen.js',
            'src/stores/scale-connect-store.js',
        ]);
        const screen = CODE.find(({ file }) => file === 'src/screens/settings-screen.js').code;
        const calls = screen.match(/\.scan\s*\??\.?\s*\(/g);
        assert.equal(calls.length, 1);
        const at = screen.search(/\.scan\s*\??\.?\s*\(/);
        assert.match(screen.slice(Math.max(at - 160, 0), at), /action === 'scan-devices'/);
    });

    test('a reconnect that scans is called only from the device row button', () => {
        assert.deepEqual(filesMatching(/\.reconnectDevice\s*\??\.?\s*\(/), ['src/screens/settings-bespoke-leaf.js']);
        const leaf = CODE.find(({ file }) => file === 'src/screens/settings-bespoke-leaf.js').code;
        const at = leaf.search(/\.reconnectDevice\s*\??\.?\s*\(/);
        assert.match(leaf.slice(Math.max(at - 200, 0), at), /@click=/);
    });

    test('the boot and the machine state stores never reach the scale store', () => {
        for (const file of ['src/lib/app-boot.js', 'src/stores/machine-state-store.js', 'src/stores/live-stores.js']) {
            const code = CODE.find((entry) => entry.file === file)?.code;
            assert.ok(code, `${file} is missing`);
            assert.doesNotMatch(code, /scale-connect-store|scaleConnect|getDevicesScan/, file);
        }
    });

    test('a scale store left alone sends nothing', async () => {
        const sent = [];
        const transport = {
            request: async (path, options) => { sent.push({ path, options }); return { ok: true, status: 200, data: [] }; },
        };
        const store = createScaleConnectStore({ transport });
        await new Promise((done) => { setTimeout(done, 30); });
        assert.deepEqual(sent, []);
        assert.equal(typeof store.scan, 'function');
    });
});
