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

const STEPPED_FUNCTION = /(?<![\w-])(round|mod|rem)\(/g;

function cssBlocks(file, text) {
    if (file.endsWith('.css')) return [text];
    const out = [];
    const opener = file.endsWith('.html') ? /<style[^>]*>/g : /\bcss`/g;
    const closer = file.endsWith('.html') ? '</style>' : '`';
    for (const match of text.matchAll(opener)) {
        const start = match.index + match[0].length;
        const end = text.indexOf(closer, start);
        out.push(text.slice(start, end < 0 ? text.length : end));
    }
    return out;
}

function supportsRanges(css) {
    const ranges = [];
    for (const match of css.matchAll(/@supports([^{]*)\{/g)) {
        let depth = 1;
        let at = match.index + match[0].length;
        while (depth > 0 && at < css.length) {
            if (css[at] === '{') depth += 1;
            else if (css[at] === '}') depth -= 1;
            at += 1;
        }
        ranges.push({ from: match.index, body: match.index + match[0].length, to: at, condition: match[1] });
    }
    return ranges;
}

function ungatedSteppedValues(css) {
    const ranges = supportsRanges(css);
    const found = [];
    for (const match of css.matchAll(STEPPED_FUNCTION)) {
        const inCondition = ranges.some((r) => match.index > r.from && match.index < r.body);
        const gated = inCondition || ranges.some((r) => match.index > r.body && match.index < r.to
            && r.condition.includes(`${match[1]}(`) && !/\bnot\b/.test(r.condition));
        if (!gated) found.push(match[1]);
    }
    return found;
}

function styleFiles(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...styleFiles(full));
        else if (entry.name.endsWith('.css')) out.push(full);
    }
    return out;
}

const SHIPPED_STYLES = Object.freeze([...SHIPPED, ...styleFiles(path.join(REPO, 'styles'))]);

describe('the shipped styles use no CSS function that a Chromium 114 WebView lacks', () => {
    test('the check finds a stepped value outside a gate and passes one inside it', () => {
        assert.deepEqual(ungatedSteppedValues('.a { width: round(down, 3px, 1px); }'), ['round']);
        assert.deepEqual(ungatedSteppedValues('.a { width: calc(mod(7px, 2px) + rem(7px, 3px)); }'), ['mod', 'rem']);
        assert.deepEqual(ungatedSteppedValues(
            '@supports (width: round(down, 1px, 1px)) { .a { width: round(down, 3px, 1px); } }'), []);
        assert.deepEqual(ungatedSteppedValues(
            '@supports (width: mod(1px, 1px)) { .a { width: round(down, 3px, 1px); } }'), ['round']);
        assert.deepEqual(ungatedSteppedValues('.a { --b: var(--ui-round); }'), []);
        assert.deepEqual(ungatedSteppedValues(
            '@supports not (width: round(down, 1px, 1px)) { .a { width: round(down, 3px, 1px); } }'), ['round']);
        assert.deepEqual(cssBlocks('a.js', 'const x = round(2); const s = css`.a { width: round(1px, 1px); }`;')
            .flatMap(ungatedSteppedValues), ['round']);
    });

    test('every round, mod and rem in shipped CSS sits inside an @supports gate for it', () => {
        assert.ok(SHIPPED_STYLES.some((f) => f.endsWith('tokens.css')), 'the token sheet was not read');
        const found = [];
        let blocks = 0;
        for (const file of SHIPPED_STYLES) {
            for (const css of cssBlocks(file, readFileSync(file, 'utf8'))) {
                blocks += 1;
                for (const name of ungatedSteppedValues(css)) {
                    found.push(`${path.relative(REPO, file)} ${name}() (Chromium 125)`);
                }
            }
        }
        assert.ok(blocks > 100, `only ${blocks} style blocks were read`);
        assert.deepEqual(found, []);
    });
});
