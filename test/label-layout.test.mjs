import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
    ELLIPSIS, fontExtent, layoutMarkLabels, layoutStepLabels,
} from '../src/lib/label-layout.js';

const measure = (text) => text.length * 7;
const PLOT = { x: 50, y: 20, width: 600, height: 300 };
const FONT = { ascent: 11, descent: 3 };
const STEP = { plot: PLOT, measure, ...FONT, pad: 2, gap: 4, rows: 3 };

const boxesOverlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height;
const boxInside = (box, bounds) => box.x >= bounds.x && box.y >= bounds.y
    && box.x + box.width <= bounds.x + bounds.width && box.y + box.height <= bounds.y + bounds.height;

function assertApart(boxes) {
    const placed = boxes.filter(Boolean);
    for (let i = 0; i < placed.length; i += 1) {
        for (let j = i + 1; j < placed.length; j += 1) {
            assert.equal(boxesOverlap(placed[i], placed[j]), false,
                `${placed[i].text} and ${placed[j].text} overlap`);
        }
    }
}

describe('step labels', () => {
    test('close markers with long names stagger into rows and never overlap', () => {
        const labels = [
            { x: 60, text: 'preinfusion temp boost' },
            { x: 80, text: 'preinfusion' },
            { x: 300, text: 'forced rise without limit' },
            { x: 340, text: 'rise and hold' },
            { x: 350, text: 'forced rise without limit' },
            { x: 380, text: 'decline' },
        ];
        const placed = layoutStepLabels(labels, STEP);
        assert.ok(placed.every(Boolean), 'every marker keeps a label');
        assertApart(placed);
        for (const box of placed) assert.ok(boxInside(box, PLOT), `${box.text} leaves the plot`);
        assert.deepEqual(new Set(placed.map((box) => box.y)).size, 3, 'the labels use three rows');
    });

    test('a name that runs into a later marker of its row is cut on an ellipsis', () => {
        const placed = layoutStepLabels([
            { x: 100, text: 'a very long step name indeed' },
            { x: 110, text: 'b' },
            { x: 120, text: 'c' },
            { x: 200, text: 'd' },
        ], STEP);
        assert.ok(placed[0].text.endsWith(ELLIPSIS), placed[0].text);
        assert.ok(placed[0].x + placed[0].width <= 200 - STEP.gap);
        assert.equal(placed[3].y, placed[0].y, 'the later marker reuses the row');
    });

    test('names are one horizontal line, right of their own marker', () => {
        const placed = layoutStepLabels([{ x: 100, text: 'bloom' }, { x: 400, text: 'pour' }], STEP);
        for (const [i, x] of [100, 400].entries()) {
            assert.equal(placed[i].height, FONT.ascent + FONT.descent + 2 * STEP.pad);
            assert.equal(placed[i].width, measure(placed[i].text) + 2 * STEP.pad);
            assert.equal(placed[i].x, x + STEP.gap);
            assert.equal(placed[i].textX, placed[i].x + STEP.pad);
        }
    });

    test('the top inset follows the font bounds', () => {
        for (const ascent of [8, 11, 20]) {
            const [box] = layoutStepLabels([{ x: 100, text: '1' }], { ...STEP, ascent });
            assert.equal(box.y, PLOT.y + STEP.gap, 'the plate starts one gap below the plot top');
            assert.equal(box.textY, PLOT.y + STEP.gap + STEP.pad + ascent,
                'the baseline is one ascent below the plate top, so no glyph rises past it');
        }
    });

    test('a marker at either edge keeps its label inside the plot', () => {
        const placed = layoutStepLabels([
            { x: PLOT.x, text: '1' },
            { x: PLOT.x + PLOT.width, text: '2' },
        ], STEP);
        assert.equal(placed[0].x, PLOT.x + STEP.gap);
        assert.ok(placed[1].x + placed[1].width <= PLOT.x + PLOT.width - STEP.gap,
            'the right-edge numeral moves left of its marker');
        for (const box of placed) assert.ok(boxInside(box, PLOT));
    });

    test('a marker outside the plot gets no label', () => {
        const placed = layoutStepLabels([{ x: PLOT.x - 1, text: '1' }, { x: Number.NaN, text: '2' }], STEP);
        assert.deepEqual(placed, [null, null]);
    });

    test('a label with no free row is omitted, not drawn over another', () => {
        const placed = layoutStepLabels([
            { x: 100, text: 'one' }, { x: 101, text: 'two' }, { x: 102, text: 'three' },
            { x: 103, text: 'four' }, { x: 104, text: 'five' }, { x: 105, text: 'six' },
        ], { ...STEP, rows: 2 });
        assertApart(placed);
        assert.equal(placed.filter(Boolean).length, 4, 'two rows on two sides hold four labels');
    });

    test('results stay in input order', () => {
        const placed = layoutStepLabels([{ x: 400, text: 'late' }, { x: 100, text: 'early' }], STEP);
        assert.equal(placed[0].text, 'late');
        assert.equal(placed[1].text, 'early');
    });
});

describe('mark labels', () => {
    const MARK = { plot: PLOT, measure, ...FONT, gap: 3 };

    test('labels on a near-vertical curve do not collide with each other or a mark', () => {
        const marks = Array.from({ length: 8 }, (_, i) => ({
            x: 400 + i * 0.5, y: 280 - i * 9, radius: 4.5, text: `${i + 1}s`,
        }));
        const placed = layoutMarkLabels(marks, MARK);
        assertApart(placed);
        const dots = marks.map((m) => ({ x: m.x - m.radius, y: m.y - m.radius, width: 2 * m.radius, height: 2 * m.radius }));
        for (const box of placed.filter(Boolean)) {
            assert.ok(boxInside(box, PLOT));
            for (const dot of dots) assert.equal(boxesOverlap(box, dot), false, `${box.text} covers a mark`);
        }
        assert.ok(placed.filter(Boolean).length >= 4, 'most marks keep their time');
    });

    test('a free mark is labelled above, centred', () => {
        const [box] = layoutMarkLabels([{ x: 200, y: 200, radius: 4, text: '5s' }], MARK);
        assert.equal(box.x, 200 - measure('5s') / 2);
        assert.equal(box.y + box.height, 200 - 4 - MARK.gap);
        assert.equal(box.textY, box.y + FONT.ascent);
    });

    test('a mark at the top edge is labelled beside or below it', () => {
        const [box] = layoutMarkLabels([{ x: 200, y: PLOT.y + 2, radius: 4, text: '5s' }], MARK);
        assert.ok(boxInside(box, PLOT));
    });

    test('a mark with no text is an obstacle only', () => {
        const placed = layoutMarkLabels([
            { x: 200, y: 200, radius: 4, text: null },
            { x: 200, y: 214, radius: 4, text: '9s' },
        ], MARK);
        assert.equal(placed[0], null);
        assert.equal(boxesOverlap(placed[1], { x: 196, y: 196, width: 8, height: 8 }), false);
    });
});

describe('text helpers', () => {
    test('a name is kept whole when it fits and cut on an ellipsis when not', () => {
        const one = { ...STEP, pad: 0, gap: 0, rows: 1 };
        const at = (space) => layoutStepLabels([{ x: 100, text: 'decline' }, { x: 100 + space, text: 'x' }], one)[0];
        assert.equal(at(100).text, 'decline');
        assert.equal(at(35).text, `decl${ELLIPSIS}`);
        const moved = at(10);
        assert.equal(moved.text, 'decline', 'below three letters the name moves left whole');
        assert.ok(moved.x + moved.width <= 100);
    });

    test('fontExtent reads the font box and falls back to em fractions', () => {
        assert.deepEqual(fontExtent({ fontBoundingBoxAscent: 13, fontBoundingBoxDescent: 4 }, 14), { ascent: 13, descent: 4 });
        assert.deepEqual(fontExtent({}, 10), { ascent: 8, descent: 2 });
    });
});
