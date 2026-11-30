/**
 * Where text goes on a plot canvas: inside the plot, clear of every other label.
 *
 * Pure geometry in canvas pixels. The caller measures text and draws; nothing here
 * touches a canvas. A label that has no free place is omitted, never drawn over another.
 */

export const ELLIPSIS = '…';

const TOUCH = 0.01;

function boxesOverlap(a, b, gap = 0) {
    return a.x < b.x + b.width + gap && b.x < a.x + a.width + gap
        && a.y < b.y + b.height + gap && b.y < a.y + a.height + gap;
}

function boxInside(box, bounds) {
    return box.x >= bounds.x && box.y >= bounds.y
        && box.x + box.width <= bounds.x + bounds.width
        && box.y + box.height <= bounds.y + bounds.height;
}

/** The font's own ascent and descent, from a `TextMetrics`; em fractions when it has none. */
export function fontExtent(metrics, fontPx) {
    const ascent = metrics?.fontBoundingBoxAscent;
    const descent = metrics?.fontBoundingBoxDescent;
    return {
        ascent: Number.isFinite(ascent) && ascent > 0 ? ascent : fontPx * 0.8,
        descent: Number.isFinite(descent) && descent >= 0 ? descent : fontPx * 0.2,
    };
}

function segmentsOf(lines) {
    const segments = [];
    for (const line of lines ?? []) {
        for (let k = 1; k < (line?.length ?? 0); k += 1) {
            const a = line[k - 1];
            const b = line[k];
            if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y)
                || !Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
            segments.push({ a, b, minY: Math.min(a.y, b.y), maxY: Math.max(a.y, b.y) });
        }
    }
    return segments;
}

/** The x spans where curves pass through a horizontal band, merged and sorted. */
function blockedSpans(segments, top, bottom, clearance) {
    const y0 = top - clearance - TOUCH;
    const y1 = bottom + clearance + TOUCH;
    const spans = [];
    for (const { a, b, minY, maxY } of segments) {
        if (maxY < y0 || minY > y1) continue;
        let from = 0;
        let to = 1;
        if (b.y !== a.y) {
            const t0 = (y0 - a.y) / (b.y - a.y);
            const t1 = (y1 - a.y) / (b.y - a.y);
            from = Math.max(0, Math.min(t0, t1));
            to = Math.min(1, Math.max(t0, t1));
        }
        const xa = a.x + (b.x - a.x) * from;
        const xb = a.x + (b.x - a.x) * to;
        spans.push([Math.min(xa, xb) - clearance - TOUCH, Math.max(xa, xb) + clearance + TOUCH]);
    }
    spans.sort((p, q) => p[0] - q[0]);
    const merged = [];
    for (const span of spans) {
        const last = merged[merged.length - 1];
        if (last && span[0] <= last[1]) last[1] = Math.max(last[1], span[1]);
        else merged.push(span);
    }
    return merged;
}

function spanFree(spans, from, to) {
    let lo = 0;
    let hi = spans.length;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (spans[mid][1] < from) lo = mid + 1;
        else hi = mid;
    }
    return lo >= spans.length || spans[lo][0] > to;
}

function textChoices(text, space, measure, minChars = 3) {
    const choices = [];
    if (!(space > 0)) return choices;
    if (measure(text) <= space) choices.push(text);
    const floor = Math.min(minChars, text.length);
    for (let k = text.length - 1; k >= floor && k > 0; k -= 1) {
        const cut = `${text.slice(0, k).trimEnd()}${ELLIPSIS}`;
        if (measure(cut) <= space && cut !== choices[choices.length - 1]) choices.push(cut);
    }
    return choices;
}

function inset(box, by) {
    return { x: box.x + by, y: box.y + by, width: box.width - 2 * by, height: box.height - 2 * by };
}

/**
 * Horizontal step labels along the top of a plot, each beside its own marker.
 *
 * `labels` is `[{ x, text, short }]`, x in canvas pixels, `short` optional. A label sits right of its marker,
 * in the first of `rows` rows that is free, or left of it when the right has no room.
 * A label reaches at most to the marker `rows` places on, so every marker keeps a row;
 * a name longer than that is cut on an ellipsis before it moves to the left.
 * A label with a `short` text is never cut: when the whole name has no place on
 * either side, the short text takes its place, and the label is omitted only when
 * that has no place either.
 * `lines` are the drawn curves, `[[{ x, y }]]` in canvas pixels: a place that crosses
 * one, or comes within `clearance` of it, is not used, so a name never hides the data.
 * With curves, a label may go below the first `rows` rows, in steps of a quarter row
 * down to the plot bottom, and a shorter cut is tried before a name is omitted.
 * Returns one entry per label, in input order:
 * `{ text, x, y, width, height, textX, textY, leader }` with `textY` the alphabetic
 * baseline and `leader` `{ x1, x2, y }` the short line from the marker to the plate,
 * or null for a label with no place.
 */
export function layoutStepLabels(labels, {
    plot, measure, ascent, descent, pad = 0, gap = 0, rows = 1, lines = [], clearance = 0,
} = {}) {
    const bounds = inset(plot, gap);
    const right = bounds.x + bounds.width;
    const height = ascent + descent + 2 * pad;
    const segments = segmentsOf(lines);
    const levels = Array.from({ length: rows }, (_, row) => bounds.y + row * (height + gap));
    if (segments.length) {
        const step = (height + gap) / 4;
        for (let y = bounds.y + step; y + height <= bounds.y + bounds.height; y += step) {
            if (!levels.some((taken) => Math.abs(taken - y) < 0.5)) levels.push(y);
        }
    }
    const result = labels.map(() => null);
    const order = labels
        .map((label, index) => ({ label, index }))
        .filter(({ label }) => Number.isFinite(label?.x) && label.x >= plot.x
            && label.x <= plot.x + plot.width && typeof label.text === 'string' && label.text !== '')
        .sort((a, b) => a.label.x - b.label.x);
    const xs = order.map(({ label }) => label.x);
    const taken = [];
    const spans = new Map();
    const spansAt = (y) => {
        if (!spans.has(y)) spans.set(y, blockedSpans(segments, y, y + height, clearance));
        return spans.get(y);
    };

    const tryPlace = (index, marker, text, x, y) => {
        const box = { x, y, width: measure(text) + 2 * pad, height };
        if (!boxInside(box, bounds)) return false;
        if (taken.some((other) => boxesOverlap(box, other, gap))) return false;
        const end = box.x + box.width;
        if (segments.length && !spanFree(spansAt(y), box.x, end)) return false;
        taken.push(box);
        const edge = box.x >= marker ? box.x : end;
        result[index] = {
            text, ...box, textX: x + pad, textY: y + pad + ascent,
            leader: { x1: marker, x2: edge, y: y + height / 2 },
        };
        return true;
    };

    const placeWhole = (index, label, side, text) => measure(text) <= side.space
        && levels.some((y) => tryPlace(index, label.x, text, side.at(measure(text)), y));

    order.forEach(({ label, index }, i) => {
        const rightLimit = i + rows < xs.length ? Math.min(right, xs[i + rows] - gap) : right;
        const leftLimit = i - rows >= 0 ? Math.max(bounds.x, xs[i - rows] + gap) : bounds.x;
        const sides = [
            { space: rightLimit - (label.x + gap) - 2 * pad, at: () => label.x + gap },
            { space: (label.x - gap) - leftLimit - 2 * pad, at: (w) => label.x - gap - w - 2 * pad },
        ];
        if (typeof label.short === 'string' && label.short !== '') {
            for (const text of [label.text, label.short]) {
                if (sides.some((side) => placeWhole(index, label, side, text))) return;
            }
            return;
        }
        for (const side of sides) {
            for (const text of textChoices(label.text, side.space, measure)) {
                for (const y of levels) {
                    if (tryPlace(index, label.x, text, side.at(measure(text)), y)) return;
                }
            }
        }
    });
    return result;
}

/**
 * Text beside point marks: above the mark, else right, left, below or on a diagonal.
 *
 * `marks` is `[{ x, y, radius, text }]` in canvas pixels. Every mark is an obstacle,
 * whether or not it has text. `lines` are the drawn curves, `[[{ x, y }]]` in canvas
 * pixels: a place that crosses one, or comes within `clearance` of it, is not used.
 * When no place next to the mark is free, the places one text height further out are tried.
 * Marks are placed in input order. Returns one entry per
 * mark: `{ text, x, y, width, height, textX, textY }` with `textX` the left edge and
 * `textY` the alphabetic baseline, or null for a mark with no text or no free place.
 */
export function layoutMarkLabels(marks, {
    plot, measure, ascent, descent, gap = 0, lines = [], clearance = 0,
} = {}) {
    const height = ascent + descent;
    const segments = segmentsOf(lines);
    const taken = [];
    for (const mark of marks) {
        if (!Number.isFinite(mark?.x) || !Number.isFinite(mark?.y)) continue;
        const r = mark.radius > 0 ? mark.radius : 0;
        taken.push({ x: mark.x - r, y: mark.y - r, width: 2 * r, height: 2 * r });
    }
    const clearOfLines = (box) => !segments.length
        || spanFree(blockedSpans(segments, box.y, box.y + box.height, clearance), box.x, box.x + box.width);
    return marks.map((mark) => {
        if (!mark?.text || !Number.isFinite(mark.x) || !Number.isFinite(mark.y)) return null;
        const r = mark.radius > 0 ? mark.radius : 0;
        const width = measure(mark.text);
        const candidates = [];
        for (const away of [gap, gap + height]) {
            const reach = r + away;
            candidates.push(
                { x: mark.x - width / 2, y: mark.y - reach - height },
                { x: mark.x + reach, y: mark.y - height / 2 },
                { x: mark.x - reach - width, y: mark.y - height / 2 },
                { x: mark.x - width / 2, y: mark.y + reach },
                { x: mark.x + reach, y: mark.y - reach - height },
                { x: mark.x - reach - width, y: mark.y - reach - height },
                { x: mark.x + reach, y: mark.y + reach },
                { x: mark.x - reach - width, y: mark.y + reach },
            );
        }
        for (const { x, y } of candidates) {
            const box = { x, y, width, height };
            if (!boxInside(box, plot)) continue;
            if (taken.some((other) => boxesOverlap(box, other, 0))) continue;
            if (!clearOfLines(box)) continue;
            taken.push(box);
            return { text: mark.text, ...box, textX: x, textY: y + ascent };
        }
        return null;
    });
}
