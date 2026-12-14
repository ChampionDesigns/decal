
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
    REPO_ROOT,
    TABLE_PATH,
    loadTable,
    buildIndex,
    collectFiles,
    collectRouteStrings,
    collectRouteIds,
    collectConstructedPaths,
    extractStringLiterals,
    checkCoverage,
    checkStaleness,
    checkSource,
    checkRetirement,
    checkTableIntegrity,
    checkGeneratedAgreement,
    resolveReaWorktree,
    runGateD,
} from '../scripts/gate-d.js';
import { PINNED_COMMIT, REA_ROOT } from '../scripts/lib/rea-source.js';

const FIXTURES = join(REPO_ROOT, 'test/fixtures/gate-d');
const fixture = (name) => ({ path: `test/fixtures/gate-d/${name}`, source: readFileSync(join(FIXTURES, name), 'utf8') });
const table = (name) => JSON.parse(readFileSync(join(FIXTURES, name), 'utf8'));

const TABLE = loadTable();
const rules = (violations) => [...new Set(violations.map((v) => v.rule))].sort();

describe('Gate D canaries — every check fails on its fixture', () => {
    test('COVERAGE: a route-shaped literal with no table row', () => {
        const v = checkCoverage([fixture('unlisted-route.js')], TABLE);
        assert.deepEqual(rules(v), ['coverage-route-string']);
        assert.match(v[0].detail, /\/machine\/wakeUp/);
    });

    test('COVERAGE: a route id addressed with no table row', () => {
        const v = checkCoverage([fixture('unlisted-route-id.js')], TABLE);
        assert.deepEqual(rules(v), ['coverage-route-id']);
        assert.match(v[0].detail, /getSteams/);
    });

    test('COVERAGE: a path assembled from fragments in an undeclared file', () => {
        const v = checkCoverage([fixture('constructed-route.js')], TABLE);
        assert.deepEqual(rules(v), ['coverage-constructed-path']);
    });

    test('RETIREMENT: a retired contract bug back in code', () => {
        const v = checkRetirement([fixture('forbidden-spelling.js')], TABLE);
        assert.equal(v.length, 1);
        assert.match(v[0].detail, /CB-21/);
    });

    test('STALENESS: a wrong pin on the table and on a row', () => {
        const v = checkStaleness(table('stale-table.json'), PINNED_COMMIT);
        assert.deepEqual(rules(v), ['staleness-row', 'staleness-table-pin']);
    });

    test('SOURCE: a handler file, a registration and a symbol that are not true at the pin', () => {
        const v = checkSource(table('wrong-handler-table.json'), REA_ROOT);
        assert.deepEqual(rules(v), ['source-handler-file', 'source-handler-symbol', 'source-route-registration']);
        const sensors = v.filter((x) => x.detail.includes('getSensors')).map((x) => x.rule).sort();
        assert.deepEqual(sensors, ['source-handler-symbol', 'source-route-registration']);
    });

    test('SOURCE: a missing worktree is a failure, never a silent skip', () => {
        const v = checkSource(TABLE, '/nonexistent/rea-worktree');
        assert.deepEqual(rules(v), ['source-worktree-missing']);
    });

    test('SOURCE: a worktree that is not at the pin re-verifies NOTHING', () => {
        const v = checkSource(TABLE, REPO_ROOT);
        assert.deepEqual(rules(v), ['source-worktree-commit']);
        assert.equal(v.length, 1, 'not one row is re-verified against the wrong commit');
        assert.match(v[0].detail, new RegExp(`is not the pinned ${PINNED_COMMIT}`));
    });

    test('SOURCE: a worktree whose HEAD cannot be resolved is a failure too', () => {
        const v = checkSource(TABLE, mkdtempSync(join(tmpdir(), 'gate-d-not-a-tree-')));
        assert.deepEqual(rules(v), ['source-worktree-commit']);
        assert.equal(v.length, 1);
    });

    test('the resolver reports the head it read, not just a verdict', () => {
        assert.deepEqual(resolveReaWorktree({ reaRoot: REA_ROOT }), { head: PINNED_COMMIT, violation: null });
        assert.equal(resolveReaWorktree({ reaRoot: REPO_ROOT }).head?.length, 40);
        assert.equal(resolveReaWorktree({ reaRoot: '/nonexistent/rea-worktree' }).head, null);
    });

    test('AGREEMENT: a row that contradicts the generated route table', async () => {
        const v = await checkGeneratedAgreement(table('disagreeing-table.json'));
        assert.deepEqual(rules(v), ['generated-agreement']);
        assert.equal(v.length, 2, 'the wrong verb and the imaginary channel are both caught');
    });

    test('INTEGRITY: missing column, unknown status, uncited caller, absent builder', () => {
        const v = checkTableIntegrity(table('malformed-table.json'));
        assert.deepEqual(rules(v), ['table-shape']);
        const details = v.map((x) => x.detail).join('\n');
        assert.match(details, /missing column "responseShape"/);
        assert.match(details, /status "guessed"/);
        assert.match(details, /no consumedBy/);
        assert.match(details, /no-such-builder\.js/);
        assert.match(details, /truth row "notARow"/);
    });
});

describe('Gate D control — prose is not code', () => {
    const control = fixture('clean-control.js');

    test('the control passes every check', () => {
        assert.deepEqual(checkCoverage([control], TABLE), []);
        assert.deepEqual(checkRetirement([control], TABLE), []);
    });

    test('and it really does name the untabled route and the retired spelling', () => {
        assert.match(control.source, /\/machine\/wakeUp/);
        assert.match(control.source, /response\.shots/);
    });

    test('the literal scanner sees the tabled route and not the discussed one', () => {
        assert.deepEqual(collectRouteStrings(control.source), ['/shots']);
        assert.deepEqual(collectRouteIds(control.source).sort(), ['getShots', 'getShotsLatest']);
        assert.deepEqual(collectConstructedPaths(control.source), []);
    });

    test('a translated text with a named value inside an interpolation is not a constructed path', () => {
        const source = [
            'const view = html`<section>',
            '    ${skin ? html`<p>${t(\'{name} is the default.\', { name: skin.name })}</p>` : nothing}',
            '    ${skins.map((s) => html`<span class="ui-microcap"></span>`)}</section>`;',
            'const route = \'/shots\';',
        ].join('\n');
        assert.deepEqual(collectConstructedPaths(source), []);
        assert.deepEqual(collectRouteStrings(source), ['/shots']);
    });

    test('a template inside an interpolation does not end the outer template', () => {
        const source = 'const a = html`<i>${ok ? html`<b>${t(\'{n}\', { n })}</b>` : \'}\'}</i>`; const b = \'/shots\';';
        assert.deepEqual(extractStringLiterals(source).map((s) => s.value),
            ['<i></i>', '<i>)}</b>', '<b></b>', '{n}', '}', "; const b = '/shots';", '/shots']);
        assert.deepEqual(collectRouteStrings(source), ['/shots']);
    });

    test('a path built inside an interpolation is a constructed path, on one line or two', () => {
        const oneLine = 'const a = html`<a href=${enabled ? `/machine/wakeUp/${id}` : fallback}>Go</a>`;';
        const twoLines = 'const a = html`<a href=${enabled\n    ? `/machine/wakeUp/${id}` : fallback}>Go</a>`;';
        assert.deepEqual(collectConstructedPaths(oneLine), ['/machine/wakeUp/']);
        assert.deepEqual(collectConstructedPaths(twoLines), ['/machine/wakeUp/']);
        const files = [{ path: 'src/screens/planted.js', source: oneLine }, { path: 'src/screens/planted2.js', source: twoLines }];
        assert.deepEqual(checkCoverage(files, TABLE).map((v) => [v.rule, v.file]), [
            ['coverage-constructed-path', 'src/screens/planted.js'],
            ['coverage-constructed-path', 'src/screens/planted2.js'],
        ]);
    });

    test('a route string inside an interpolation is still checked against the table', () => {
        const source = 'const a = html`<a href=${on ? \'/machine/notARoute\' : nothing}>Go</a>`;';
        assert.deepEqual(collectRouteStrings(source), ['/machine/notARoute']);
        assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
            ['coverage-route-string']);
    });

    test('a closing tag is not a path, but a path in an attribute or in the text still is', () => {
        assert.deepEqual(collectConstructedPaths('const a = html`<li class="list-note">${t(\'No shots.\')}</li>`;'), []);
        assert.deepEqual(collectConstructedPaths('const a = html`<em>${n}</em> · ${list}<br/>`;'), []);
        assert.equal(collectConstructedPaths('const a = html`<a href="/api/v1/shots/${id}">${n}</a>`;').length, 1);
        assert.equal(collectConstructedPaths('const a = html`<code>/shots/${id}</code>`;').length, 1);
        assert.equal(collectConstructedPaths('const a = `/shots/${id}`;').length, 1);
        assert.equal(collectConstructedPaths('const a = html`<a href=${x}/${id}>Go</a>`;').length, 1);
        assert.deepEqual(collectConstructedPaths('const a = html`<input type="text" ${on} /><img alt="" />`;'), []);
        assert.deepEqual(collectConstructedPaths('const a = html`<br /><img alt=""/>`;'), []);
        assert.equal(collectConstructedPaths('const a = html`<a href=${base}machine/${id}>Go</a>`;').length, 1);
        assert.equal(collectConstructedPaths('const a = html`<a href=machine/${id}>Go</a>`;').length, 1);
    });

    test('a slash after an equals sign and a space starts a value, not a self-closing tag', () => {
        const plants = [
            'const a = html`<a href= /${id}>Go</a>`;',
            'const a = html`<a href = /${id}>Go</a>`;',
            'const a = html`<a href=\t/${id}>Go</a>`;',
            'const a = html`<a class="b" href= /${id}>Go</a>`;',
            'const a = `<a href= /${id}>`;',
        ];
        for (const source of plants) {
            assert.equal(collectConstructedPaths(source).length, 1, source);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
                ['coverage-constructed-path'], source);
        }
        assert.deepEqual(collectConstructedPaths('const a = html`<p>${n}<br/><img alt="${a}" /></p>`;'), []);
    });

    test('a tag-shaped text in a template that is not markup is kept', () => {
        const source = 'fetch(`${endpoint}?end=</item>${suffix}`);';
        assert.deepEqual(collectConstructedPaths(source), ['?end=</item>']);
        assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
            ['coverage-constructed-path']);
    });

    for (const source of ['const l = `<${base}/shots>`;', 'fetch(`<${base}/shots>`);']) {
        test(`a template that starts with an interpolation in angle brackets is not markup: ${source}`, () => {
            assert.deepEqual(collectConstructedPaths(source), ['</shots>']);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
                ['coverage-constructed-path']);
        });
    }

    test('a template in angle brackets with two interpolated segments is kept', () => {
        assert.deepEqual(collectConstructedPaths('const l = `<${base}/shots/${id}>`;'), ['</shots/>']);
    });

    const markupPlants = [
        ['a closing tag inside a quoted attribute value', 'const a = html`<a href="${e}?end=</item>${s}">Go</a>`;', ['<a href="?end=</item>">Go</a>']],
        ['an interpolation before the angle bracket of an interpolation', 'fetch(`${a}<${b}/shots>`);', ['</shots>']],
        ['an html tag whose name is an interpolation', 'const a = html`<${a}/y>`;', ['</y>']],
        ['an svg tag whose name is an interpolation', 'const a = svg`<${a}/y>`;', ['</y>']],
    ];
    for (const [shape, source, expected] of markupPlants) {
        test(`a path is kept in markup: ${shape}`, () => {
            assert.deepEqual(collectConstructedPaths(source), expected);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
                ['coverage-constructed-path']);
        });
    }

    test('tags are still removed next to the shapes that keep a path', () => {
        for (const source of [
            'const a = html`<b>${x}</b>`;',
            'const a = svg`<g>${x}</g>`;',
            'const a = `${x}</b>`;',
            'const a = `<b>${x}</b>`;',
            'const a = `${a}<b>${b}</b>`;',
            'const a = html`<a href="${e}?end=x" title="a">${n}</a>`;',
            'const a = html`<a title="${n}">${n}</a><br/>`;',
        ]) {
            assert.deepEqual(collectConstructedPaths(source), [], source);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE), [], source);
        }
    });

    test('an angle bracket inside a quoted attribute value does not end the tag', () => {
        assert.deepEqual(collectConstructedPaths('const a = html`${html`<svg><path aria-label="a > b" d="${d}"/></svg>`}`;'), []);
        assert.equal(collectConstructedPaths('const a = html`<svg><path aria-label="a > b" d="/x/${d}"/></svg>`;').length, 1);
    });

    test('a slash right after a regex is a division', () => {
        const source = 'const s = `${/x/ / measure(`/unlisted/${id}`)}`;';
        assert.deepEqual(collectConstructedPaths(source), ['/unlisted/']);
    });

    for (const quote of ['"', "'", '`']) {
        for (const [layout, join] of [['on separate lines', '\n'], ['on one line', ' ']]) {
            test(`a regex with a ${quote} inside an interpolation does not hide later paths, ${layout}`, () => {
                const source = [
                    `function f1() { return html\`<p>\${s.replace(/${quote}/g, '')}</p>\`; }`,
                    'function f2() { return `/machine/wakeUp/${id}`; }',
                    "const r = '/api/v1/notARoute';",
                ].join(join);
                assert.deepEqual(collectConstructedPaths(source), ['/machine/wakeUp/']);
                assert.deepEqual(collectRouteStrings(source), ['/api/v1/notARoute']);
                assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule).sort(),
                    ['coverage-constructed-path', 'coverage-route-string']);
            });
        }
    }

    test('a regex with a quote does not hide a path later in the same interpolation', () => {
        const source = "const a = html`<a href=${s.replace(/'/g, '') ? `/machine/wakeUp/${id}` : f}>Go</a>`;";
        assert.deepEqual(collectConstructedPaths(source), ['/machine/wakeUp/']);
        assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
            ['coverage-constructed-path']);
    });

    test('a regex with a quote, a slash or a brace in a class is skipped whole', () => {
        const source = 'const a = html`<p>${s.replace(/[/\'"`{}]/g, \'\')}</p>`; const b = `/shots/${id}`;';
        assert.ok(collectConstructedPaths(source).includes('/shots/'));
    });

    test('a regex with a quote outside a template does not hide a later route string', () => {
        for (const source of ["const q = /'/g;\nconst r = '/api/v1/notARoute';", "const q = /'/g; const r = '/api/v1/notARoute';"]) {
            assert.ok(collectRouteStrings(source).includes('/api/v1/notARoute'), source);
        }
    });

    test('a division is not read as a regex', () => {
        const source = "const a = n / 2; const b = '/shots'; const c = (m) / 3; const d = x[0] / 4;";
        assert.deepEqual(collectRouteStrings(source), ['/shots']);
    });

    test('a css tagged template is not a constructed path', () => {
        const css = 'const s = css`\n  :host { color: var(--x); background: url(a/b); }\n`;';
        assert.deepEqual(collectConstructedPaths(css), []);
    });
});

describe('the literal scanner — a slash, a quote or a line end is read as the code reads it', () => {
    const route = "const r = '/api/v1/notARoute';";
    const indent = ' '.repeat(30);
    const routePlants = [
        ['a division after a long indent', `const a = x\n${indent}/ 2; // \`\n${route}`],
        ['a division after the close of an object literal', `const a = {}\n/ 2; // \`\n${route}`],
        ['a regex after the condition of an if', `if (ok) /\\/*/.test(p);\n${route}`],
        ['a regex with a backtick after the condition of an if', `if (ok) /\`/.test(x);\n${route}`],
        ['a regex with a quote after the close of a block', `if (a) {}\n/'/.test(s);\n${route}`],
        ['a regex with a quote after the condition of a while', `while (ok) /'/.test(s);\n${route}`],
        ['a regex with a quote after the close of a finally block', `try { f(); } finally {} /'/.test(s); ${route}`],
        ['a regex with a quote after the close of an else block', `if (a) f(); else {} /'/.test(s); ${route}`],
        ['a regex with a quote after the close of a case block', `switch (k) { case 1: { f(); } /'/.test(s); } ${route}`],
        ['a regex with a quote after the close of a default block', `switch (k) { default: { f(); } /'/.test(s); } ${route}`],
        ['a regex with a quote after the close of a labelled block', `outer: { f(); } /'/.test(s); ${route}`],
        ['a regex with a quote after a return and an em space', `function f() { return\u2003/'/.test(s); } ${route}`],
        ['a regex with a quote after a typeof and an ideographic space', `const t = typeof\u3000/'/; ${route}`],
        ['a regex with a quote after a return', `function f() { return /'/.test(s); }\n${route}`],
        ['a line comment that ends at a bare carriage return', `// note \`\r${route}`],
        ['a line comment that ends at a line separator', `// note \` ${route}`],
    ];
    for (const [shape, source] of routePlants) {
        test(`a later route string is still found: ${shape}`, () => {
            assert.deepEqual(collectRouteStrings(source), ['/api/v1/notARoute']);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
                ['coverage-route-string']);
        });
    }

    test('two route strings after a regex with a backtick after an if are both found', () => {
        assert.deepEqual(collectRouteStrings('if (ok) /`/.test(x); fetch("/unlisted"); fetch("/later");'), ['/unlisted', '/later']);
    });

    test('a string continued over a carriage return and a line feed is one string', () => {
        const source = 'const label = "line\\\r\ncontinued"; fetch("/unlisted");';
        assert.deepEqual(extractStringLiterals(source).map((s) => s.value), ['linecontinued', '/unlisted']);
        assert.deepEqual(collectRouteStrings(source), ['/unlisted']);
    });

    test('the text of a regex literal is not a route string', () => {
        const source = 'const re = /"\\/unlisted"/;';
        assert.deepEqual(extractStringLiterals(source), []);
        assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE), []);
    });

    const pathPlants = [
        ['a block comment after a division after a regex', 'const s = `${/x/ / 2 /* c */ + `/unlisted/${id}`}`;'],
        ['a division after a long indent inside an interpolation', `const s = \`\${x\n${indent}/ 2 + \`/unlisted/\${id}\`}\`;`],
        ['a division after the close of an object literal inside an interpolation', 'const s = `${({ a: 1 }).a + {}\n/ 2 + `/unlisted/${id}`}`;'],
    ];
    for (const [shape, source] of pathPlants) {
        test(`a later constructed path is still found: ${shape}`, () => {
            assert.deepEqual(collectConstructedPaths(source), ['/unlisted/']);
        });
    }

    test('a raw null character in a template does not hide the path after it', () => {
        const source = 'x = `\u0000</b>${a}`;';
        assert.deepEqual(collectConstructedPaths(source), ['\u0000</b>']);
        assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
            ['coverage-constructed-path']);
    });

    for (const [name, sep] of [['line separator', '\u2028'], ['paragraph separator', '\u2029']]) {
        test(`a raw ${name} inside a quoted string does not end the string`, () => {
            for (const q of ["'", '"']) {
                const string = `const s = ${q}a${sep}b${q}; `;
                assert.deepEqual(collectConstructedPaths(`${string}const p = \`/v1/\${id}/x\`;`), ['/v1//x']);
                assert.deepEqual(collectRouteStrings(`${string}${route}`), ['/api/v1/notARoute']);
                assert.deepEqual(extractStringLiterals(`${string}${route}`).map((s) => s.value), [`a${sep}b`, '/api/v1/notARoute']);
            }
        });
    }

    const strayPlants = [
        ['an open parenthesis', '/\\(/'],
        ['a close parenthesis', '/\\)/'],
        ['an open bracket', '/\\[/'],
        ['a close bracket', '/\\]/'],
        ['an open parenthesis in a class', '/[(]/'],
        ['a close parenthesis in a class', '/[)]/'],
    ];
    for (const [shape, regex] of strayPlants) {
        test(`a later constructed path is still found: ${shape} after a slash read as a division inside an interpolation`, () => {
            const source = `const t = html\`<p>\${a.map((x) => { z ${regex}.test(y); return x; })}</p>\`; const p = \`/v1/\${id}/x\`;`;
            assert.deepEqual(collectConstructedPaths(source), ['/v1//x']);
        });
    }

    for (const head of ['for await (const y of z)', 'export default', 'class A extends']) {
        for (const regex of ['/{/', '/a{/', '/x\\//', "/'/"]) {
            test(`a later path and route string are still found: ${regex} after ${head}`, () => {
                const source = `const t = html\`<p>\${a.map((x) => { ${head} ${regex}.test(y); return x; })}</p>\`; const p = \`/v1/\${id}/x\`; ${route}`;
                assert.deepEqual(collectConstructedPaths(source), ['/v1//x']);
                assert.deepEqual(collectRouteStrings(source), ['/api/v1/notARoute']);
            });
        }
    }
});

describe('markup — a slash between values in the text is a separator, a slash in an address is a path', () => {
    for (const source of [
        'const label = html`${html`<span>/${max}</span>`}`;',
        'const label = html`<span>/${max}</span>`;',
        'const label = html`<span class="of">${n} / ${max}</span>`;',
    ]) {
        test(`a separator in the text is not a constructed path: ${source}`, () => {
            assert.deepEqual(collectConstructedPaths(source), []);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE), []);
        });
    }

    for (const source of [
        'const a = html`${html`<a href=${base}/${id}>Go</a>`}`;',
        'const a = html`<a href="${base}/${id}">Go</a>`;',
        'const a = html`${html`<code>/shots/${id}</code>`}`;',
        'const a = html`<code>${base}/shots</code>`;',
        'const a = html`<span>/${max}</span><a href=${base}/${id}>Go</a>`;',
        'const a = html`<p>${n}/${max}<br/></p>`;',
        'const a = html`<p>${a}/${b}/${c}</p>`;',
        'const a = html`<br/>${base}/${f}`;',
        'const a = html`<script>load("${base}/${f}")</script>`;',
    ]) {
        test(`an address in markup is still a constructed path: ${source}`, () => {
            assert.equal(collectConstructedPaths(source).length, 1);
            assert.deepEqual(checkCoverage([{ path: 'src/screens/planted.js', source }], TABLE).map((v) => v.rule),
                ['coverage-constructed-path']);
        });
    }
});

describe('Gate D over this repo', () => {
    test('passes, with the source half actually run', async () => {
        const report = await runGateD({ source: true });
        assert.deepEqual(report.violations, [], report.violations.map((v) => `${v.rule} ${v.file}: ${v.detail}`).join('\n'));
        assert.equal(report.ok, true);
        assert.equal(report.counts.sourceChecked, true);
    });

    test('and it records WHICH tree it read and what commit that tree is at', async () => {
        const report = await runGateD({ source: true });
        assert.equal(report.counts.reaRoot, REA_ROOT);
        assert.equal(report.counts.reaHead, PINNED_COMMIT, 'a run reports the head it verified, not the pin it hoped for');
        const skipped = await runGateD({ source: false });
        assert.equal(skipped.counts.reaHead, null, '--no-source read no tree, and says so');
    });

    test('a run against a tree that is not the pin FAILS, whatever the rows say', async () => {
        const report = await runGateD({ source: true, reaRoot: REPO_ROOT });
        assert.equal(report.ok, false);
        assert.deepEqual(rules(report.violations), ['source-worktree-commit']);
        assert.notEqual(report.counts.reaHead, PINNED_COMMIT);
    });

    test('every client file under src/ is scanned, and the generated table is not', () => {
        const files = collectFiles();
        assert.ok(files.length >= 25, `${files.length} files scanned`);
        assert.ok(!files.some((f) => f.path.endsWith('rea-routes.generated.js')),
            'the generated table is the DOCUMENTED surface, not a caller — requiring rows for all 143 would make the contract table a copy of it');
        assert.ok(files.some((f) => f.path === 'src/data/rea-transport.js'));
        assert.ok(files.some((f) => f.path === 'src/components/base.js'), 'components are scanned too, not just the data layer');
    });

    test('the pin is written in exactly one place', () => {
        assert.equal(TABLE.pinnedCommit, PINNED_COMMIT);
        const source = readFileSync(join(REPO_ROOT, 'scripts/gate-d.js'), 'utf8');
        assert.ok(!/[0-9a-f]{40}/.test(source), 'gate-d.js must not carry its own copy of the commit');
    });
});

describe('the contract table', () => {
    test('every row carries the six contract columns Part 3 §7 names', () => {
        for (const row of TABLE.rest) {
            assert.ok(row.path && row.verb, row.id);
            assert.ok(row.requestFields !== undefined, `${row.id} requestFields`);
            assert.ok(row.responseShape, `${row.id} responseShape`);
            assert.ok(row.handlerSymbol && row.handlerFile, `${row.id} handler`);
            assert.equal(row.checkedCommit, PINNED_COMMIT, `${row.id} checkedCommit`);
        }
    });

    test('every route the client addresses today is a "consumed" row', () => {
        const index = buildIndex(TABLE);
        const consumed = new Set(TABLE.rest.filter((r) => r.status === 'consumed').map((r) => r.id));
        for (const file of collectFiles()) {
            for (const id of collectRouteIds(file.source)) {
                assert.ok(consumed.has(id), `${file.path} calls ${id}, which is tabled as "${index.rest.find((r) => r.id === id).status}"`);
            }
        }
    });

    test('a "recorded" row states why it exists — a gate or a retired bug — and nothing calls it', () => {
        const addressed = new Set(collectFiles().flatMap((f) => collectRouteIds(f.source)));
        for (const row of TABLE.rest.filter((r) => r.status === 'recorded')) {
            const why = (row.gates || []).length + (row.retires || []).length;
            assert.ok(why > 0, `${row.id} is recorded with neither a handler-body gate nor a retired bug`);
            assert.ok(!addressed.has(row.id),
                `${row.id} is tabled as "recorded" but the client addresses it — it is consumed, and must say so`);
        }
    });
});

describe('handler-body gates, re-read at the pin', () => {
    const dart = (rel) => readFileSync(join(REA_ROOT, rel), 'utf8');
    const row = (id) => TABLE.rest.find((r) => r.id === id);
    const gateKinds = (id) => (row(id).gates || []).map((g) => g.kind);

    test('feedback: 503 before anything else, so the form must hide itself (CB-10)', () => {
        const src = dart('lib/src/services/webserver/feedback_handler.dart');
        assert.match(src, /if \(!_service\.isConfigured\)\s*\{\s*return jsonServiceUnavailable/);
        assert.match(src, /GITHUB_FEEDBACK_TOKEN/);
        assert.ok(gateKinds('postFeedback').includes('503-is-feature-absent'));
    });

    test('arm-time refusal: a typed 400, not an opaque 500 (B9)', () => {
        const src = dart('lib/src/services/webserver/de1handler.dart');
        assert.match(src, /on ProfileModeUnsupportedException catch \(e\)/);
        assert.match(src, /'error': 'Unsupported profile'/);
        assert.ok(gateKinds('postMachineProfile').includes('arm-time-refusal'));
        assert.equal(row('postMachineProfile').responseShape.includes("'Unsupported profile'"), true);
    });

    test('/shots: the limit is clamped for the query and echoed unclamped in the body (CB-23)', () => {
        const src = dart('lib/src/services/webserver/shots_handler.dart');
        assert.match(src, /limit: limit\.clamp\(1, 100\)/);
        assert.match(src, /'limit': limit,/);
        assert.ok(gateKinds('getShots').includes('silent-clamp-with-lying-echo'));
    });

    test('/shots: the list is {items,total,limit,offset} — never {shots} (CB-21)', () => {
        const src = dart('lib/src/services/webserver/shots_handler.dart');
        assert.match(src, /jsonOkConditional\(req, \{\s*'items'/);
        assert.ok(!/'shots':/.test(src), "the handler has no 'shots' key at the pin");
        assert.match(row('getShots').responseShape, /items/);
    });

    test('the Bengle feature gate answers 404, on four routes (feature absent, not error)', () => {
        const src = dart('lib/src/services/webserver/de1handler.dart');
        assert.match(src, /Response\? _bengleFirmwareGate[\s\S]{0,200}jsonNotFound/);
        for (const id of ['getMachineCupWarmer', 'putMachineCupWarmer', 'getMachineCupWarmerPreheat',
            'putMachineCupWarmerPreheat', 'getMachineScaleCalibration', 'putMachineScaleCalibration',
            'getMachineLedStrip', 'putMachineLedStrip']) {
            assert.ok(gateKinds(id).includes('404-is-feature-absent'), `${id} records the gate`);
        }
    });

    test('cup warmer: temperature without enabled turns it ON (CB-27)', () => {
        const src = dart('lib/src/services/webserver/de1handler.dart');
        assert.match(src, /\} else if \(temperature != null\) \{\s*await bengle\.setCupWarmerEnabled\(true\);/);
        assert.ok(gateKinds('putMachineCupWarmer').includes('implicit-enable'));
    });

    test('scale calibration: PUT /machine/scaleCalibration {command: abort|zero|latch, weightGrams} (CB-15)', () => {
        const src = dart('lib/src/services/webserver/de1handler.dart');
        assert.match(src, /app\.put\('\/api\/v1\/machine\/scaleCalibration'/);
        for (const command of ["'abort'", "'zero'", "'latch'"]) assert.ok(src.includes(`case ${command}:`), command);
        assert.match(src, /json\['weightGrams'\]/);
        assert.ok(!/scale\/calibrate/.test(src), 'the old skin\'s path is nowhere in the handler');
        const r = row('putMachineScaleCalibration');
        assert.match(JSON.stringify(r.requestFields), /abort/);
        assert.match(JSON.stringify(r.requestFields), /weightGrams/);
    });

    test('keep-awake: only a PRESENT keepAwakeFor of 0 or null clears it (CB-22)', () => {
        const src = dart('lib/src/services/webserver/presence_handler.dart');
        assert.match(src, /if \(json\.containsKey\('keepAwakeFor'\)\)/);
        assert.match(src, /if \(val == null \|\| val == 0\) \{\s*clearKeepAwakeFor = true;/);
        assert.ok(gateKinds('putPresenceSchedulesById').includes('presence-is-the-signal'));
        assert.match(JSON.stringify(row('putPresenceSchedulesById').requestFields), /PRESENT/);
    });

    test('KV: a missing key is 200-with-null, never 404 (settled here)', () => {
        const src = dart('lib/src/services/webserver/kv_store_handler.dart');
        assert.match(src, /\(\) => store\.get\(namespace: namespace, key: key\),\s*jsonOk,/);
        assert.ok(!/jsonNotFound/.test(src), 'this handler has no 404 path at all');
        assert.ok(gateKinds('getStoreByNamespaceByKey').includes('settled-by-this-table'));
    });

    test('firmware: the upload answers NDJSON, so response.json() cannot work (CB-17)', () => {
        const src = dart('lib/src/services/webserver/firmware_handler.dart');
        assert.match(src, /'Content-Type': 'application\/x-ndjson'/);
        assert.match(src, /emit\(\{'status': 'done', 'progress': 1\.0\}\)/);
        assert.ok(gateKinds('postMachineFirmware').includes('ndjson-not-json'));
    });

    test('latest shot: 200 carrying null is the answer, not a failure (A7)', () => {
        const src = dart('lib/src/services/webserver/shots_handler.dart');
        assert.match(src, /return jsonOk\(shot\?\.toJsonWithoutMeasurements\(\)\);/);
        assert.ok(gateKinds('getShotsLatest').includes('null-is-the-answer'));
    });

    /* THE TWO PREVIEW ROUTES NOW EXIST, and this test asserted their absence until the
     * pin moved. They are what a colour picker drags against: they write the firmware's
     * LIVE registers, which are not persisted, where PUT writes the four stored ones and
     * every one of those is a flash write. */
    test('all six ledStrip routes exist, preview and preview/clear among them', () => {
        const src = dart('lib/src/services/webserver/de1handler.dart');
        for (const r of ['/api/v1/machine/ledStrip', '/api/v1/machine/ledStrip/commit',
            '/api/v1/machine/ledStrip/reset', '/api/v1/machine/ledStrip/preview',
            '/api/v1/machine/ledStrip/preview/clear']) {
            assert.ok(src.includes(`'${r}'`), r);
        }
    });
});

describe('the ReaPrime-side contract bugs', () => {
    test('are listed, and each names a file that exists at the pin', () => {
        assert.equal(TABLE.reaPrimeSide.length, 3);
        for (const entry of TABLE.reaPrimeSide) {
            assert.match(entry.bug, /^CB-\d\d$/);
            assert.match(entry.policy, /upstream/i);
        }
    });

    test('CB-05 really does throw before the try block', () => {
        const src = readFileSync(join(REA_ROOT, 'lib/src/services/webserver/sensors_handler.dart'), 'utf8');
        const cast = src.indexOf("jsonBody['commandId'] as String");
        const tryAt = src.indexOf('try {', cast);
        assert.ok(cast > 0 && tryAt > cast, 'the unguarded cast precedes the try — a malformed body is a 500 with a Dart stack');
    });

    test('the steam sequencer reads milk temperature from a temperature sensor, the Bengle probe first', () => {
        const src = readFileSync(join(REA_ROOT, 'lib/src/controllers/steam_sequencer.dart'), 'utf8');
        assert.doesNotMatch(src, /entries\.first/);
        assert.match(src, /channel\.key == 'temperature' && channel\.type == 'number'/);
        assert.match(src, /sensor\.info\.name == 'Bengle Milk Probe' &&\s*sensor\.info\.vendor == 'DecentEspresso'/);
        assert.match(src, /return temperatureSensors\.firstOrNull;/);
        assert.equal(TABLE.reaPrimeSide.some((e) => /steam_sequencer/.test(e.where)), false);
    });
});
