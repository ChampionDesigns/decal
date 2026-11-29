/**
 * Where text goes on a plot canvas: inside the plot, clear of every other label.
 *
 * Pure geometry in canvas pixels. The caller measures text and draws; nothing here
 * touches a canvas. A label that has no free place is omitted, never drawn over another.
 */

export const ELLIPSIS = '…';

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

function fitText(text, width, measure, minChars = 3) {
    if (!(width > 0)) return null;
    if (measure(text) <= width) return text;
    const floor = Math.min(minChars, text.length);
    for (let k = text.length - 1; k >= floor && k > 0; k -= 1) {
        const cut = `${text.slice(0, k).trimEnd()}${ELLIPSIS}`;
        if (measure(cut) <= width) return cut;
    }
    return null;
}

function inset(box, by) {
    return { x: box.x + by, y: box.y + by, width: box.width - 2 * by, height: box.height - 2 * by };
}

/**
 * Horizontal step labels along the top of a plot, each beside its own marker.
 *
 * `labels` is `[{ x, text }]`, x in canvas pixels. A label sits right of its marker,
 * in the first of `rows` rows that is free, or left of it when the right has no room.
 * A label reaches at most to the marker `rows` places on, so every marker keeps a row;
 * a name longer than that is cut on an ellipsis before it moves to the left.
 * Returns one entry per label, in input order:
 * `{ text, x, y, width, height, textX, textY }` with `textY` the alphabetic baseline,
 * or null for a label with no place.
 */
export function layoutStepLabels(labels, {
    plot, measure, ascent, descent, pad = 0, gap = 0, rows = 1,
} = {}) {
    const bounds = inset(plot, gap);
    const right = bounds.x + bounds.width;
    const height = ascent + descent + 2 * pad;
    const result = labels.map(() => null);
    const order = labels
        .map((label, index) => ({ label, index }))
        .filter(({ label }) => Number.isFinite(label?.x) && label.x >= plot.x
            && label.x <= plot.x + plot.width && typeof label.text === 'string' && label.text !== '')
        .sort((a, b) => a.label.x - b.label.x);
    const xs = order.map(({ label }) => label.x);
    const taken = [];

    const tryPlace = (index, text, x, y) => {
        const box = { x, y, width: measure(text) + 2 * pad, height };
        if (!boxInside(box, bounds)) return false;
        if (taken.some((other) => boxesOverlap(box, other, gap))) return false;
        taken.push(box);
        result[index] = { text, ...box, textX: x + pad, textY: y + pad + ascent };
        return true;
    };

    order.forEach(({ label, index }, i) => {
        const rightLimit = i + rows < xs.length ? Math.min(right, xs[i + rows] - gap) : right;
        const leftLimit = i - rows >= 0 ? Math.max(bounds.x, xs[i - rows] + gap) : bounds.x;
        const rightSpace = rightLimit - (label.x + gap) - 2 * pad;
        const leftSpace = (label.x - gap) - leftLimit - 2 * pad;
        const rowY = (row) => bounds.y + row * (height + gap);
        const sides = [
            { space: rightSpace, at: () => label.x + gap },
            { space: leftSpace, at: (w) => label.x - gap - w - 2 * pad },
        ];
        for (const side of sides) {
            for (const whole of [true, false]) {
                const text = whole
                    ? (measure(label.text) <= side.space ? label.text : null)
                    : fitText(label.text, side.space, measure);
                if (!text) continue;
                for (let row = 0; row < rows; row += 1) {
                    if (tryPlace(index, text, side.at(measure(text)), rowY(row))) return;
                }
            }
        }
    });
    return result;
}

/**
 * Text beside point marks: above the mark, else right, left or below it.
 *
 * `marks` is `[{ x, y, radius, text }]` in canvas pixels. Every mark is an obstacle,
 * whether or not it has text. Marks are placed in input order. Returns one entry per
 * mark: `{ text, x, y, width, height, textX, textY }` with `textX` the left edge and
 * `textY` the alphabetic baseline, or null for a mark with no text or no free place.
 */
export function layoutMarkLabels(marks, {
    plot, measure, ascent, descent, gap = 0,
} = {}) {
    const height = ascent + descent;
    const taken = [];
    for (const mark of marks) {
        if (!Number.isFinite(mark?.x) || !Number.isFinite(mark?.y)) continue;
        const r = mark.radius > 0 ? mark.radius : 0;
        taken.push({ x: mark.x - r, y: mark.y - r, width: 2 * r, height: 2 * r });
    }
    return marks.map((mark) => {
        if (!mark?.text || !Number.isFinite(mark.x) || !Number.isFinite(mark.y)) return null;
        const r = mark.radius > 0 ? mark.radius : 0;
        const width = measure(mark.text);
        const candidates = [
            { x: mark.x - width / 2, y: mark.y - r - gap - height },
            { x: mark.x + r + gap, y: mark.y - height / 2 },
            { x: mark.x - r - gap - width, y: mark.y - height / 2 },
            { x: mark.x - width / 2, y: mark.y + r + gap },
        ];
        for (const { x, y } of candidates) {
            const box = { x, y, width, height };
            if (!boxInside(box, plot)) continue;
            if (taken.some((other) => boxesOverlap(box, other, 0))) continue;
            taken.push(box);
            return { text: mark.text, ...box, textX: x, textY: y + ascent };
        }
        return null;
    });
}
