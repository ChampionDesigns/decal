
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parseYaml, splitKey, scalarText, stripComment, YamlSubsetError } from '../scripts/lib/yaml-subset.js';
import { REA_ROOT } from '../scripts/lib/rea-source.js';
import { REST_REL, WS_REL } from '../scripts/generate-rea-routes.js';

const parse = (text) => parseYaml(text, { file: 'test.yml' });

describe('scalars', () => {
    test('plain scalars resolve by type', () => {
        assert.equal(scalarText('20'), 20);
        assert.equal(scalarText('-3'), -3);
        assert.equal(scalarText('1.5'), 1.5);
        assert.equal(scalarText('true'), true);
        assert.equal(scalarText('false'), false);
        assert.equal(scalarText('null'), null);
        assert.equal(scalarText('~'), null);
        assert.equal(scalarText(''), null);
        assert.equal(scalarText('timestamp'), 'timestamp');
    });

    test('a version-like token stays a string', () => {
        assert.equal(scalarText('3.0.3'), '3.0.3');
        assert.equal(scalarText('1.0.0'), '1.0.0');
    });

    test('OFF is a string, not a boolean — YAML 1.2, and it is a log level', () => {
        assert.equal(scalarText('OFF'), 'OFF');
        assert.equal(scalarText('on'), 'on');
        assert.equal(scalarText('no'), 'no');
    });

    test('quotes are removed and escapes applied', () => {
        assert.equal(scalarText('"200"'), '200');
        assert.equal(scalarText("'{tablet-ip}:8080'"), '{tablet-ip}:8080');
        assert.equal(scalarText('"a\\nb"'), 'a\nb');
        assert.equal(scalarText("'it''s'"), "it's");
    });
});

describe('comments', () => {
    test('a trailing comment is stripped', () => {
        assert.equal(stripComment('type: string # a comment'), 'type: string');
    });

    test('a # inside quotes survives — every $ref depends on it', () => {
        assert.equal(stripComment('$ref: "#/components/schemas/Error"'), '$ref: "#/components/schemas/Error"');
        assert.equal(stripComment("$ref: '#/channels/Devices'"), "$ref: '#/channels/Devices'");
    });

    test('a full-line comment parses away entirely', () => {
        assert.deepEqual(parse('# Machine specific API\na: 1\n'), { a: 1 });
    });
});

describe('mappings and sequences', () => {
    test('nested block mappings', () => {
        assert.deepEqual(parse('a:\n  b:\n    c: 1\n'), { a: { b: { c: 1 } } });
    });

    test('a sequence of mappings, first key on the dash line', () => {
        assert.deepEqual(
            parse('parameters:\n  - in: query\n    name: limit\n  - in: path\n    name: id\n'),
            { parameters: [{ in: 'query', name: 'limit' }, { in: 'path', name: 'id' }] },
        );
    });

    test('a quoted key keeps its text', () => {
        assert.deepEqual(parse('responses:\n  "200":\n    description: ok\n'), { responses: { 200: { description: 'ok' } } });
    });

    test('a key with an empty value is null, not an empty object', () => {
        assert.deepEqual(parse('a:\nb: 1\n'), { a: null, b: 1 });
    });

    test('splitKey ignores colons inside quotes and inside flow collections', () => {
        assert.deepEqual(splitKey('name: "Legacy: filter by ids"'), { key: 'name', rest: '"Legacy: filter by ids"' });
        assert.deepEqual(splitKey('enum: [a, b]'), { key: 'enum', rest: '[a, b]' });
        assert.equal(splitKey('just a scalar'), null);
    });

    test('a duplicate key is an error, never a silent last-wins', () => {
        assert.throws(() => parse('a: 1\na: 2\n'), YamlSubsetError);
    });
});

describe('flow collections', () => {
    test('inline sequences', () => {
        assert.deepEqual(parse('tags: [Devices]\n'), { tags: ['Devices'] });
        assert.deepEqual(parse('enum: [asc, desc]\n'), { enum: ['asc', 'desc'] });
    });

    test('an empty flow mapping', () => {
        assert.deepEqual(parse('example: {}\n'), { example: {} });
    });

    test('a flow sequence opening on its own line and spanning many', () => {
        assert.deepEqual(
            parse('enum:\n  [\n    booting,\n    busy,\n    idle,\n  ]\n'),
            { enum: ['booting', 'busy', 'idle'] },
        );
    });
});

describe('block scalars', () => {
    test('literal keeps its line breaks', () => {
        assert.equal(parse('d: |\n  one\n  two\n').d, 'one\ntwo\n');
    });

    test('folded joins lines with spaces and keeps blank lines as breaks', () => {
        assert.equal(parse('d: >\n  one\n  two\n\n  three\n').d, 'one two\nthree\n');
    });

    test('the - indicator strips the trailing newline', () => {
        assert.equal(parse('d: >-\n  one\n  two\n').d, 'one two');
    });

    test('a block scalar ends at the first line indented no further than its key', () => {
        assert.deepEqual(parse('a: |\n  text\nb: 1\n'), { a: 'text\n', b: 1 });
    });
});

describe('anchors and aliases on a value', () => {
    test('an alias reads the block that its anchor marks', () => {
        assert.deepEqual(parse('a: &base\n  x: 1\n  y: [2, 3]\nb: *base\n'), {
            a: { x: 1, y: [2, 3] },
            b: { x: 1, y: [2, 3] },
        });
    });

    test('an anchor on a scalar or a flow value keeps the value', () => {
        assert.deepEqual(parse('a: &n 5\nb: &f [1]\nc: *n\nd: *f\n'), { a: 5, b: [1], c: 5, d: [1] });
    });

    test('an alias in a sequence item', () => {
        assert.deepEqual(parse('a: &x 1\nl:\n  - *x\n  - 2\n'), { a: 1, l: [1, 2] });
    });

    test('each alias is its own copy', () => {
        const doc = parse('a: &base\n  x: 1\nb: *base\n');
        doc.b.x = 9;
        assert.equal(doc.a.x, 1);
    });

    test('a value that only starts with a star stays a plain string', () => {
        assert.deepEqual(parse('a: "*/*"\nb: */*\n'), { a: '*/*', b: '*/*' });
    });
});

describe('refusals — the subset says no rather than guessing', () => {
    const refused = [
        ['an alias before its anchor', 'b: *base\na: &base 1\n'],
        ['an anchor defined twice', 'a: &n 1\nb: &n 2\n'],
        ['an anchor on a key', '&k a: 1\n'],
        ['multi-document streams', 'a: 1\n---\nb: 2\n'],
        ['merge keys', 'a:\n  <<: *defaults\n'],
        ['explicit keys', '? a\n: 1\n'],
        ['tab indentation', 'a:\n\tb: 1\n'],
    ];
    for (const [name, text] of refused) {
        test(name, () => { assert.throws(() => parse(text)); });
    }

    test('an unterminated flow collection is an error', () => {
        assert.throws(() => parse('a: [1, 2\n'), YamlSubsetError);
    });

    test('errors name the file and the line', () => {
        try {
            parse('a: 1\n---\nb: 2\n');
            assert.fail('expected a throw');
        } catch (e) {
            assert.match(e.message, /test\.yml:2:/);
        }
    });
});

describe('the two real specs', () => {
    const rest = parseYaml(readFileSync(join(REA_ROOT, REST_REL), 'utf8'), { file: REST_REL });
    const ws = parseYaml(readFileSync(join(REA_ROOT, WS_REL), 'utf8'), { file: WS_REL });

    test('rest_v1.yml parses to the expected shape', () => {
        assert.equal(rest.openapi, '3.0.3');
        // 112 -> 120 paths and 97 -> 107 schemas at the 8fee86dd re-pin: nine paths added
        // (manifest, scale/info, scales/{id}/tare, six under grinder) and one removed
        // (machine/stopAtWeight, with its three schemas). 107 -> 109 schemas at the 2f831b54
        // re-pin: the Step Shaper block and its report. 130 -> 132 schemas at the 10ef92b3
        // re-pin: MachineStateWriteError and MachineStateRequestSupersededError. 129 -> 132 paths
        // and 132 -> 134 schemas at the 9aaf6072 re-pin: three paths added (machine/stepShaperDefaults,
        // plugins/{id}/machine-control, diagnostics/plugins), four schemas added and two removed
        // (PistonPurgeState and PistonPurgeUnsupportedError).
        assert.equal(Object.keys(rest.paths).length, 139);
        assert.equal(Object.keys(rest.components.schemas).length, 140);
        assert.ok(rest.components.schemas.ShotListItem);
        assert.ok(rest.components.schemas.StepShaper);
        assert.ok(rest.components.schemas.StepShaperReport);
        assert.ok(rest.components.schemas.MachineStateWriteError);
        assert.ok(rest.components.schemas.MachineStateRequestSupersededError);
        assert.ok(rest.components.schemas.StoreError);
        assert.ok(rest.components.schemas.DeferredImportStatus);
        assert.equal(rest.components.schemas.PistonPurgeState, undefined);
        assert.ok(rest.components.schemas.PistonPurgeStatus);
        assert.ok(rest.components.schemas.GuidedDescaleStatus);
        assert.ok(rest.components.schemas.GuidedDescaleRecord);
        assert.ok(rest.components.schemas.GroupCleaningStatus);
        assert.ok(rest.components.schemas.StartRefusal);
        assert.ok(rest.components.schemas.PistonPurgeStartError);
        for (const p of ['/api/v1/manifest', '/api/v1/scale/info', '/api/v1/scales/{id}/tare', '/api/v1/grinder/info',
            '/api/v1/machine/firmware/check', '/api/v1/data/import/{id}', '/api/v1/machine/pistonPurge',
            '/api/v1/machine/stepShaperDefaults', '/api/v1/machine/descale', '/api/v1/machine/descale/record',
            '/api/v1/machine/descale/start', '/api/v1/machine/descale/command', '/api/v1/machine/cleaning',
            '/api/v1/machine/cleaning/start', '/api/v1/machine/start-refusal']) {
            assert.ok(rest.paths[p], p);
        }
        assert.equal(rest.paths['/api/v1/machine/stopAtWeight'], undefined);
    });

    test('websocket_v1.yml parses to the expected shape', () => {
        assert.equal(ws.asyncapi, '3.1.0');
        assert.equal(Object.keys(ws.channels).length, 16);
        assert.equal(Object.keys(ws.operations).length, 20);
        assert.ok(ws.channels.AppEvents);
        assert.ok(ws.channels.GrinderSnapshot);
        assert.ok(ws.channels.ScaleSnapshotById);
        assert.equal(ws.channels.PistonPurge, undefined);
    });

    test('a deep value survives the walk intact', () => {
        const limit = rest.paths['/api/v1/shots'].get.parameters.find((p) => p.name === 'limit');
        assert.deepEqual(limit.schema, { type: 'integer', default: 20, minimum: 1, maximum: 100 });
    });

    test('the long multi-line flow enum is read whole', () => {
        const states = rest.components.schemas.MachineState.enum;
        assert.ok(Array.isArray(states));
        assert.equal(states.length, 24);
        assert.equal(states[0], 'booting');
        assert.equal(states[3], 'schedIdle');
        assert.equal(states[states.length - 1], 'waterPathRinse');
        assert.ok(states.every((s) => typeof s === 'string'));
    });

    test('the log-level enum keeps OFF as a string', () => {
        assert.ok(rest.components.schemas.ReaSettings.properties.logLevel.enum.includes('OFF'));
    });
});
