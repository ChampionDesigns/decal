import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { readReaFile, resolveReaCommit, PINNED_COMMIT } from '../scripts/lib/rea-source.js';
import { DISPLAY_ACTION, SCREENSAVER_BRIGHTNESS, deriveDisplayAction } from '../src/lib/screensaver-policy.js';
import { MACHINE_STATE, MACHINE_STATES } from '../src/data/machine-state.js';

const DISPLAY_DART = 'lib/src/controllers/display_controller.dart';
const DISPLAY_HANDLER_DART = 'lib/src/services/webserver/display_handler.dart';

function dartBody(text, signature) {
    const start = text.indexOf(signature);
    assert.notEqual(start, -1, `no "${signature}" in ${DISPLAY_DART}`);
    const open = text.indexOf('{', start + signature.length);
    let depth = 0;
    for (let i = open; i < text.length; i += 1) {
        if (text[i] === '{') depth += 1;
        if (text[i] === '}') {
            depth -= 1;
            if (depth === 0) return text.slice(open + 1, i);
        }
    }
    assert.fail(`the body of "${signature}" does not close`);
    return '';
}

const squash = (code) => code.replace(/\/\/[^\n]*/g, '').replace(/\s+/g, ' ').trim();

describe('a wake gives back the panel brightness that the black saver took', () => {
    test('the reference worktree is at the pin', () => {
        assert.equal(resolveReaCommit(), PINNED_COMMIT);
    });

    test('the saver dims to zero through the host brightness route', () => {
        assert.equal(SCREENSAVER_BRIGHTNESS, 0);
        const handler = squash(readReaFile(DISPLAY_HANDLER_DART).text);
        assert.match(handler, /app\.put\('\/api\/v1\/display\/brightness', _setBrightness\)/);
        assert.match(squash(dartBody(handler, 'Future<Response> _setBrightness(Request request)')),
            /_displayController\.setBrightness\(brightness\)/);
        const set = squash(dartBody(readReaFile(DISPLAY_DART).text, 'Future<void> setBrightness(int value)'));
        assert.match(set, /_requestedBrightness = clamped;/);
    });

    test('every machine snapshot runs the host restore check', () => {
        const body = squash(dartBody(readReaFile(DISPLAY_DART).text, 'void _onSnapshot(MachineSnapshot snapshot)'));
        assert.match(body, /_currentMachineState = snapshot\.state\.state;/);
        assert.match(body, /_syncBrightnessForMachineState\(\);/);
        assert.doesNotMatch(body.split('_syncBrightnessForMachineState();')[0], /\bif\b|\breturn\b/,
            'the check must not sit behind a condition');
    });

    test('the host restores on any state that is not sleeping, so a warm-up after a wake is lit', () => {
        const body = squash(dartBody(readReaFile(DISPLAY_DART).text, 'void _syncBrightnessForMachineState()'));
        const branches = [...body.matchAll(/MachineState\.(\w+)/g)].map((m) => m[1]);
        assert.deepEqual(branches, ['sleeping'], `the check names other states: ${branches.join(', ')}`);
        assert.match(body, /^if \(_currentMachineState == MachineState\.sleeping\) \{/);
        assert.match(body, /\} else if \(_requestedBrightness == 0 && _preSleepBrightness > 0\) \{/);
        assert.match(body, /setBrightness\(_preSleepBrightness\)/);
        assert.match(body, /if \(_requestedBrightness > 0\) \{ _preSleepBrightness = _requestedBrightness; \}/);
    });

    test('a return of the app to the front runs the same check', () => {
        const body = squash(dartBody(readReaFile(DISPLAY_DART).text, 'Future<void> onAppResumed()'));
        assert.match(body, /_syncBrightnessForMachineState\(\);/);
    });

    test('the skin sees a restore edge on every state that can follow sleep, warm-up states included', () => {
        const after = MACHINE_STATES.filter((state) => state !== MACHINE_STATE.SLEEPING);
        for (const state of after) {
            assert.equal(deriveDisplayAction(MACHINE_STATE.SLEEPING, state), DISPLAY_ACTION.RESTORE, state);
        }
        for (const state of [MACHINE_STATE.BOOTING, MACHINE_STATE.HEATING]) {
            assert.ok(after.includes(state), `${state} is not a machine state`);
        }
    });
});
