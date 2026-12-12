/**
 * A de1app .tcl profile read into the profile shape ReaPrime stores.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

import {
    tclList, expandSimpleShot, profileFromTcl, profileFileFormat,
    TCL_REFUSAL, DEFAULT_PRESSURE_FLOW_LIMIT, PROFILE_FILE_EXTENSIONS,
} from '../src/lib/tcl-profile.js';
import { readProfileFile } from '../src/data/rea-profile.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/de1app-profiles');
const fixture = (name) => readFileSync(join(FIXTURES, `${name}.tcl`), 'utf8');
const read = (name, options) => {
    const result = profileFromTcl(fixture(name), options);
    assert.equal(result.ok, true, `${name}: ${result.reason}`);
    return result.profile;
};
const frames = (profile) => profile.steps.map((step) => [step.name, step.pump, step[step.pump], step.seconds]);

const SIMPLE_PRESSURE = Object.freeze({
    settings_profile_type: 'settings_2a',
    espresso_temperature: '92',
    preinfusion_time: '10',
    preinfusion_flow_rate: '4',
    preinfusion_stop_pressure: '4',
    espresso_pressure: '9',
    espresso_hold_time: '10',
    espresso_decline_time: '20',
    pressure_end: '6',
    maximum_flow: '0',
});

function tclFile(fields) {
    return Object.entries(fields).map(([key, value]) => `${key} {${value}}`).join('\n');
}

describe('the Tcl list reader', () => {
    test('a braced word keeps its spaces, new lines and inner braces verbatim', () => {
        assert.deepEqual(tclList('a {b c} {d {e f}\ng} h'), ['a', 'b c', 'd {e f}\ng', 'h']);
    });

    test('a quoted word and a bare word take backslash escapes', () => {
        assert.deepEqual(tclList('"a \\"b\\" c" d\\ e \\u00e9t\\x41'), ['a "b" c', 'd e', 'étA']);
    });

    test('a backslash inside braces does not count toward the nesting', () => {
        assert.deepEqual(tclList('{a \\} b}'), ['a \\} b']);
    });

    test('a dollar sign in braces is text, not a variable', () => {
        assert.deepEqual(tclList('popup {$weight}'), ['popup', '$weight']);
    });

    test('an empty list has no words', () => {
        assert.deepEqual(tclList(''), []);
        assert.deepEqual(tclList('  \n\t'), []);
    });
});

describe('every de1app fixture imports as a profile ReaPrime takes', () => {
    const names = readdirSync(FIXTURES).filter((file) => file.endsWith('.tcl')).map((file) => file.slice(0, -4));

    test('the fixture set is present', () => {
        assert.equal(names.length, 11);
    });

    for (const name of names) {
        test(`${name} has the ten profile keys and valid steps`, () => {
            const profile = read(name);
            assert.equal(readProfileFile(profile).ok, true);
            assert.ok(profile.steps.length > 0);
            assert.notEqual(profile.steps[0].name, 'empty', 'no fixture falls back to the placeholder');
            for (const step of profile.steps) {
                assert.ok(['pressure', 'flow'].includes(step.pump));
                assert.ok(Number.isFinite(step[step.pump]));
                assert.equal(step[step.pump === 'pressure' ? 'flow' : 'pressure'], undefined,
                    'a step carries only the target of its own pump');
                assert.ok(['fast', 'smooth', 'hold'].includes(step.transition));
                assert.ok(['coffee', 'water'].includes(step.sensor));
                for (const key of ['temperature', 'seconds', 'volume', 'weight']) {
                    assert.ok(Number.isFinite(step[key]), key);
                }
                if (step.exit) {
                    assert.ok(['pressure', 'flow', 'power'].includes(step.exit.type));
                    assert.ok(['over', 'under'].includes(step.exit.condition));
                    assert.ok(Number.isFinite(step.exit.value));
                }
                if (step.limiter) {
                    assert.ok(step.limiter.value > 0);
                    assert.ok(Number.isFinite(step.limiter.range));
                }
            }
            assert.deepEqual(JSON.parse(JSON.stringify(profile)), profile, 'the profile survives JSON');
        });
    }
});

describe('a simple pressure profile expands to the frames de1app builds', () => {
    test('best overall pressure: temperature boost, preinfusion, forced rise, hold, decline', () => {
        const profile = read('best-overall-pressure-profile');
        assert.deepEqual(frames(profile), [
            ['preinfusion temp boost', 'flow', 8, 2],
            ['preinfusion', 'flow', 8, 18],
            ['forced rise', 'pressure', 8.4, 3],
            ['rise and hold', 'pressure', 8.4, 7],
            ['decline', 'pressure', 6, 30],
        ]);
        assert.deepEqual(profile.steps[0].exit, { type: 'pressure', condition: 'over', value: 4 });
        assert.deepEqual(profile.steps[1].exit, { type: 'pressure', condition: 'over', value: 4 });
        assert.equal(profile.steps[4].transition, 'smooth');
        assert.deepEqual(profile.steps.map((step) => step.temperature), [88, 88, 88, 88, 88]);
    });

    test('the flow limit of the profile is on every pressure frame, the rise included', () => {
        const profile = read('best-overall-pressure-profile');
        assert.deepEqual(profile.steps.map((step) => step.limiter), [
            null, null, { value: 3.5, range: 1 }, { value: 3.5, range: 1 }, { value: 3.5, range: 1 },
        ]);
    });

    test('a forced rise counts as preinfusion for stop at volume', () => {
        assert.equal(read('best-overall-pressure-profile').target_volume_count_start, 3);
    });

    test('the targets come from the simple weight and volume fields', () => {
        const profile = read('best-overall-pressure-profile');
        assert.equal(profile.target_weight, 36);
        assert.equal(profile.target_volume, 36);
    });

    test('a decline after a short hold gets a second forced rise, as de1app sends it', () => {
        assert.deepEqual(frames(read('e61-classic-gently-up-to-10-bar')), [
            ['preinfusion temp boost', 'flow', 8, 2],
            ['preinfusion', 'flow', 8, 8],
            ['forced rise', 'pressure', 9, 3],
            ['rise and hold', 'pressure', 9, 2],
            ['forced rise', 'pressure', 9, 3],
            ['decline', 'pressure', 10, 17],
        ]);
        assert.equal(read('e61-classic-gently-up-to-10-bar').target_volume_count_start, 4);
    });

    test('a decline-first profile rises before it declines', () => {
        const knobs = { ...SIMPLE_PRESSURE, espresso_hold_time: '0' };
        const { steps, countStart } = expandSimpleShot(knobs, 'pressure');
        assert.deepEqual(steps.map((step) => [step.name, step.seconds]), [
            ['preinfusion', 10], ['forced rise', 3], ['decline', 17],
        ]);
        assert.equal(countStart, 2);
    });

    test('stored frames in a simple profile are stale, so they are rebuilt from the knobs', () => {
        const text = fixture('traditional-lever-machine');
        assert.match(text, /Main water/, 'the file stores frames of another profile');
        assert.deepEqual(frames(read('traditional-lever-machine')), [
            ['preinfusion temp boost', 'flow', 8, 2],
            ['preinfusion', 'flow', 8, 18],
            ['forced rise', 'pressure', 9, 3],
            ['rise and hold', 'pressure', 9, 5],
            ['decline', 'pressure', 0, 27],
        ]);
    });

    test('without temperature steps every frame takes the one espresso temperature', () => {
        const { steps } = expandSimpleShot({
            ...SIMPLE_PRESSURE, espresso_temperature_steps_enabled: '0', espresso_temperature_0: '80',
        }, 'pressure');
        assert.ok(steps.every((step) => step.temperature === 92));
        assert.equal(steps[0].name, 'preinfusion', 'no temperature boost frame');
    });

    test('a file without a preinfusion flow rate gets de1app import default of 4 mL/s', () => {
        const { preinfusion_flow_rate: omitted, ...knobs } = SIMPLE_PRESSURE;
        assert.equal(expandSimpleShot(knobs, 'pressure').steps[0].flow, 4);
    });

    test('every duration zero gives de1app one-frame placeholder', () => {
        const { steps, countStart } = expandSimpleShot({
            ...SIMPLE_PRESSURE, preinfusion_time: '0', espresso_hold_time: '0', espresso_decline_time: '0',
        }, 'pressure');
        assert.deepEqual(steps.map((step) => [step.name, step.pump, step.flow, step.seconds, step.temperature]), [
            ['empty', 'flow', 0, 0, 90],
        ]);
        assert.equal(countStart, 0);
    });
});

describe('a simple pressure profile with no flow limit gets the default limit', () => {
    test('de1app gives every pressure frame 8 mL/s when the profile sets none', () => {
        const profile = read('default');
        for (const step of profile.steps.filter((s) => s.pump === 'pressure')) {
            assert.deepEqual(step.limiter, { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: 1 });
        }
        assert.ok(profile.steps.filter((s) => s.pump === 'flow').every((s) => s.limiter === null));
    });

    test('the option off leaves those frames without a limit', () => {
        const profile = read('default', { defaultFlowLimit: false });
        assert.ok(profile.steps.every((step) => step.limiter === null));
    });

    test('a limit the profile sets is kept', () => {
        assert.equal(read('best-overall-pressure-profile').steps[2].limiter.value, 3.5);
    });
});

describe('a simple flow profile expands to the frames de1app builds', () => {
    test('preinfusion then hold, with the pressure limit of the profile on the hold', () => {
        const profile = read('innovative-long-preinfusion');
        assert.deepEqual(frames(profile), [
            ['preinfusion boost', 'flow', 1.5, 2],
            ['preinfusion', 'flow', 1.5, 35],
            ['hold', 'flow', 2.5, 25],
        ]);
        assert.deepEqual(profile.steps[2].limiter, { value: 9.5, range: 0.9 });
        assert.equal(profile.target_volume_count_start, 2);
    });

    test('a flow profile gets no default flow limit', () => {
        assert.ok(read('hybrid-pour-over-espresso').steps.every((step) => step.limiter === null));
    });

    test('a decline of zero seconds is not sent as a frame', () => {
        assert.deepEqual(frames(read('gentle-preinfusion-flow-profile')).map(([name]) => name),
            ['preinfusion boost', 'preinfusion', 'hold']);
    });

    test('a flow decline without a hold is kept', () => {
        const { steps } = expandSimpleShot({
            espresso_temperature: '92', preinfusion_time: '5', preinfusion_stop_pressure: '4',
            espresso_hold_time: '0', espresso_decline_time: '20', flow_profile_decline: '1.5',
        }, 'flow');
        assert.deepEqual(steps.map((step) => [step.name, step.flow, step.seconds]), [
            ['preinfusion', 4, 5], ['decline', 1.5, 20],
        ]);
    });

    test('stored frames in a simple flow profile are rebuilt too', () => {
        assert.deepEqual(frames(read('test-temperature-calibration')), [['hold', 'flow', 3, 60]]);
    });
});

describe('an advanced profile keeps its own frames', () => {
    test('each exit takes the threshold field its exit type names', () => {
        const profile = read('a-flow-default-medium', { defaultFlowLimit: false });
        assert.deepEqual(profile.steps.map((step) => step.exit), [
            { type: 'pressure', condition: 'over', value: 3 },
            null,
            { type: 'flow', condition: 'over', value: 2 },
            { type: 'flow', condition: 'under', value: 2 },
            null,
            null,
        ]);
        const text = tclFile({
            profile_title: 'under', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump flow flow 2 temperature 90 exit_if 1 exit_type pressure_under '
                + 'exit_pressure_under 1.5 exit_pressure_over 11 exit_flow_under 0 exit_flow_over 6}',
        });
        assert.deepEqual(profileFromTcl(text).profile.steps[0].exit, { type: 'pressure', condition: 'under', value: 1.5 });
    });

    test('an exit that is switched off is null, whatever stale thresholds the step holds', () => {
        const text = tclFile({
            profile_title: 'off', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump flow flow 2 temperature 90 exit_if 0 exit_type pressure_over exit_pressure_over 3}',
        });
        assert.equal(profileFromTcl(text).profile.steps[0].exit, null);
    });

    test('a power exit is read too', () => {
        const text = tclFile({
            profile_title: 'power', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump flow flow 2 temperature 90 exit_if 1 exit_type power_over exit_power_over 1200}',
        });
        assert.deepEqual(profileFromTcl(text).profile.steps[0].exit, { type: 'power', condition: 'over', value: 1200 });
    });

    test('an unknown exit type gives no exit rather than a guessed one', () => {
        const text = tclFile({
            profile_title: 'odd', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump flow flow 2 temperature 90 exit_if 1 exit_type weight_over}',
        });
        assert.equal(profileFromTcl(text).profile.steps[0].exit, null);
    });

    test('the advanced weight and volume targets are used', () => {
        const text = tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c',
            final_desired_shot_weight: '36', final_desired_shot_weight_advanced: '42',
            final_desired_shot_volume: '50', final_desired_shot_volume_advanced: '60',
            final_desired_shot_volume_advanced_count_start: '2',
            advanced_shot: '{name a pump flow flow 2 temperature 90}',
        });
        const profile = profileFromTcl(text).profile;
        assert.deepEqual([profile.target_weight, profile.target_volume, profile.target_volume_count_start], [42, 60, 2]);
    });

    test('an empty advanced weight falls back to the simple weight', () => {
        const text = tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c',
            final_desired_shot_weight: '36', final_desired_shot_weight_advanced: '',
            advanced_shot: '{name a pump flow flow 2 temperature 90}',
        });
        assert.equal(profileFromTcl(text).profile.target_weight, 36);
    });

    test('a pressure step without a limit gets the default, and a flow step does not', () => {
        const text = tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c', maximum_flow_range_default: '0.6',
            advanced_shot: '{name a pump pressure pressure 9 temperature 90} '
                + '{name b pump pressure pressure 9 temperature 90 max_flow_or_pressure 3 max_flow_or_pressure_range 0.4} '
                + '{name c pump flow flow 2 temperature 90}',
        });
        assert.deepEqual(profileFromTcl(text).profile.steps.map((step) => step.limiter), [
            { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: 0.6 }, { value: 3, range: 0.4 }, null,
        ]);
    });

    test('a pressure step without a limit keeps its own limit range with the default limit', () => {
        const text = tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c', maximum_flow_range_default: '1.0',
            advanced_shot: '{name a pump pressure pressure 9 temperature 90 max_flow_or_pressure 0 max_flow_or_pressure_range 0.6} '
                + '{name b pump pressure pressure 9 temperature 90 max_flow_or_pressure 0 max_flow_or_pressure_range 0}',
        });
        const steps = profileFromTcl(text).profile.steps;
        assert.deepEqual(steps.map((step) => step.limiter), [
            { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: 0.6 }, { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: 1 },
        ]);
        assert.ok(steps.every((step) => !('ownLimitRange' in step)));
        const off = profileFromTcl(text, { defaultFlowLimit: false }).profile.steps;
        assert.deepEqual(off.map((step) => step.limiter), [null, null]);
        assert.ok(off.every((step) => !('ownLimitRange' in step)));
    });

    test('the A-Flow pressure steps keep their own limit range with the default limit', () => {
        const steps = read('a-flow-default-medium').steps;
        assert.deepEqual(steps.slice(2, 4).map((step) => [step.name, step.limiter]), [
            ['Pressure Up', { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: 0.6 }],
            ['Pressure Decline', { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: 0.6 }],
        ]);
    });

    test('a step names only its own target, and keeps its smooth or hold transition', () => {
        const text = tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump flow flow 2 pressure 9 temperature 90 transition smooth sensor water} '
                + '{name b pressure 6 temperature 90 transition hold}',
        });
        const [a, b] = profileFromTcl(text, { defaultFlowLimit: false }).profile.steps;
        assert.deepEqual([a.pump, a.flow, a.pressure, a.transition, a.sensor], ['flow', 2, undefined, 'smooth', 'water']);
        assert.deepEqual([b.pump, b.pressure, b.transition], ['pressure', 6, 'hold'], 'a missing pump is pressure');
    });

    test('a tea or filter profile becomes pour-over, as ReaPrime imports it', () => {
        assert.equal(read('tea-portafilter').beverage_type, 'pourover');
        assert.equal(read('cleaning-forward-flush-x5').beverage_type, 'cleaning');
    });

    test('an unknown or empty beverage type is espresso', () => {
        for (const beverage of ['', 'soup']) {
            const text = tclFile({
                profile_title: 't', settings_profile_type: 'settings_2c', beverage_type: beverage,
                advanced_shot: '{name a pump flow flow 2 temperature 90}',
            });
            assert.equal(profileFromTcl(text).profile.beverage_type, 'espresso');
        }
    });

    test('the de1app-only fields are not sent', () => {
        const profile = read('tea-portafilter');
        assert.deepEqual(Object.keys(profile), [
            'title', 'author', 'notes', 'beverage_type', 'steps', 'version',
            'target_volume', 'target_weight', 'target_volume_count_start', 'tank_temperature',
        ]);
    });
});

describe('the profile type', () => {
    test('older type names resolve as de1app resolves them', () => {
        const knobs = tclFile({
            profile_title: 't', settings_profile_type: 'settings_profile_flow', espresso_temperature: '92',
            preinfusion_time: '0', espresso_hold_time: '10', espresso_decline_time: '0', flow_profile_hold: '2',
        });
        assert.deepEqual(frames(profileFromTcl(knobs).profile), [['hold', 'flow', 2, 10]]);
    });

    test('no type and no frames is a simple pressure profile, de1app default', () => {
        const { settings_profile_type: omitted, ...rest } = SIMPLE_PRESSURE;
        const profile = profileFromTcl(tclFile({ profile_title: 't', ...rest })).profile;
        assert.equal(profile.steps.at(-1).name, 'decline');
    });

    test('no type but stored frames keeps the frames', () => {
        const text = tclFile({ profile_title: 't', advanced_shot: '{name mine pump flow flow 2 temperature 90}' });
        assert.deepEqual(frames(profileFromTcl(text).profile), [['mine', 'flow', 2, 0]]);
    });
});

describe('a file that cannot be read is refused with a reason', () => {
    const refused = (text) => {
        const result = profileFromTcl(text);
        assert.equal(result.ok, false);
        return result;
    };

    test('an unclosed brace or quote', () => {
        assert.equal(refused('profile_title {open').reason, TCL_REFUSAL.SYNTAX);
        assert.equal(refused('profile_title "open').reason, TCL_REFUSAL.SYNTAX);
        assert.equal(refused('profile_title {a}b').reason, TCL_REFUSAL.SYNTAX);
    });

    test('a key without a value', () => {
        assert.equal(refused('profile_title').reason, TCL_REFUSAL.SYNTAX);
    });

    test('no title', () => {
        assert.equal(refused(tclFile({ settings_profile_type: 'settings_2c', advanced_shot: '' })).reason,
            TCL_REFUSAL.NO_TITLE);
        assert.equal(refused('').reason, TCL_REFUSAL.NO_TITLE);
    });

    test('an advanced profile without steps', () => {
        assert.equal(refused(tclFile({ profile_title: 't', settings_profile_type: 'settings_2c', advanced_shot: '' })).reason,
            TCL_REFUSAL.NO_STEPS);
    });

    test('a step without a temperature names the step and the field', () => {
        const result = refused(tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump flow flow 2 temperature 90} {name b pump flow flow 2}',
        }));
        assert.equal(result.reason, TCL_REFUSAL.FIELD);
        assert.deepEqual({ ...result.detail }, { step: 2, field: 'temperature' });
    });

    test('a step without its target is refused rather than given zero', () => {
        const result = refused(tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump pressure flow 2 temperature 90}',
        }));
        assert.deepEqual({ reason: result.reason, ...result.detail }, { reason: TCL_REFUSAL.FIELD, step: 1, field: 'pressure' });
    });

    test('a pump this importer does not know', () => {
        const result = refused(tclFile({
            profile_title: 't', settings_profile_type: 'settings_2c',
            advanced_shot: '{name a pump power power 1000 temperature 90}',
        }));
        assert.deepEqual({ reason: result.reason, ...result.detail }, { reason: TCL_REFUSAL.PUMP, step: 1, pump: 'power' });
    });

    test('a simple profile without a knob it needs names the knob', () => {
        const { espresso_pressure: omitted, ...knobs } = SIMPLE_PRESSURE;
        const result = refused(tclFile({ profile_title: 't', ...knobs }));
        assert.deepEqual({ reason: result.reason, ...result.detail }, { reason: TCL_REFUSAL.FIELD, field: 'espresso_pressure' });
    });
});

describe('which reader a picked file goes to', () => {
    test('the two file types', () => {
        assert.deepEqual([...PROFILE_FILE_EXTENSIONS], ['.json', '.tcl']);
    });

    test('the name decides first, in any case', () => {
        assert.equal(profileFileFormat('a.JSON', 'profile_title x'), 'json');
        assert.equal(profileFileFormat('a.Tcl', '{"title":"x"}'), 'tcl');
    });

    test('without a known name, the text decides', () => {
        assert.equal(profileFileFormat('download', '  {"title": "x"}'), 'json');
        assert.equal(profileFileFormat('', fixture('default')), 'tcl');
        assert.equal(profileFileFormat(undefined, 'advanced_shot {}\nprofile_title {x}'), 'tcl');
    });

    test('a file that is neither is named as neither', () => {
        assert.equal(profileFileFormat('photo.jpg', 'ÿØÿà JFIF'), null);
        assert.equal(profileFileFormat('notes.txt', 'buy milk'), null);
        assert.equal(profileFileFormat('notes.txt', ''), null);
    });
});
