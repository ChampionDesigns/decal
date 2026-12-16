import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { readInstallRuns, INSTALL_READ_TIMEOUT_MS } from '../src/lib/firmware-install.js';
import { readReaFile, resolveReaCommit, PINNED_COMMIT } from '../scripts/lib/rea-source.js';

const HANDLER_DART = 'lib/src/services/webserver/firmware_handler.dart';
const DEVICE_DART = 'lib/src/models/device/impl/de1/unified_de1/unified_de1.dart';
const UPLOAD_DART = 'lib/src/models/device/impl/de1/unified_de1/unified_de1.firmware.dart';
const REST_YML = 'assets/api/rest_v1.yml';

function recordingTransport(answer) {
    const calls = [];
    return {
        calls,
        request: async (path, options = {}) => {
            calls.push({ path, method: options.method ?? 'GET', timeoutMs: options.timeoutMs,
                conditional: options.conditional });
            return typeof answer === 'function' ? answer() : answer;
        },
    };
}

const ok = (data) => ({ ok: true, status: 200, data, notModified: false });

const installRuns = (catalog) => readInstallRuns(recordingTransport(ok(catalog)));

describe('the operation state of the firmware catalog says whether an install runs', () => {
    for (const state of ['erasing', 'uploading', 'verifying', 'cancelling']) {
        test(`${state} is an install`, async () => {
            assert.equal(await installRuns({ operation: { state } }), true);
        });
    }

    test('idle is no install', async () => {
        assert.equal(await installRuns({ operation: { state: 'idle' } }), false);
    });

    test('a catalog with no operation field is no install', async () => {
        assert.equal(await installRuns({ artifacts: [], machine: null }), false);
        assert.equal(await installRuns({ operation: null }), false);
        assert.equal(await installRuns({ operation: { state: '' } }), false);
        assert.equal(await installRuns({ operation: { state: 3 } }), false);
        assert.equal(await installRuns(null), false);
        assert.equal(await installRuns('uploading'), false);
    });
});

describe('the read asks the app once, with a short deadline', () => {
    test('an install answer reads as true', async () => {
        const transport = recordingTransport(ok({ operation: { state: 'uploading' } }));
        assert.equal(await readInstallRuns(transport), true);
        assert.deepEqual(transport.calls, [{
            path: '/machine/firmware', method: 'GET',
            timeoutMs: INSTALL_READ_TIMEOUT_MS, conditional: false,
        }]);
    });

    test('the deadline is at most 1500 ms', () => {
        assert.ok(INSTALL_READ_TIMEOUT_MS <= 1500);
    });

    test('an idle answer reads as false', async () => {
        assert.equal(await readInstallRuns(recordingTransport(ok({ operation: { state: 'idle' } }))), false);
    });

    test('an app without the route or with a client refusal answers no install', async () => {
        for (const status of [400, 404, 405]) {
            const answer = { ok: false, kind: 'http', status, message: 'no', problem: null };
            assert.equal(await readInstallRuns(recordingTransport(answer)), false);
        }
    });

    test('a busy, slow or broken read is no answer', async () => {
        for (const status of [408, 429, 500, 503]) {
            const answer = { ok: false, kind: 'http', status, message: 'no', problem: null };
            assert.equal(await readInstallRuns(recordingTransport(answer)), null);
        }
        const timeout = { ok: false, kind: 'timeout', status: 0, message: 'timed out', problem: null };
        assert.equal(await readInstallRuns(recordingTransport(timeout)), null);
        const thrown = recordingTransport(() => { throw new Error('gone'); });
        assert.equal(await readInstallRuns(thrown), null);
    });

    test('no transport is no answer', async () => {
        assert.equal(await readInstallRuns(null), null);
        assert.equal(await readInstallRuns({}), null);
    });
});

describe('the pinned app serves the operation state for the whole install', () => {
    test('the reference worktree is at the pin', () => {
        assert.equal(resolveReaCommit(), PINNED_COMMIT);
    });

    test('the catalog route carries the device operation state', () => {
        const handler = readReaFile(HANDLER_DART).text;
        assert.match(handler, /'operation': \{'state': _resolveOperationState\(\)\.name\}/);
        assert.match(handler, /return de1\.firmwareUpdateState;/);
    });

    test('the state leaves idle before the upload asks the machine to sleep', () => {
        const device = readReaFile(DEVICE_DART).text;
        const start = device.indexOf('Future<void> _startFirmwareUpload(');
        assert.notEqual(start, -1);
        const body = device.slice(start, device.indexOf('Future<void> requestFirmwareState', start));
        const erasing = body.indexOf('_firmwareUpdateState = FirmwareUpdateState.erasing;');
        const upload = body.indexOf('return _updateFirmware(');
        const back = body.indexOf('_firmwareUpdateState = FirmwareUpdateState.idle;');
        assert.ok(erasing !== -1 && upload > erasing && back > upload,
            'erasing is set first, and idle only when the upload ends');

        const sleep = readReaFile(UPLOAD_DART).text;
        assert.match(sleep, /'sleep',\s*\(\) => requestFirmwareState\(MachineState\.sleeping\)/);
    });

    test('the contract names the same states', () => {
        const yml = readReaFile(REST_YML).text;
        assert.match(yml, /FirmwareOperationState:[\s\S]{0,200}enum: \[idle, erasing, uploading, verifying, cancelling\]/);
    });
});
