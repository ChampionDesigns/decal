/**
 * A de1app profile file (.tcl) read into the profile shape ReaPrime stores.
 */

export const PROFILE_FILE_EXTENSIONS = Object.freeze(['.json', '.tcl']);

export const PROFILE_FILE_ACCEPT = [...PROFILE_FILE_EXTENSIONS, 'application/json'].join(',');

export const TCL_REFUSAL = Object.freeze({
    SYNTAX: 'syntax',
    NO_TITLE: 'no-title',
    NO_STEPS: 'no-steps',
    FIELD: 'field',
    PUMP: 'pump',
});

export const DEFAULT_PRESSURE_FLOW_LIMIT = 8;

const BEVERAGE_TYPES = Object.freeze(['espresso', 'calibrate', 'cleaning', 'manual', 'pourover']);

const BEVERAGE_ALIASES = Object.freeze({
    filter: 'pourover',
    tea: 'pourover',
    tea_portafilter: 'pourover',
    descale: 'cleaning',
});

const PROFILE_TYPES = Object.freeze({
    settings_2: 'settings_2a',
    settings_profile_pressure: 'settings_2a',
    settings_profile_flow: 'settings_2b',
    settings_profile_advanced: 'settings_2c',
    settings_2c2: 'settings_2c',
});

const EXIT_TYPE = /^(pressure|flow|power)_(over|under)$/;

const TCL_SPACE = /[ \t\n\r\v\f]/;

const BACKSLASH_LETTERS = Object.freeze({
    a: '\x07', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v',
});

const DE1APP_KEY = /(?:^|[\s{])(?:profile_title|advanced_shot|settings_profile_type)[\s{]/;

class TclRefusal extends Error {
    constructor(reason, detail = {}) {
        super(reason);
        this.reason = reason;
        this.detail = detail;
    }
}

function backslash(text, at) {
    const next = text[at + 1];
    if (next === undefined) return { value: '\\', end: at + 1 };
    if (next === '\n') {
        let end = at + 2;
        while (end < text.length && (text[end] === ' ' || text[end] === '\t')) end++;
        return { value: ' ', end };
    }
    if (Object.hasOwn(BACKSLASH_LETTERS, next)) return { value: BACKSLASH_LETTERS[next], end: at + 2 };
    const digits = (pattern, max, start) => {
        let end = start;
        while (end < text.length && end - start < max && pattern.test(text[end])) end++;
        return end;
    };
    if (/[0-7]/.test(next)) {
        const end = digits(/[0-7]/, 3, at + 1);
        return { value: String.fromCodePoint(parseInt(text.slice(at + 1, end), 8) & 0xff), end };
    }
    const hexWidth = { x: 2, u: 4, U: 8 }[next];
    if (hexWidth) {
        const end = digits(/[0-9a-fA-F]/, hexWidth, at + 2);
        if (end === at + 2) return { value: next, end };
        const code = parseInt(text.slice(at + 2, end), 16);
        return { value: code <= 0x10ffff ? String.fromCodePoint(code) : '�', end };
    }
    return { value: next, end: at + 2 };
}

function substituted(text, start, end) {
    let out = '';
    let at = start;
    while (at < end) {
        if (text[at] === '\\') {
            const step = backslash(text, at);
            out += step.value;
            at = step.end;
        } else {
            out += text[at];
            at++;
        }
    }
    return out;
}

/** The words of a Tcl list, with the quoting rules Tcl itself applies. */
export function tclList(text) {
    const source = String(text ?? '');
    const words = [];
    let at = 0;
    const endOfWord = (index) => {
        if (index < source.length && !TCL_SPACE.test(source[index])) {
            throw new TclRefusal(TCL_REFUSAL.SYNTAX);
        }
    };
    while (at < source.length) {
        if (TCL_SPACE.test(source[at])) { at++; continue; }
        if (source[at] === '{') {
            let depth = 1;
            let index = at + 1;
            while (index < source.length) {
                const c = source[index];
                if (c === '\\') { index += 2; continue; }
                if (c === '{') depth++;
                else if (c === '}' && --depth === 0) break;
                index++;
            }
            if (depth !== 0) throw new TclRefusal(TCL_REFUSAL.SYNTAX);
            words.push(source.slice(at + 1, index));
            endOfWord(index + 1);
            at = index + 1;
            continue;
        }
        if (source[at] === '"') {
            let index = at + 1;
            while (index < source.length && source[index] !== '"') {
                index += source[index] === '\\' ? 2 : 1;
            }
            if (index >= source.length) throw new TclRefusal(TCL_REFUSAL.SYNTAX);
            words.push(substituted(source, at + 1, index));
            endOfWord(index + 1);
            at = index + 1;
            continue;
        }
        let index = at;
        while (index < source.length && !TCL_SPACE.test(source[index])) {
            index += source[index] === '\\' ? 2 : 1;
        }
        index = Math.min(index, source.length);
        words.push(substituted(source, at, index));
        at = index;
    }
    return words;
}

function tclDict(text) {
    const words = tclList(text);
    if (words.length % 2 !== 0) throw new TclRefusal(TCL_REFUSAL.SYNTAX);
    const dict = new Map();
    for (let i = 0; i < words.length; i += 2) dict.set(words[i], words[i + 1]);
    return dict;
}

function numberOf(raw) {
    if (raw === undefined || raw === null) return null;
    const text = String(raw).trim();
    if (text === '') return null;
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
}

function minus(a, b) {
    return Math.round((a - b) * 1e9) / 1e9;
}

function reader(dict, where = {}) {
    const has = (key) => numberOf(dict.get(key)) !== null;
    return {
        text: (key) => dict.get(key),
        has,
        number: (key, fallback) => numberOf(dict.get(key)) ?? fallback,
        need: (key) => {
            const value = numberOf(dict.get(key));
            if (value === null) throw new TclRefusal(TCL_REFUSAL.FIELD, { ...where, field: key });
            return value;
        },
    };
}

/**
 * The frames de1app builds from a pressure (settings_2a) or flow (settings_2b)
 * profile, as step dictionaries in the file's own vocabulary.
 */
export function expandSimpleShot(knobs, kind) {
    const read = reader(knobs instanceof Map ? knobs : new Map(Object.entries(knobs ?? {})));
    const steps = [];
    let countStart = 0;

    const temperatureSteps = read.number('espresso_temperature_steps_enabled', 0) === 1;
    const temperature = temperatureSteps
        ? (n) => read.need(`espresso_temperature_${n}`)
        : () => read.need('espresso_temperature');
    const preinfusionTime = read.need('preinfusion_time');
    const boostLength = temperatureSteps ? read.number('temp_bump_time_seconds', 2) : 0;
    const preinfusionLength = Math.max(0, minus(preinfusionTime, boostLength));

    const limitKey = kind === 'pressure' ? 'maximum_flow' : 'maximum_pressure';
    const limitRangeKey = kind === 'pressure' ? 'maximum_flow_range_default' : 'maximum_pressure_range_default';
    const limitRangeDefault = kind === 'pressure' ? 1.0 : 0.9;
    const limit = read.number(limitKey, 0);
    const limited = (step) => (limit !== 0
        ? { ...step, max_flow_or_pressure: limit, max_flow_or_pressure_range: read.number(limitRangeKey, limitRangeDefault) }
        : step);

    const preinfusion = (name, seconds, temp) => ({
        name, temperature: temp, sensor: 'coffee', pump: 'flow', transition: 'fast',
        flow: read.number('preinfusion_flow_rate', 4), seconds, volume: 0, weight: 0,
        exit_if: 1, exit_type: 'pressure_over', exit_pressure_over: read.need('preinfusion_stop_pressure'),
    });
    if (boostLength > 0) {
        steps.push(preinfusion(kind === 'pressure' ? 'preinfusion temp boost' : 'preinfusion boost',
            boostLength, temperature(0)));
        countStart++;
    }
    if (preinfusionLength > 0) {
        steps.push(preinfusion('preinfusion', preinfusionLength, temperature(1)));
        countStart++;
    }

    let holdTime = read.need('espresso_hold_time');
    let declineTime = read.need('espresso_decline_time');
    const frame = (name, temp, pump, transition, target, seconds) => ({
        name, temperature: temp, sensor: 'coffee', pump, transition,
        [pump]: target, seconds, volume: 0, weight: 0, exit_if: 0,
    });

    if (kind === 'pressure') {
        const rise = (temp) => limited(frame('forced rise', temp, 'pressure', 'fast', read.need('espresso_pressure'), 3));
        if (holdTime > 0) {
            if (holdTime > 3) {
                steps.push(rise(temperature(2)));
                countStart++;
                holdTime = minus(holdTime, 3);
            }
            steps.push(limited(frame('rise and hold', temperature(2), 'pressure', 'fast',
                read.need('espresso_pressure'), holdTime)));
        }
        if (declineTime > 0) {
            if (holdTime < 3 && declineTime > 3) {
                steps.push(rise(temperature(3)));
                countStart++;
                declineTime = minus(declineTime, 3);
            }
            steps.push(limited(frame('decline', temperature(3), 'pressure', 'smooth',
                read.need('pressure_end'), declineTime)));
        }
    } else {
        if (holdTime > 0) {
            steps.push(limited(frame('hold', temperature(2), 'flow', 'fast',
                read.need('flow_profile_hold'), holdTime)));
        }
        if (declineTime > 0) {
            steps.push(limited(frame('decline', temperature(3), 'flow', 'smooth',
                read.need('flow_profile_decline'), declineTime)));
        }
    }

    if (steps.length === 0) {
        steps.push(frame('empty', 90, 'flow', 'smooth', 0, 0));
    }
    return { steps, countStart };
}

function exitOf(read) {
    if (read.number('exit_if', 0) !== 1) return null;
    const match = EXIT_TYPE.exec(String(read.text('exit_type') ?? '').trim().toLowerCase());
    if (!match) return null;
    const [, type, condition] = match;
    const value = read.number(`exit_${type}_${condition}`, null);
    return value === null ? null : { type, condition, value };
}

function stepOf(dict, index) {
    const where = { step: index + 1 };
    const read = reader(dict, where);
    const pump = String(read.text('pump') ?? 'pressure').trim().toLowerCase();
    if (pump !== 'pressure' && pump !== 'flow') {
        throw new TclRefusal(TCL_REFUSAL.PUMP, { ...where, pump });
    }
    const transition = String(read.text('transition') ?? '').trim().toLowerCase();
    const limit = read.number('max_flow_or_pressure', 0);
    const limitRange = read.number('max_flow_or_pressure_range', 0);
    const step = {
        name: String(read.text('name') ?? ''),
        pump,
        transition: transition === 'smooth' || transition === 'hold' ? transition : 'fast',
        exit: exitOf(read),
        volume: read.number('volume', 0),
        seconds: read.number('seconds', 0),
        weight: read.number('weight', 0),
        temperature: read.need('temperature'),
        sensor: String(read.text('sensor') ?? '').trim().toLowerCase() === 'water' ? 'water' : 'coffee',
        [pump]: read.need(pump),
        limiter: limit > 0 ? { value: limit, range: limitRange } : null,
    };
    return limit > 0 ? step : { ...step, ownLimitRange: limitRange };
}

function withDefaultFlowLimit(step, range, apply) {
    const { ownLimitRange, ...rest } = step;
    if (!apply || rest.pump !== 'pressure' || rest.limiter) return rest;
    const ownRange = ownLimitRange > 0 ? ownLimitRange : range;
    return { ...rest, limiter: { value: DEFAULT_PRESSURE_FLOW_LIMIT, range: ownRange } };
}

function profileTypeOf(raw, hasSteps) {
    const text = String(raw ?? '').trim();
    if (text === '') return hasSteps ? 'settings_2c' : 'settings_2a';
    return PROFILE_TYPES[text] ?? text;
}

function beverageOf(raw) {
    const text = String(raw ?? '').trim().toLowerCase();
    const type = BEVERAGE_ALIASES[text] ?? text;
    return BEVERAGE_TYPES.includes(type) ? type : 'espresso';
}

/**
 * A de1app profile as the profile body ReaPrime takes, or the reason it is refused.
 * Simple profiles get the frames de1app builds for them, and a pressure step with
 * no flow limit gets the limit de1app gives it when it loads the profile.
 */
export function profileFromTcl(text, { defaultFlowLimit = true } = {}) {
    try {
        const top = tclDict(text);
        const read = reader(top);
        const title = String(read.text('profile_title') ?? '').trim();
        if (!title) throw new TclRefusal(TCL_REFUSAL.NO_TITLE);

        const stored = tclList(read.text('advanced_shot') ?? '');
        const type = profileTypeOf(read.text('settings_profile_type'), stored.length > 0);
        const simple = type === 'settings_2a' || type === 'settings_2b';

        const knobs = new Map(top);
        if (defaultFlowLimit && type === 'settings_2a' && read.number('maximum_flow', 0) === 0) {
            knobs.set('maximum_flow', String(DEFAULT_PRESSURE_FLOW_LIMIT));
            if (read.number('maximum_flow_range_default', 0) <= 0) knobs.set('maximum_flow_range_default', '1.0');
        }
        let frames;
        let countStart;
        if (simple) {
            ({ steps: frames, countStart } = expandSimpleShot(knobs, type === 'settings_2a' ? 'pressure' : 'flow'));
            frames = frames.map((frame) => new Map(Object.entries(frame).map(([k, v]) => [k, String(v)])));
        } else {
            if (stored.length === 0) throw new TclRefusal(TCL_REFUSAL.NO_STEPS);
            frames = stored.map(tclDict);
            countStart = Math.trunc(read.number('final_desired_shot_volume_advanced_count_start', 0));
        }

        const limitRange = read.number('maximum_flow_range_default', 0) > 0
            ? read.number('maximum_flow_range_default', 1.0) : 1.0;
        const steps = frames.map((frame, index) =>
            withDefaultFlowLimit(stepOf(frame, index), limitRange, defaultFlowLimit && !simple));

        const weight = read.number('final_desired_shot_weight', 0);
        const volume = read.number('final_desired_shot_volume', weight);
        return Object.freeze({
            ok: true,
            profile: {
                title,
                author: String(read.text('author') ?? ''),
                notes: String(read.text('profile_notes') ?? ''),
                beverage_type: beverageOf(read.text('beverage_type')),
                steps,
                version: '2',
                target_volume: simple ? volume : read.number('final_desired_shot_volume_advanced', 0),
                target_weight: simple ? weight : read.number('final_desired_shot_weight_advanced', weight),
                target_volume_count_start: countStart,
                tank_temperature: read.number('tank_desired_water_temperature', 0),
            },
        });
    } catch (error) {
        if (!(error instanceof TclRefusal)) throw error;
        return Object.freeze({ ok: false, reason: error.reason, detail: Object.freeze({ ...error.detail }) });
    }
}

/** Which reader a picked file goes to: its name first, then its first word. */
export function profileFileFormat(name, text) {
    const fileName = String(name ?? '').trim().toLowerCase();
    if (fileName.endsWith('.json')) return 'json';
    if (fileName.endsWith('.tcl')) return 'tcl';
    const body = String(text ?? '').trimStart();
    if (body.startsWith('{') || body.startsWith('[')) return 'json';
    return DE1APP_KEY.test(` ${body}`) ? 'tcl' : null;
}
