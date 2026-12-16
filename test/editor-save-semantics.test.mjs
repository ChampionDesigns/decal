/**
 *.5, items save-semantics ( /R8) and profile-versions.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
    createProfileEditorStore, SAVE_STATUS, EDITOR_LOAD_STATUS,
} from '../src/stores/profile-editor-store.js';
import {
    changeCountOf, headerCommitFor, saveReportFrom, saveFailureFrom,
    CHANGE_TELL, OUTCOME_SOURCE, PROFILE_RECORD_KEYS,
    commitPlan, COMMIT_GESTURE, SAVE_OPERATION, closesWithoutSaving,
} from '../src/lib/editor-commit.js';
import { commitWordOf, COMMIT_WORD } from '../src/lib/header-commit.js';
import {
    lineageFactsOf, versionKeptBy, versionNoteFacts, VERSION_KEPT, SAVE_INTENT,
} from '../src/lib/profile-lineage.js';
import { sanitizeProfileForRea, profileCreateBody, profileUpdateBody, profileArmBody }
    from '../src/data/rea-profile.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const FIXTURE = JSON.parse(readFileSync(
    path.join(REPO, 'tools/rea-fixtures/api__v1__profiles~includeHidden=true.json'), 'utf8',
));

/** A transport that records every call and answers from a scripted map. */
function recordingTransport(script = {}) {
    const calls = [];
    return {
        calls,
        request: async (reqPath, options = {}) => {
            const method = options.method ?? 'GET';
            calls.push({ path: reqPath, method, body: options.body ?? null });
            const answer = script[`${method} ${reqPath}`] ?? script[reqPath];
            if (typeof answer === 'function') return answer(options);
            if (answer) return answer;
            return { ok: false, kind: 'http', status: 503, message: 'no recording', problem: null };
        },
    };
}

const ok = (data, status = 200) => ({ ok: true, status, data, notModified: false });
const refused = (message) => ({
    ok: false, kind: 'http', status: 400, message,
    problem: { error: 'Invalid request', message },
});

const PARENTED = FIXTURE.find((r) => typeof r.parentId === 'string' && r.parentId);
const PLAIN = FIXTURE.find((r) => !r.parentId);
const PATH_OF = (id) => `/profiles/${encodeURIComponent(id)}`;

/** A record built from a fixture one, so every key is a real server-issued shape. */
function recordLike(base, overrides = {}) {
    return { ...structuredClone(base), ...overrides };
}

describe('the fixture carries B11’s raw material already', () => {
    test('every one of the 147 records carries both hashes', () => {
        assert.equal(FIXTURE.length, 147);
        for (const record of FIXTURE) {
            assert.equal(typeof record.metadataHash, 'string');
            assert.equal(typeof record.compoundHash, 'string');
        }
    });

    test('a real parent chain exists — no lineage needs inventing', () => {
        const parented = FIXTURE.filter((r) => typeof r.parentId === 'string' && r.parentId);
        assert.ok(parented.length > 0, 'no record carries a parentId');
        assert.ok(PARENTED && PLAIN);
    });

    test('the record shape is the ten keys the report reads', () => {
        for (const key of PROFILE_RECORD_KEYS) {
            assert.ok(Object.hasOwn(FIXTURE[0], key), `served record has no "${key}"`);
        }
    });

    test('and NOT an eleventh saying what a save did — that absence is R8', () => {
        const extra = Object.keys(FIXTURE[0]).filter((k) => !PROFILE_RECORD_KEYS.includes(k));
        assert.deepEqual(extra, [], `the served record grew ${extra.join(', ')} — R8 may have landed`);
    });
});

describe('B11 — the lineage fields surface unmodified', () => {
    test('every field comes back exactly as the server issued it', () => {
        const facts = lineageFactsOf(PARENTED);
        assert.equal(facts.known, true);
        assert.equal(facts.id, PARENTED.id);
        assert.equal(facts.parentId, PARENTED.parentId);
        assert.equal(facts.hasParent, true);
        assert.equal(facts.metadataHash, PARENTED.metadataHash);
        assert.equal(facts.compoundHash, PARENTED.compoundHash);
        assert.equal(facts.createdAt, PARENTED.createdAt);
        assert.equal(facts.updatedAt, PARENTED.updatedAt);
    });

    test('a record with no parent says so rather than inventing one', () => {
        const facts = lineageFactsOf(PLAIN);
        assert.equal(facts.parentId, null);
        assert.equal(facts.hasParent, false);
    });

    test('nothing readable at all is `known: false`, not an empty-looking record', () => {
        assert.equal(lineageFactsOf(null).known, false);
        assert.equal(lineageFactsOf('profile:abc').known, false);
    });

    test('the facts are frozen — a surface cannot edit the server’s answer', () => {
        assert.ok(Object.isFrozen(lineageFactsOf(PARENTED)));
    });
});

describe('B11 — what became of the previous version, and on which route', () => {
    const previous = recordLike(PLAIN, { id: 'profile:old' });

    test('a parentId pointing at the loaded record IS the server keeping it', () => {
        const saved = recordLike(PLAIN, { id: 'profile:new', parentId: 'profile:old' });
        const answer = versionKeptBy(saved, { previous, intent: SAVE_INTENT.NEW_VERSION });
        assert.equal(answer.kept, VERSION_KEPT.LINKED);
        assert.equal(answer.previousId, 'profile:old');
        assert.equal(answer.savedId, 'profile:new');
        assert.match(answer.basis, /ReaPrime stored the link itself/);
    });

    test('an unchanged id is one record updated in place, not a kept version', () => {
        const saved = recordLike(PLAIN, { id: 'profile:old', parentId: null });
        const answer = versionKeptBy(saved, { previous, intent: SAVE_INTENT.METADATA_ONLY });
        assert.equal(answer.kept, VERSION_KEPT.SAME_RECORD);
        assert.match(answer.basis, /no second version to keep/);
    });

    test('a PUT that moved the id did NOT keep the old version, and says which handler', () => {
        const saved = recordLike(PLAIN, { id: 'profile:moved', parentId: null });
        const answer = versionKeptBy(saved, { previous, intent: SAVE_INTENT.IN_PLACE });
        assert.equal(answer.kept, VERSION_KEPT.NOT_LINKED);
        assert.match(answer.basis, /deletes the previous record/);
    });

    test('no pair of ids to compare is UNKNOWN — the editor says it does not know', () => {
        assert.equal(versionKeptBy(null, { previous }).kept, VERSION_KEPT.UNKNOWN);
        assert.equal(versionKeptBy(recordLike(PLAIN), {}).kept, VERSION_KEPT.UNKNOWN);
    });

    test('only the linked case lets the editor say the old version is kept', () => {
        const linked = versionNoteFacts(
            recordLike(PLAIN, { id: 'profile:new', parentId: 'profile:old' }),
            { previous, intent: SAVE_INTENT.NEW_VERSION },
        );
        assert.equal(linked.saysOldVersionKept, true);
        for (const intent of [SAVE_INTENT.IN_PLACE, SAVE_INTENT.METADATA_ONLY]) {
            const other = versionNoteFacts(recordLike(PLAIN, { id: 'profile:moved' }), { previous, intent });
            assert.equal(other.saysOldVersionKept, false);
        }
    });

    test('the versions ENTRY POINT stays the selector’s — no second one here', () => {
        const facts = versionNoteFacts(recordLike(PLAIN), { previous });
        assert.match(facts.entryPoint.owner, /selector/);
        assert.equal(facts.entryPoint.route, 'getProfilesByIdLineage');
        assert.equal(facts.entryPoint.store, 'src/stores/profile-library-store.js versionsOf()');
    });
});

describe('B10 — the dirty-state truth table, including cannot-tell', () => {
    const baseline = Object.freeze({
        title: 'Londinium', notes: '', author: 'Decent', beverage_type: 'espresso', version: '2',
        target_volume: 36, target_weight: 36, target_volume_count_start: 0, tank_temperature: 0,
        steps: [{ name: 'fill', pump: 'flow', flow: 8, seconds: 4 },
            { name: 'infuse', pump: 'pressure', pressure: 3, seconds: 30 }],
    });
    const draft = (over) => ({ ...structuredClone(baseline), ...over });

    const CASES = [
        ['identical draft', draft({}), 0, CHANGE_TELL.COMPARED],
        ['one title change', draft({ title: 'Londinium II' }), 1, CHANGE_TELL.COMPARED],
        ['one target change', draft({ target_weight: 40 }), 1, CHANGE_TELL.COMPARED],
        ['title and target', draft({ title: 'x', target_weight: 40 }), 2, CHANGE_TELL.COMPARED],
        ['one step edited', draft({
            steps: [baseline.steps[0], { ...baseline.steps[1], pressure: 6 }],
        }), 1, CHANGE_TELL.COMPARED],
        ['one step edited in two fields is still ONE change', draft({
            steps: [baseline.steps[0], { ...baseline.steps[1], pressure: 6, seconds: 20 }],
        }), 1, CHANGE_TELL.COMPARED],
        ['a step added', draft({ steps: [...baseline.steps, { name: 'pour', pump: 'flow', flow: 2 }] }),
            1, CHANGE_TELL.COMPARED],
        ['a step removed', draft({ steps: [baseline.steps[0]] }), 1, CHANGE_TELL.COMPARED],
        ['no baseline at all', draft({}), 0, CHANGE_TELL.CANNOT_TELL],
    ];

    for (const [label, value, count, tell] of CASES) {
        test(`${label} -> ${count}, ${tell}`, () => {
            const against = tell === CHANGE_TELL.CANNOT_TELL ? null : baseline;
            const answer = changeCountOf(value, against);
            assert.equal(answer.count, count, `fields: ${answer.fields.join(', ')}`);
            assert.equal(answer.tell, tell);
            assert.equal(answer.clean, count === 0);
        });
    }

    test('CANNOT TELL IS CLEAN, in every unreadable shape', () => {
        for (const bad of [null, undefined, 'a profile', 42, []]) {
            const a = changeCountOf(bad, baseline);
            const b = changeCountOf(baseline, bad);
            for (const answer of [a, b]) {
                assert.equal(answer.tell, CHANGE_TELL.CANNOT_TELL);
                assert.equal(answer.count, 0);
                assert.equal(answer.clean, true, 'a false-dirty Save is worse than no dirty state');
            }
        }
    });

    test('the count crosses the boundary and no wording does (D11)', () => {
        assert.deepEqual(headerCommitFor(changeCountOf(draft({ title: 'x' }), baseline)),
            { commit: true, changeCount: 1 });
        assert.deepEqual(headerCommitFor(changeCountOf(draft({}), baseline)),
            { commit: false, changeCount: 0 });
        assert.deepEqual(Object.keys(headerCommitFor(3)), ['commit', 'changeCount']);
        for (const value of Object.values(headerCommitFor(3))) {
            assert.notEqual(typeof value, 'string', 'a label crossed the boundary');
        }
    });
});

describe('B10 — the save report says what the record said, and nothing more', () => {
    const before = recordLike(PLAIN, { id: 'profile:old', metadataHash: 'meta-old' });
    const saved = recordLike(PLAIN, {
        id: 'profile:new', parentId: 'profile:old', metadataHash: 'meta-new',
        compoundHash: 'compound-new',
    });

    test('every reported value is one the server issued', () => {
        const report = saveReportFrom(saved, { route: 'postProfiles', status: 201, before });
        assert.equal(report.recorded, true);
        assert.equal(report.id, 'profile:new');
        assert.equal(report.parentId, 'profile:old');
        assert.equal(report.metadataHash, 'meta-new');
        assert.equal(report.compoundHash, 'compound-new');
        assert.equal(report.status, 201);
        assert.equal(report.route, 'postProfiles');
    });

    test('a 201 does NOT report that anything was stored', () => {
        const report = saveReportFrom(saved, { route: 'postProfiles', status: 201, before });
        assert.equal(report.stored, null,
            'create returns the EXISTING record on a hash hit and the handler answers 201 anyway');
    });

    test('two server-issued ids are compared for equality and left uninterpreted', () => {
        const report = saveReportFrom(saved, { before });
        assert.deepEqual({ ...report.identity }, { before: 'profile:old', after: 'profile:new', same: false });
        assert.deepEqual({ ...report.metadata }, { before: 'meta-old', after: 'meta-new', same: false });
        // No content-vs-label verdict anywhere in the report.
        const words = JSON.stringify(report).toLowerCase();
        for (const forbidden of ['content change', 'label change', 'contentchange', 'labelchange']) {
            assert.ok(!words.includes(forbidden), `the report predicted "${forbidden}"`);
        }
    });

    test('nothing to compare against reports an absence, not a false answer', () => {
        const report = saveReportFrom(saved, {});
        assert.equal(report.identity.same, null);
        assert.equal(report.metadata.same, null);
    });

    test('NO OUTCOME today, and the absence is named', () => {
        const report = saveReportFrom(saved, { route: 'postProfiles', status: 201, before });
        assert.equal(report.outcome, null);
        assert.equal(report.outcomeSource, OUTCOME_SOURCE.ABSENT);
    });

    test('R8’s richer body drops in at one reader, with no second shape', () => {
        const withOutcome = { ...saved, savedChange: { kind: 'content', fields: ['steps'] } };
        const report = saveReportFrom(withOutcome, {
            route: 'postProfiles', status: 201, before,
            readOutcome: (record) => record.savedChange ?? null,
        });
        assert.deepEqual(report.outcome, { kind: 'content', fields: ['steps'] });
        assert.equal(report.outcomeSource, OUTCOME_SOURCE.SERVER);
        // The SAME keys either way — one shape, one code path.
        const without = saveReportFrom(saved, { route: 'postProfiles', status: 201, before });
        assert.deepEqual(Object.keys(report).sort(), Object.keys(without).sort());
    });

    test('a bodyless answer is reported as unrecorded rather than as an empty record', () => {
        const report = saveReportFrom(null, { route: 'postProfiles', status: 201 });
        assert.equal(report.recorded, false);
        assert.match(report.reason, /carried no ProfileRecord/);
        assert.equal(report.outcomeSource, OUTCOME_SOURCE.ABSENT);
    });

    test('a failure takes the same shape so a caller renders one object', () => {
        const failure = saveFailureFrom(refused('Parent profile not found: profile:gone'), {
            route: 'postProfiles', refusal: { kind: 'invalid', error: 'Invalid request', message: 'x' },
        });
        assert.equal(failure.recorded, false);
        assert.equal(failure.status, 400);
        assert.equal(failure.refusal.kind, 'invalid');
        assert.equal(failure.error, null);
        assert.equal(failure.outcomeSource, OUTCOME_SOURCE.ABSENT);
    });
});

describe('the editor store reaches the routes it says it reaches', () => {
    const seed = recordLike(PLAIN, { id: 'profile:seed' });

    test('open() seats a record and touches no route', async () => {
        const transport = recordingTransport();
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        assert.equal(store.get().load, EDITOR_LOAD_STATUS.READY);
        assert.equal(store.get().record.id, 'profile:seed');
        assert.equal(store.lineage().id, 'profile:seed');
        assert.equal(transport.calls.length, 0, 're-reading a record we were handed is a wasted request');
        store.stop();
    });

    test('loadById() is GET /profiles/{id}, percent-encoded', async () => {
        const transport = recordingTransport({ [`GET ${PATH_OF('profile:seed')}`]: ok(seed) });
        const store = createProfileEditorStore({ transport });
        await store.loadById('profile:seed');
        assert.equal(transport.calls.length, 1);
        assert.equal(transport.calls[0].method, 'GET');
        assert.equal(transport.calls[0].path, '/profiles/profile%3Aseed');
        assert.equal(store.get().load, EDITOR_LOAD_STATUS.READY);
        store.stop();
    });

    test('a 404 from _handleGetById is MISSING, not FAILED', async () => {
        const transport = recordingTransport({
            [`GET ${PATH_OF('profile:gone')}`]: { ok: false, status: 404, message: 'Profile not found' },
        });
        const store = createProfileEditorStore({ transport });
        await store.loadById('profile:gone');
        assert.equal(store.get().load, EDITOR_LOAD_STATUS.MISSING);
        store.stop();
    });

    test('saveAsNewVersion() POSTs a WRAPPED body carrying parentId', async () => {
        const saved = recordLike(PLAIN, {
            id: 'profile:v2', parentId: 'profile:seed', profile: { title: 'Draft', steps: [] },
        });
        const transport = recordingTransport({ 'POST /profiles': ok(saved, 201) });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion({ title: 'Draft', steps: [] });
        const call = transport.calls[0];
        assert.equal(call.method, 'POST');
        assert.equal(call.path, '/profiles');
        assert.ok(call.body.profile, 'the profile is WRAPPED — _handleCreate reads json["profile"]');
        assert.equal(call.body.parentId, 'profile:seed');
        assert.equal(store.get().save, SAVE_STATUS.SAVED);
        assert.equal(store.version().kept, VERSION_KEPT.LINKED);
        assert.equal(store.report().outcomeSource, OUTCOME_SOURCE.ABSENT);
        store.stop();
    });

    test('the saved record becomes the new baseline, so a save cannot leave the screen dirty', async () => {
        const profile = { title: 'Draft', notes: '', steps: [{ name: 'a', pump: 'flow', flow: 4 }] };
        const saved = recordLike(PLAIN, { id: 'profile:v2', parentId: 'profile:seed', profile });
        const transport = recordingTransport({ 'POST /profiles': ok(saved, 201) });
        const store = createProfileEditorStore({ transport });
        store.open(recordLike(PLAIN, { id: 'profile:seed', profile: { ...profile, title: 'Old' } }));
        assert.equal(store.changeCount(profile).count, 1);
        await store.saveAsNewVersion(profile);
        assert.equal(store.changeCount(profile).count, 0);
        assert.deepEqual(store.headerCommit(profile), { commit: false, changeCount: 0 });
        store.stop();
    });

    test('saveMetadata() PUTs metadata only — no `profile` key, so the id is stable', async () => {
        const saved = recordLike(PLAIN, { id: 'profile:seed' });
        const transport = recordingTransport({ [`PUT ${PATH_OF('profile:seed')}`]: ok(saved) });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveMetadata({ folder: 'favourites' });
        const call = transport.calls[0];
        assert.equal(call.method, 'PUT');
        assert.equal(call.path, '/profiles/profile%3Aseed');
        assert.deepEqual(Object.keys(call.body), ['metadata']);
        assert.equal(store.version().kept, VERSION_KEPT.SAME_RECORD);
        store.stop();
    });

    test('saveInPlace() PUTs the profile, and the version answer does not claim a keep', async () => {
        const saved = recordLike(PLAIN, { id: 'profile:moved' });
        const transport = recordingTransport({ [`PUT ${PATH_OF('profile:seed')}`]: ok(saved) });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveInPlace({ title: 'Draft', steps: [] });
        assert.ok(transport.calls[0].body.profile);
        assert.equal(store.version().kept, VERSION_KEPT.NOT_LINKED);
        assert.equal(store.version().saysOldVersionKept, false,
            'a PUT that moved the id deleted the old record — the editor must not say it is kept');
        store.stop();
    });

    test('a typed 400 is a REFUSAL carrying ReaPrime’s own message, not a fault', async () => {
        const transport = recordingTransport({
            'POST /profiles': refused('Invalid argument(s): Parent profile not found: profile:gone'),
        });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion({ title: 'Draft', steps: [] }, { parentId: 'profile:gone' });
        assert.equal(store.get().save, SAVE_STATUS.REFUSED);
        assert.equal(store.get().refusal.kind, 'invalid');
        assert.match(store.get().refusal.message, /Parent profile not found/);
        assert.equal(store.get().error, null);
        store.stop();
    });

    test('a 500 is a fault, never a refusal', async () => {
        const transport = recordingTransport({
            'POST /profiles': { ok: false, status: 500, message: 'Internal server error', problem: null },
        });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion({ title: 'Draft', steps: [] });
        assert.equal(store.get().save, SAVE_STATUS.FAILED);
        assert.equal(store.get().refusal, null);
        assert.equal(store.get().error.status, 500);
        store.stop();
    });

    test('the store never reaches the arm route or the lineage route', async () => {
        const transport = recordingTransport({ 'POST /profiles': ok(recordLike(PLAIN), 201) });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion({ title: 'x', steps: [] });
        await store.saveMetadata({ a: 1 }).catch(() => {});
        for (const call of transport.calls) {
            assert.ok(!call.path.includes('/machine/profile'), 'B9 has ONE caller and it is not here');
            assert.ok(!call.path.includes('/lineage'), 'Q7 is the selector’s entry point');
        }
        store.stop();
    });

    test('a transport is required — no ambient fetch', () => {
        assert.throws(() => createProfileEditorStore(), /transport must be injected/);
    });
});

describe('ONE SANITIZER — the saved-vs-armed stop-at-weight drift is inexpressible', () => {
    /** The exact input the old drift bug turned on: a weight EXIT and no step.weight. */
    const withWeightExit = Object.freeze({
        title: 'Stop at weight', version: '2',
        steps: [Object.freeze({
            name: 'pour', pump: 'flow', flow: 2, seconds: 40,
            exit: Object.freeze({ type: 'weight', value: 36 }),
        })],
    });

    test('the SAVE path keeps the stop-at-weight target', () => {
        const body = profileCreateBody(withWeightExit, { parentId: 'profile:old' });
        assert.equal(body.profile.steps[0].weight, 36);
        assert.equal(body.profile.steps[0].exit, undefined);
    });

    test('the UPDATE path keeps it too', () => {
        const body = profileUpdateBody({ profile: withWeightExit });
        assert.equal(body.profile.steps[0].weight, 36);
        assert.equal(body.profile.steps[0].exit, undefined);
    });

    test('the ARM path keeps it — and this is the pair that had drifted', () => {
        const armed = profileArmBody(withWeightExit);
        assert.equal(armed.steps[0].weight, 36);
        assert.equal(armed.steps[0].exit, undefined);
    });

    test('SAME PROFILE, ALL THREE PATHS, SAME TARGET — the drill', () => {
        const saved = profileCreateBody(withWeightExit).profile;
        const updated = profileUpdateBody({ profile: withWeightExit }).profile;
        const armed = profileArmBody(withWeightExit);
        assert.deepEqual(saved, updated);
        assert.deepEqual(saved, armed,
            'the old skin nulled the weight exit on the arm path and wrote nothing, so the '
            + 'same profile kept its target when saved and lost it when armed');
        assert.equal(new Set([saved, updated, armed].map((p) => p.steps[0].weight)).size, 1);
    });

    test('an unsupported exit type is SENT, so the server refuses it with a typed 400 (B9)', () => {
        const powerExit = { steps: [{ name: 's', exit: { type: 'power', value: 5 } }] };
        for (const path of [profileCreateBody(powerExit).profile,
            profileUpdateBody({ profile: powerExit }).profile, profileArmBody(powerExit)]) {
            assert.deepEqual(path.steps[0].exit, { type: 'power', value: 5 },
                'pre-stripping it here would make the refusal a silent behaviour change');
        }
    });

    test('the one sanitizer does not mutate its caller’s object', () => {
        const source = structuredClone(withWeightExit);
        sanitizeProfileForRea(source);
        assert.deepEqual(source.steps[0].exit, { type: 'weight', value: 36 });
    });
});

describe('the offline mock proves the REQUEST and the REFUSAL, never a success', () => {
    /** Ask mock_rea what it answers a mutating verb, the way its own server does. */
    function writeResponse(routePath, verb) {
        const out = execFileSync('python3', ['-c',
            'import json,sys; sys.path.insert(0,"tools"); import mock_rea;'
            + 'status, body, ctype = mock_rea.write_response(sys.argv[1], sys.argv[2]);'
            + 'print(json.dumps({"status": status, "body": json.loads(body or b"null")}))',
            routePath, verb], { cwd: REPO, encoding: 'utf8' });
        return JSON.parse(out);
    }

    test('POST /api/v1/profiles is 501 offline — a ProfileRecord is not synthesizable', () => {
        const answer = writeResponse('/api/v1/profiles', 'POST');
        assert.equal(answer.status, 501);
        assert.match(answer.body.why, /typed document/);
        assert.equal(answer.body.verb, 'POST');
    });

    test('PUT /api/v1/profiles/{id} is 501 offline for the same reason', () => {
        const answer = writeResponse('/api/v1/profiles/profile:abc', 'PUT');
        assert.equal(answer.status, 501);
        assert.equal(answer.body.path, '/api/v1/profiles/profile:abc');
    });

    test('so the success path is proven against a stub, and that is recorded here', () => {
        assert.equal(writeResponse('/api/v1/profiles', 'POST').status, 501);
    });
});

describe('commitPlan: the route follows the gesture, never a diff', () => {
    test('the band\'s Save on a dirty draft is the lineage path, and it closes', () => {
        const plan = commitPlan({ gesture: COMMIT_GESTURE.SAVE, dirty: true, seated: true });
        assert.equal(plan.operation, SAVE_OPERATION.NEW_VERSION);
        assert.equal(plan.close, true,
            'the decision: "pressing save should close and arm, I shouldn\'t need '
            + 'to press save twice"');
    });

    test('at a clean count the band says Close, and Close closes — with nothing written', () => {
        const plan = commitPlan({ gesture: COMMIT_GESTURE.SAVE, dirty: false, seated: true });
        assert.equal(plan.operation, null, 'nothing is saved');
        assert.equal(plan.close, true);
    });

    test('an UNKNOWN dirty state saves rather than closing over the draft', () => {
        const plan = commitPlan({
            gesture: COMMIT_GESTURE.SAVE, dirty: false, tell: CHANGE_TELL.CANNOT_TELL, seated: true,
        });
        assert.equal(plan.operation, SAVE_OPERATION.NEW_VERSION,
            'an unknown must not be rounded down to "nothing to save"');
        assert.equal(plan.close, true,
            'and it leaves like any other save — the draft is written on the way out, '
            + 'which is the whole difference from the silent close this branch exists for');
    });

    test('the tell is exactly what changeCountOf answers — no second vocabulary', () => {
        const draft = { title: 'Londinium', steps: [] };
        const unreadable = changeCountOf(draft, null);
        assert.equal(unreadable.count, 0, 'still counted as clean, as B10 requires of a LABEL');
        const plan = commitPlan({
            gesture: COMMIT_GESTURE.SAVE,
            dirty: unreadable.count > 0,
            tell: unreadable.tell,
            seated: true,
        });
        assert.equal(plan.operation, SAVE_OPERATION.NEW_VERSION);

        const readable = changeCountOf(draft, draft);
        const clean = commitPlan({
            gesture: COMMIT_GESTURE.SAVE,
            dirty: readable.count > 0,
            tell: readable.tell,
            seated: true,
        });
        assert.equal(clean.operation, null,
            'a genuinely clean draft writes NOTHING — that, and not the exit, is what '
            + 'tells the two answers apart');
        assert.equal(clean.close, true, 'and it closes, as it always did');
    });

    test('a record that was never written is CREATED by Save, even at a count of zero', () => {
        const plan = commitPlan({
            gesture: COMMIT_GESTURE.SAVE, dirty: false, seated: true, persisted: false,
        });
        assert.equal(plan.operation, SAVE_OPERATION.NEW_VERSION,
            'the press that opened this editor asked for a profile; Save is where it is made');
        assert.equal(plan.close, true, 'and it leaves like every other save');
    });

    test('an unwritten draft that HAS been edited takes the same path — one ending, not two', () => {
        const plan = commitPlan({
            gesture: COMMIT_GESTURE.SAVE, dirty: true, seated: true, persisted: false,
        });
        assert.equal(plan.operation, SAVE_OPERATION.NEW_VERSION);
        assert.equal(plan.close, true);
    });

    test('`persisted` defaults to true, so nothing that never asked the question moved', () => {
        const plan = commitPlan({ gesture: COMMIT_GESTURE.SAVE, dirty: false, seated: true });
        assert.equal(plan.operation, null);
        assert.equal(plan.close, true);
    });

    test('nothing open still beats an unwritten record — a plan cannot invent a draft', () => {
        const plan = commitPlan({
            gesture: COMMIT_GESTURE.SAVE, dirty: false, seated: false, persisted: false,
        });
        assert.equal(plan.operation, null, 'there is no draft to create anything from');
        assert.equal(plan.close, true);
    });

    test('an unknown dirty state with NOTHING OPEN still only closes', () => {
        /* Seating comes first: there is no draft to protect when no record is open, and
         * inventing a POST out of nothing would be a worse answer than leaving. */
        const plan = commitPlan({
            gesture: COMMIT_GESTURE.SAVE, dirty: false, tell: CHANGE_TELL.CANNOT_TELL, seated: false,
        });
        assert.equal(plan.operation, null);
        assert.equal(plan.close, true);
    });

    test('a rename takes the PUT, because metadata cannot carry a name', () => {
        const plan = commitPlan({ gesture: COMMIT_GESTURE.RENAME, seated: true });
        assert.equal(plan.operation, SAVE_OPERATION.IN_PLACE);
        assert.equal(plan.close, false);
    });

    test('with nothing open there is nothing to save and nothing to rename', () => {
        assert.equal(commitPlan({ gesture: COMMIT_GESTURE.SAVE, dirty: true, seated: false }).operation, null);
        assert.equal(commitPlan({ gesture: COMMIT_GESTURE.SAVE, dirty: true, seated: false }).close, true);
        assert.equal(commitPlan({ gesture: COMMIT_GESTURE.RENAME, seated: false }).operation, null);
    });

    test('an unknown gesture plans nothing and says so', () => {
        const plan = commitPlan({ gesture: 'shrug' });
        assert.equal(plan.operation, null);
        assert.equal(plan.close, false);
        assert.match(plan.reason, /no plan for gesture/);
    });

    test('every operation a plan can name is a method the store actually has', () => {
        const store = createProfileEditorStore({ transport: { request: async () => ({ ok: true }) } });
        for (const name of Object.values(SAVE_OPERATION)) {
            assert.equal(typeof store[name], 'function', `the store has no ${name}()`);
        }
    });

    test('the plan is frozen — a caller cannot edit the decision it was handed', () => {
        const plan = commitPlan({ gesture: COMMIT_GESTURE.SAVE, dirty: true, seated: true });
        assert.equal(Object.isFrozen(plan), true);
    });
});

describe('the Editor header commit word follows what a press does', () => {
    const wordFor = (state) => {
        const plan = commitPlan({ gesture: COMMIT_GESTURE.SAVE, ...state });
        return commitWordOf({
            changeCount: state.count ?? 0,
            done: closesWithoutSaving(plan),
        }).key;
    };

    test('a clean draft of a stored record reads Done, and the press still closes', () => {
        const state = { dirty: false, tell: CHANGE_TELL.COMPARED, seated: true, persisted: true };
        const plan = commitPlan({ gesture: COMMIT_GESTURE.SAVE, ...state });
        assert.equal(plan.close, true);
        assert.equal(plan.operation, null);
        assert.equal(wordFor(state), COMMIT_WORD.DONE);
    });

    test('a clean draft that was never stored keeps Save, because the press creates it', () => {
        assert.equal(wordFor({ dirty: false, seated: true, persisted: false }), COMMIT_WORD.SAVE);
    });

    test('a draft whose changes cannot be told keeps Save, because the press writes', () => {
        assert.equal(wordFor({
            dirty: false, tell: CHANGE_TELL.CANNOT_TELL, seated: true, persisted: true,
        }), COMMIT_WORD.SAVE);
    });

    test('a draft with changes reads Save with its count', () => {
        const word = commitWordOf({
            changeCount: 2,
            done: closesWithoutSaving(commitPlan({
                gesture: COMMIT_GESTURE.SAVE, dirty: true, seated: true, persisted: true,
            })),
        });
        assert.equal(word.key, COMMIT_WORD.SAVE_COUNT);
        assert.deepEqual(word.params, { count: 2 });
    });

    test('a rename plan never reads as a close', () => {
        assert.equal(closesWithoutSaving(commitPlan({ gesture: COMMIT_GESTURE.RENAME, seated: true })), false);
        assert.equal(closesWithoutSaving(null), false);
    });
});

describe('a save that the server answers with a record it already held', () => {
    const seed = recordLike(PLAIN, { id: 'profile:seed', visibility: 'visible', isDefault: false });
    const renamed = { ...structuredClone(seed.profile), title: 'Renamed', notes: 'New notes', author: 'Someone' };

    test('a draft that changes only text the id does not cover is written onto the record', async () => {
        const updated = recordLike(seed, { profile: renamed });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(seed), 201),
            [`PUT ${PATH_OF('profile:seed')}`]: ok(updated),
        });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion(renamed);

        const put = transport.calls.find((c) => c.method === 'PUT');
        assert.ok(put, `no PUT followed the POST: ${JSON.stringify(transport.calls.map((c) => `${c.method} ${c.path}`))}`);
        assert.equal(put.path, PATH_OF('profile:seed'));
        assert.equal(put.body.profile.title, 'Renamed');
        assert.equal(put.body.profile.notes, 'New notes');
        assert.equal(put.body.profile.author, 'Someone');
        assert.equal(store.get().save, SAVE_STATUS.SAVED);
        assert.equal(store.get().baseline.title, 'Renamed');
        store.stop();
    });

    test('an older record that the save brought back takes the draft text too', async () => {
        const older = recordLike(PLAIN, { id: 'profile:older', visibility: 'hidden', isDefault: false, profile: { ...renamed, title: 'Old name' } });
        const shown = { ...structuredClone(older), visibility: 'visible' };
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(older), 201),
            [`PUT ${PATH_OF('profile:older')}/visibility`]: ok(shown),
            [`PUT ${PATH_OF('profile:seed')}/visibility`]: ok({ ...structuredClone(seed), visibility: 'hidden' }),
            [`PUT ${PATH_OF('profile:older')}`]: ok({ ...shown, profile: renamed }),
        });
        const store = createProfileEditorStore({ transport });
        store.open(recordLike(seed, { parentId: 'profile:older' }));
        await store.saveAsNewVersion(renamed);

        const put = transport.calls.find((c) => c.method === 'PUT' && c.path === PATH_OF('profile:older'));
        assert.ok(put, 'the brought-back record kept its old name');
        assert.equal(put.body.profile.title, 'Renamed');
        assert.equal(store.get().baseline.title, 'Renamed');
        store.stop();
    });

    test('a record that the server made from the draft is not written again', async () => {
        const created = recordLike(PLAIN, {
            id: 'profile:v2', parentId: 'profile:seed', visibility: 'visible', isDefault: false, profile: renamed,
        });
        const transport = recordingTransport({
            'POST /profiles': ok(created, 201),
            [`PUT ${PATH_OF('profile:seed')}/visibility`]: ok({ ...structuredClone(seed), visibility: 'hidden' }),
        });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion(renamed);
        assert.deepEqual(transport.calls.filter((c) => c.method === 'PUT' && !c.path.endsWith('/visibility')), []);
        store.stop();
    });

    test('a refused text write is a failed save, so the draft stays to save again', async () => {
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(seed), 201),
            [`PUT ${PATH_OF('profile:seed')}`]: refused('no'),
        });
        const store = createProfileEditorStore({ transport });
        store.open(seed);
        await store.saveAsNewVersion(renamed);
        assert.notEqual(store.get().save, SAVE_STATUS.SAVED);
        assert.notEqual(store.get().baseline?.title, 'Renamed');
        store.stop();
    });

    test('a bundled record is not written, because the server refuses a change to its content', async () => {
        const bundled = recordLike(PLAIN, { visibility: 'visible' });
        const transport = recordingTransport({ 'POST /profiles': ok(structuredClone(bundled), 201) });
        const store = createProfileEditorStore({ transport });
        store.open(bundled);
        await store.saveAsNewVersion({ ...structuredClone(bundled.profile), title: 'Renamed' });
        assert.deepEqual(transport.calls.filter((c) => c.method === 'PUT'), []);
        store.stop();
    });
});

describe('a save that matches another profile changes nothing on that profile', () => {
    const LINEAGE_OF = (id) => `${PATH_OF(id)}/lineage`;
    const textOf = (title) => ({ title, notes: `${title} notes`, author: `${title} author` });
    const edited = recordLike(PLAIN, {
        id: 'profile:x', parentId: null, visibility: 'visible', isDefault: false,
        profile: { ...structuredClone(PLAIN.profile), ...textOf('Mine') },
    });
    const other = recordLike(PLAIN, {
        id: 'profile:y', parentId: null, visibility: 'visible', isDefault: false,
        profile: { ...structuredClone(PLAIN.profile), ...textOf('Theirs'), target_weight: 41 },
    });
    const draft = { ...structuredClone(other.profile), ...textOf('Mine') };
    const writes = (transport) => transport.calls
        .filter((c) => c.method === 'PUT' || c.method === 'DELETE')
        .map((c) => `${c.method} ${c.path}`);

    test('a draft whose content equals a visible profile of another lineage writes nothing to it', async () => {
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(other), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([structuredClone(edited)]),
            [`PUT ${PATH_OF('profile:y')}`]: ok(recordLike(other, { profile: draft })),
            [`PUT ${PATH_OF('profile:x')}/visibility`]: ok(recordLike(edited, { visibility: 'hidden' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open(edited);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), [], 'the other profile keeps its name and the edited one stays listed');
        const state = store.get();
        assert.equal(state.save, SAVE_STATUS.MATCHED);
        assert.deepEqual(state.match, { id: 'profile:y', title: 'Theirs', visible: true });
        assert.equal(state.record.id, 'profile:x');
        assert.equal(state.baseline.title, 'Mine');
        assert.equal(state.hidRecordId, null);
        store.stop();
    });

    test('a match with a profile further up the same lineage takes the draft text', async () => {
        const root = recordLike(other, { id: 'profile:root', visibility: 'hidden' });
        const middle = recordLike(edited, { id: 'profile:mid', parentId: 'profile:root', visibility: 'hidden' });
        const tip = recordLike(edited, { parentId: 'profile:mid' });
        const shown = recordLike(root, { visibility: 'visible', profile: draft });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(root), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([root, middle, tip].map((r) => structuredClone(r))),
            [`PUT ${PATH_OF('profile:root')}`]: ok(recordLike(root, { profile: draft })),
            [`PUT ${PATH_OF('profile:root')}/visibility`]: ok(shown),
            [`PUT ${PATH_OF('profile:x')}/visibility`]: ok(recordLike(tip, { visibility: 'hidden' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open(tip);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), [
            `PUT ${PATH_OF('profile:root')}`,
            `PUT ${PATH_OF('profile:root')}/visibility`,
            `PUT ${PATH_OF('profile:x')}/visibility`,
        ]);
        assert.equal(store.get().save, SAVE_STATUS.SAVED);
        assert.equal(store.get().baseline.title, 'Mine');
        assert.equal(store.get().match, null);
        store.stop();
    });

    test('a match with a later version of the edited profile takes the draft text', async () => {
        const later = recordLike(other, { id: 'profile:later', parentId: 'profile:x', visibility: 'visible' });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(later), 201),
            [`PUT ${PATH_OF('profile:later')}`]: ok(recordLike(later, { profile: draft })),
            [`PUT ${PATH_OF('profile:x')}/visibility`]: ok(recordLike(edited, { visibility: 'hidden' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open(edited);
        await store.saveAsNewVersion(draft);

        assert.equal(transport.calls.some((c) => c.method === 'GET'), false, 'the parent link is enough');
        assert.equal(writes(transport)[0], `PUT ${PATH_OF('profile:later')}`);
        assert.equal(store.get().save, SAVE_STATUS.SAVED);
        store.stop();
    });

    test('a new profile whose content equals a hidden profile writes nothing and names it', async () => {
        const hidden = recordLike(other, { visibility: 'hidden' });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(hidden), 201),
            [`PUT ${PATH_OF('profile:y')}`]: ok(recordLike(hidden, { profile: draft })),
            [`PUT ${PATH_OF('profile:y')}/visibility`]: ok(recordLike(hidden, { visibility: 'visible' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open({ profile: structuredClone(draft) });
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), [], 'the hidden profile keeps its name and stays hidden');
        assert.equal(transport.calls.some((c) => c.method === 'GET'), false);
        assert.equal(store.get().save, SAVE_STATUS.MATCHED);
        assert.deepEqual(store.get().match, { id: 'profile:y', title: 'Theirs', visible: false });
        store.stop();
    });

    test('a bundled profile that the draft matches is not another version of the edited one', async () => {
        const bundled = recordLike(other, { id: 'profile:bundled', isDefault: true });
        const derived = recordLike(edited, { parentId: 'profile:bundled' });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(bundled), 201),
            [`PUT ${PATH_OF('profile:x')}/visibility`]: ok(recordLike(derived, { visibility: 'hidden' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open(derived);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), []);
        assert.equal(store.get().save, SAVE_STATUS.MATCHED);
        assert.equal(store.get().match.id, 'profile:bundled');
        store.stop();
    });

    test('a lineage that cannot be read is a failed save, so the draft stays to save again', async () => {
        const transport = recordingTransport({ 'POST /profiles': ok(structuredClone(other), 201) });
        const store = createProfileEditorStore({ transport });
        store.open(edited);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), []);
        assert.equal(store.get().save, SAVE_STATUS.FAILED);
        assert.equal(store.get().record.id, 'profile:x');
        store.stop();
    });

    test('a visible profile of another lineage with the same name and notes is still another profile', async () => {
        const twin = recordLike(other, { profile: structuredClone(draft) });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(twin), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([structuredClone(edited)]),
            [`PUT ${PATH_OF('profile:x')}/visibility`]: ok(recordLike(edited, { visibility: 'hidden' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open(edited);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), [], 'the edited profile stays listed');
        assert.equal(store.get().save, SAVE_STATUS.MATCHED);
        assert.deepEqual(store.get().match, { id: 'profile:y', title: 'Mine', visible: true });
        store.stop();
    });

    test('a hidden sibling under the same parent is a version of the edited profile', async () => {
        const parent = recordLike(edited, { id: 'profile:p', visibility: 'hidden' });
        const tip = recordLike(edited, { parentId: 'profile:p' });
        const sibling = recordLike(other, { id: 'profile:s', parentId: 'profile:p', visibility: 'hidden' });
        const shown = recordLike(sibling, { visibility: 'visible', profile: draft });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(sibling), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([structuredClone(parent), structuredClone(tip)]),
            [`PUT ${PATH_OF('profile:s')}`]: ok(recordLike(sibling, { profile: draft })),
            [`PUT ${PATH_OF('profile:s')}/visibility`]: ok(shown),
            [`PUT ${PATH_OF('profile:x')}/visibility`]: ok(recordLike(tip, { visibility: 'hidden' })),
        });
        const store = createProfileEditorStore({ transport });
        store.open(tip);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), [
            `PUT ${PATH_OF('profile:s')}`,
            `PUT ${PATH_OF('profile:s')}/visibility`,
            `PUT ${PATH_OF('profile:x')}/visibility`,
        ]);
        assert.equal(store.get().save, SAVE_STATUS.SAVED);
        store.stop();
    });

    test('a visible sibling under the same parent is another profile', async () => {
        const parent = recordLike(edited, { id: 'profile:p', visibility: 'hidden' });
        const tip = recordLike(edited, { parentId: 'profile:p' });
        const sibling = recordLike(other, { id: 'profile:s', parentId: 'profile:p' });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(sibling), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([structuredClone(parent), structuredClone(tip)]),
        });
        const store = createProfileEditorStore({ transport });
        store.open(tip);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), []);
        assert.equal(store.get().save, SAVE_STATUS.MATCHED);
        assert.equal(store.get().match.id, 'profile:s');
        store.stop();
    });

    test('a hidden sibling under a bundled parent is another profile', async () => {
        const bundled = recordLike(edited, { id: 'profile:b', isDefault: true });
        const tip = recordLike(edited, { parentId: 'profile:b' });
        const sibling = recordLike(other, { id: 'profile:s', parentId: 'profile:b', visibility: 'hidden' });
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(sibling), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([structuredClone(bundled), structuredClone(tip)]),
        });
        const store = createProfileEditorStore({ transport });
        store.open(tip);
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), []);
        assert.equal(store.get().save, SAVE_STATUS.MATCHED);
        store.stop();
    });

    test('a new profile whose text and content equal a hidden profile writes nothing and names it', async () => {
        const hidden = recordLike(other, { visibility: 'hidden', profile: structuredClone(draft) });
        const transport = recordingTransport({ 'POST /profiles': ok(structuredClone(hidden), 201) });
        const store = createProfileEditorStore({ transport });
        store.open({ profile: structuredClone(draft) });
        await store.saveAsNewVersion(draft);

        assert.deepEqual(writes(transport), []);
        assert.equal(store.get().save, SAVE_STATUS.MATCHED);
        assert.deepEqual(store.get().match, { id: 'profile:y', title: 'Mine', visible: false });
        store.stop();
    });

    test('a later save and clearSave forget the match', async () => {
        const transport = recordingTransport({
            'POST /profiles': ok(structuredClone(other), 201),
            [`GET ${LINEAGE_OF('profile:x')}`]: ok([structuredClone(edited)]),
        });
        const store = createProfileEditorStore({ transport });
        store.open(edited);
        await store.saveAsNewVersion(draft);
        assert.equal(store.get().match.id, 'profile:y');
        store.clearSave();
        assert.equal(store.get().match, null);
        assert.equal(store.get().save, SAVE_STATUS.IDLE);
        store.stop();
    });
});
