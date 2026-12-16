

import { hasReading } from '../data/reading.js';
import { ENJOYMENT_MAX, readStoredShot, shotDose } from '../data/rea-shot-record.js';
import { de1EmulationName, shotRanAsDe1 } from './de1-emulation.js';

/** The one mark, when the caller states none. Same character as `units.js` NO_READING_MARK. */
export const DEFAULT_DASH = '—';

const SCALE_MARK = '/';

/** Where a cell's number comes from. Three sources, and none of them is the DOM. */
export const CELL_SOURCE = Object.freeze({
    /** The record shell: id, timestamp, workflow. Served on the list payload. */
    RECORD: 'record',
    /** `ShotAnnotations`. Served on the list payload, when the shot carries one. */
    ANNOTATION: 'annotation',
    /** The derived scalars. Needs the measurements array, so needs the one walk. */
    DERIVATION: 'derivation',
});

export const SUMMARY_SCALAR_KEYS = Object.freeze({
    /** R5. `shot_record.dart` emits no duration in either toJson. */
    durationSeconds: null,
    peakPressure: null,
    /** R5. */
    averageFlow: null,
    /** R5. */
    averagePressure: null,
    /** R5. */
    peakFlowAfterFirstDrop: null,
    /** R5. Needs the weight channel, which only the walk has. */
    timeToFirstDrop: null,
    /** SERVED. ReaPrime's own nullable double, its own DB column. */
    yield: 'actualYield',
    /** SERVED. */
    enjoyment: 'enjoyment',
    /** SERVED, but through `shotDose`'s two named rungs — see `summaryScalars`. */
    dose: 'actualDoseWeight',
});

const LIST_SCALAR_FIELDS = Object.freeze({
    durationSeconds: 'durationSeconds',
    peakPressure: 'peakPressureBar',
    averageFlow: 'averageFlowMlPerSecond',
});

function servesListScalars(summary) {
    return !!summary && typeof summary === 'object'
        && Object.values(LIST_SCALAR_FIELDS).every((field) => Object.hasOwn(summary, field));
}

function withListScalars(scalars, summary) {
    const merged = { ...scalars };
    for (const [scalar, field] of Object.entries(LIST_SCALAR_FIELDS)) {
        merged[scalar] = hasReading(summary[field]) ? summary[field] : null;
    }
    return Object.freeze(merged);
}

/** Scalars a summary can never answer today. Their dash is R5's shape, stated once. */
export const R5_ABSENT_SCALARS = Object.freeze(
    Object.keys(SUMMARY_SCALAR_KEYS).filter((key) => SUMMARY_SCALAR_KEYS[key] === null),
);

/* ─────────────────────────────────────────────────────────────────────── formatting */

const round = (value, decimals) => {
    const factor = 10 ** decimals;
    return (Math.round(value * factor) / factor).toFixed(decimals);
};

export function scalarText(value, { decimals = 1, unit = null, scale = null, dash = DEFAULT_DASH } = {}) {
    if (!hasReading(value)) return dash;
    if (scale !== null) return `${round(value, decimals)}${SCALE_MARK}${scale}`;
    return unit ? `${round(value, decimals)} ${unit}` : round(value, decimals);
}

export function ratioText(value, { dash = DEFAULT_DASH } = {}) {
    if (!hasReading(value)) return dash;
    const two = round(value, 2);
    return `1:${two.endsWith('0') ? round(value, 1) : two}`;
}

/* ──────────────────────────────────────────────────────────────────────── the clock */

const pad2 = (n) => String(n).padStart(2, '0');

const DATE_SEPARATOR = '/';
const joinDate = (parts) => parts.join(DATE_SEPARATOR);

export function shotClock(timestamp) {
    const at = new Date(timestamp);
    if (Number.isNaN(at.getTime())) {
        return Object.freeze({
            ok: false, at: null, time: null, seconds: null, date: null, dateFull: null, dateSummary: null,
        });
    }
    return Object.freeze({
        ok: true,
        at,
        /** HH:MM. The one a comparison legend has room for. */
        time: `${pad2(at.getHours())}:${pad2(at.getMinutes())}`,
        seconds: `${pad2(at.getHours())}:${pad2(at.getMinutes())}:${pad2(at.getSeconds())}`,
        /** DD/MM. */
        date: joinDate([pad2(at.getDate()), pad2(at.getMonth() + 1)]),
        /** DD/MM/YY, for a list that spans more than a morning. */
        dateFull: joinDate([pad2(at.getDate()), pad2(at.getMonth() + 1), String(at.getFullYear()).slice(2)]),
        dateSummary: joinDate([String(at.getFullYear()), pad2(at.getMonth() + 1), pad2(at.getDate())]),
    });
}

/** The short form: HH:MM, for a legend entry that has to fit beside five others. */
export function shotShortLabel(shot, { dash = DEFAULT_DASH } = {}) {
    const clock = shotClock(shot && shot.timestamp);
    return clock.ok ? clock.time : dash;
}

export function shotOptionLabel(shot, {
    dash = DEFAULT_DASH, separator = '  ·  ', seconds = false, suffix = null,
} = {}) {
    const clock = shotClock(shot && shot.timestamp);
    const stamp = clock.ok ? `${clock.date} ${seconds ? clock.seconds : clock.time}` : dash;
    const title = shotName(shot);
    const grams = readAnnotation(shot, 'actualYield');
    const bits = [stamp];
    if (title) bits.push(title);
    if (hasReading(grams)) bits.push(`${round(grams, 1)} g`);
    if (suffix !== null) bits.push(`#${suffix}`);
    return bits.join(separator);
}

/** The profile's title, or `null`. Never a string this module chose. */
function shotTitle(shot) {
    const title = shot && shot.workflow && shot.workflow.profile
        ? shot.workflow.profile.title : null;
    return typeof title === 'string' && title !== '' ? title : null;
}

export function shotName(shot) {
    return de1EmulationName(shotTitle(shot), shotRanAsDe1(shot));
}

export function shotGrind(shot) {
    const context = shot && shot.workflow && shot.workflow.context ? shot.workflow.context : null;
    const raw = context ? context.grinderSetting : null;
    if (raw === null || raw === undefined || raw === '') return null;
    const value = Number(raw);
    return Number.isFinite(value) ? value : null;
}

/* ─────────────────────────────────────────────────────────────────────── the scalars */

function readAnnotation(shot, key) {
    const annotations = shot && typeof shot === 'object' && shot.annotations
        && typeof shot.annotations === 'object' ? shot.annotations : null;
    if (!annotations || !Object.hasOwn(annotations, key)) return null;
    const value = annotations[key];
    return hasReading(value) ? value : null;
}

/** The full scalar shape, all twelve keys null. The same shape a refused derivation has. */
export function emptyScalars() {
    return Object.freeze({
        durationSeconds: null,
        dose: null,
        doseSource: null,
        yield: null,
        yieldSource: null,
        ratio: null,
        timeToFirstDrop: null,
        averageFlow: null,
        peakFlowAfterFirstDrop: null,
        peakPressure: null,
        averagePressure: null,
        enjoyment: null,
    });
}

export function summaryScalars(shot, { keys = SUMMARY_SCALAR_KEYS } = {}) {
    if (!shot || typeof shot !== 'object') return emptyScalars();
    const stored = readStoredShot(shot);
    const dose = shotDose(stored);
    const doseValue = hasReading(dose.value) ? dose.value : null;

    const scalars = { ...emptyScalars() };
    for (const [scalar, key] of Object.entries(keys)) {
        if (key === null || scalar === 'dose') continue;
        if (!Object.hasOwn(scalars, scalar)) continue;
        scalars[scalar] = readAnnotation(shot, key);
    }
    scalars.dose = doseValue;
    scalars.doseSource = dose.source;
    scalars.yieldSource = scalars.yield === null ? null : 'annotation';
    scalars.ratio = doseValue !== null && scalars.yield !== null && doseValue > 0
        ? scalars.yield / doseValue
        : null;
    return Object.freeze(scalars);
}

export function shotScalars({ summary = null, derivation = null, keys = SUMMARY_SCALAR_KEYS } = {}) {
    const walked = derivation && derivation.ok === true && derivation.scalars
        ? derivation.scalars : null;
    const stated = summaryScalars(summary, { keys });
    if (!walked) return stated;

    const merged = { ...walked };
    for (const [scalar, key] of Object.entries(keys)) {
        if (key === null) continue;
        if (stated[scalar] !== null) merged[scalar] = stated[scalar];
    }
    if (stated.yield !== null) merged.yieldSource = 'annotation';
    if (stated.dose !== null) merged.doseSource = stated.doseSource;
    merged.ratio = merged.dose !== null && merged.yield !== null && merged.dose > 0
        ? merged.yield / merged.dose
        : null;
    return Object.freeze(merged);
}

/* ─────────────────────────────────────────────────────────────────────── the columns */

export const HISTORY_COLUMNS = Object.freeze([
    Object.freeze({
        key: 'date', source: CELL_SOURCE.RECORD, from: 'timestamp',
        align: 'start', grow: 1, unit: null, decimals: null, ink: 'var(--ui-muted)',
    }),
    Object.freeze({
        key: 'time', source: CELL_SOURCE.RECORD, from: 'timestamp',
        align: 'start', grow: 1, unit: null, decimals: null, ink: 'var(--ui-muted)',
    }),
    Object.freeze({
        key: 'profile', source: CELL_SOURCE.RECORD, from: 'workflow.profile.title',
        align: 'start', grow: 3, unit: null, decimals: null, ink: null,
    }),
    Object.freeze({
        key: 'duration', source: CELL_SOURCE.DERIVATION, from: 'scalars.durationSeconds',
        align: 'end', grow: 1, unit: 's', decimals: 0, ink: 'var(--ui-text-2)',
    }),
    Object.freeze({
        key: 'yield', source: CELL_SOURCE.ANNOTATION, from: 'scalars.yield',
        align: 'end', grow: 1, unit: 'g', decimals: 1, ink: 'var(--ui-text-2)',
    }),
    Object.freeze({
        key: 'peakPressure', source: CELL_SOURCE.DERIVATION, from: 'scalars.peakPressure',
        align: 'end', grow: 1, unit: 'bar', decimals: 1, ink: 'var(--ui-text-2)',
    }),
    Object.freeze({
        key: 'averageFlow', source: CELL_SOURCE.DERIVATION, from: 'scalars.averageFlow',
        align: 'end', grow: 1, unit: 'mL/s', decimals: 1, ink: 'var(--ui-text-2)',
    }),
    Object.freeze({
        key: 'enjoyment', source: CELL_SOURCE.ANNOTATION, from: 'scalars.enjoyment',
        align: 'end', grow: 1, unit: null, decimals: 1, scale: ENJOYMENT_MAX, ink: 'var(--ui-text-2)',
    }),
]);

/** The scalar a column reads, or null for the two that read the record shell. */
export function columnScalarKey(column) {
    return column.from.startsWith('scalars.') ? column.from.slice('scalars.'.length) : null;
}

export function shotRow({
    summary = null, derivation = null, dash = DEFAULT_DASH, keys = SUMMARY_SCALAR_KEYS, label = null,
} = {}) {
    const listValues = servesListScalars(summary);
    const walkedOrStated = shotScalars({ summary, derivation, keys });
    const scalars = listValues ? withListScalars(walkedOrStated, summary) : walkedOrStated;
    const clock = shotClock(summary && summary.timestamp);
    const title = shotName(summary);
    const cells = {};
    for (const column of HISTORY_COLUMNS) {
        const scalarKey = columnScalarKey(column);
        if (scalarKey !== null) {
            const value = scalars[scalarKey] ?? null;
            cells[column.key] = Object.freeze({
                value: hasReading(value) ? value : null,
                text: scalarText(value, {
                    decimals: column.decimals ?? 1, unit: column.unit, scale: column.scale ?? null, dash,
                }),
                present: hasReading(value),
                source: column.source,
            });
            continue;
        }
        const text = column.key === 'time' ? (clock.ok ? clock.time : dash)
            : column.key === 'date' ? (clock.ok ? clock.dateFull : dash)
                : (title ?? dash);
        cells[column.key] = Object.freeze({
            value: column.key === 'profile' ? shotTitle(summary) : (clock.ok ? clock.at : null),
            text,
            present: column.key === 'profile' ? title !== null : clock.ok,
            source: column.source,
        });
    }
    return Object.freeze({
        id: summary && typeof summary.id === 'string' ? summary.id : null,
        label: label ?? shotOptionLabel(summary, { dash }),
        shortLabel: shotShortLabel(summary, { dash }),
        title,
        clock,
        scalars,
        cells: Object.freeze(cells),
        listValues,
        /** Whether these scalars came from the one walk. False is not a failure. */
        hasDerivation: !!(derivation && derivation.ok === true),
    });
}

function groupBy(list, keyOf) {
    const groups = new Map();
    list.forEach((item, index) => {
        const key = keyOf(item, index);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(index);
    });
    return groups;
}

function distinctLabels(list, dash) {
    const labels = list.map((summary) => shotOptionLabel(summary, { dash }));
    for (const indices of groupBy(labels, (label) => label).values()) {
        if (indices.length < 2) continue;
        for (const i of indices) labels[i] = shotOptionLabel(list[i], { dash, seconds: true });
    }
    for (const indices of groupBy(labels, (label) => label).values()) {
        if (indices.length < 2) continue;
        const idOf = (i) => (list[i] && typeof list[i].id === 'string' ? list[i].id : '');
        const ordered = [...indices].sort((x, y) => (idOf(x) < idOf(y) ? -1 : idOf(x) > idOf(y) ? 1 : x - y));
        ordered.forEach((i, n) => {
            labels[i] = shotOptionLabel(list[i], { dash, seconds: true, suffix: n + 1 });
        });
    }
    return labels;
}

export function shotRows(items, { derivations = null, dash = DEFAULT_DASH, keys = SUMMARY_SCALAR_KEYS } = {}) {
    const list = Array.isArray(items) ? items : [];
    const labels = distinctLabels(list, dash);
    return Object.freeze(list.map((summary, index) => shotRow({
        label: labels[index],
        summary,
        derivation: derivations && summary && typeof summary.id === 'string'
            ? derivations[summary.id] ?? null
            : null,
        dash,
        keys,
    })));
}
