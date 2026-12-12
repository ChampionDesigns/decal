import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));

const NEWER_THAN_FLOOR = Object.freeze([
    Object.freeze({ name: 'Object.groupBy', chromium: 117, pattern: /\bObject\.groupBy\s*\(/ }),
    Object.freeze({ name: 'Map.groupBy', chromium: 117, pattern: /\bMap\.groupBy\s*\(/ }),
    Object.freeze({ name: 'Promise.withResolvers', chromium: 119, pattern: /\bPromise\.withResolvers\s*\(/ }),
    Object.freeze({ name: 'Array.fromAsync', chromium: 121, pattern: /\bArray\.fromAsync\s*\(/ }),
    Object.freeze({
        name: 'Set composition methods',
        chromium: 122,
        pattern: /\.(?:union|intersection|difference|symmetricDifference|isSubsetOf|isSupersetOf|isDisjointFrom)\s*\(/,
    }),
    Object.freeze({ name: 'Iterator helpers', chromium: 122, pattern: /\bIterator\.from\s*\(|\.values\(\)\s*\.(?:map|filter|take|drop|toArray)\s*\(/ }),
    Object.freeze({ name: 'URL.parse', chromium: 126, pattern: /\bURL\.parse\s*\(/ }),
    Object.freeze({ name: 'Promise.try', chromium: 128, pattern: /\bPromise\.try\s*\(/ }),
    Object.freeze({ name: 'RegExp.escape', chromium: 136, pattern: /\bRegExp\.escape\s*\(/ }),
]);

const SAMPLES = Object.freeze({
    'Object.groupBy': 'const g = Object.groupBy(list, by);',
    'Map.groupBy': 'const g = Map.groupBy(list, by);',
    'Promise.withResolvers': 'const { promise } = Promise.withResolvers();',
    'Array.fromAsync': 'await Array.fromAsync(stream);',
    'Set composition methods': 'const both = left.intersection(right);',
    'Iterator helpers': 'const ids = map.values().map((r) => r.id);',
    'URL.parse': 'const u = URL.parse(text);',
    'Promise.try': 'await Promise.try(run);',
    'RegExp.escape': 'new RegExp(RegExp.escape(word));',
});

function scriptFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...scriptFiles(full));
        else if (entry.name.endsWith('.js')) out.push(full);
    }
    return out;
}

const SHIPPED = Object.freeze([...scriptFiles(path.join(REPO, 'src')), path.join(REPO, 'index.html')]);

describe('the skin runs in a tablet WebView that is older than the newest Chrome', () => {
    test('every rule catches the call it names', () => {
        for (const rule of NEWER_THAN_FLOOR) {
            assert.match(SAMPLES[rule.name], rule.pattern, rule.name);
        }
        const older = 'const first = items.at(0); const s = new Set(a); const u = new URL(text); Object.hasOwn(o, k);';
        for (const rule of NEWER_THAN_FLOOR) assert.doesNotMatch(older, rule.pattern, rule.name);
    });

    test('the shipped scripts call no API that a Chromium 114 WebView lacks', () => {
        assert.ok(SHIPPED.length > 100, `only ${SHIPPED.length} files were read`);
        const found = [];
        for (const file of SHIPPED) {
            const lines = readFileSync(file, 'utf8').split('\n');
            lines.forEach((line, index) => {
                for (const rule of NEWER_THAN_FLOOR) {
                    if (rule.pattern.test(line)) {
                        found.push(`${path.relative(REPO, file)}:${index + 1} ${rule.name} (Chromium ${rule.chromium})`);
                    }
                }
            });
        }
        assert.deepEqual(found, []);
    });
});
