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
    const crosses = (box, line) => line.some((p, k) => {
        if (k === 0) return false;
        const a = line[k - 1];
        for (let j = 0; j <= 100; j += 1) {
            const x = a.x + ((p.x - a.x) * j) / 100;
            const y = a.y + ((p.y - a.y) * j) / 100;
            if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) return true;
        }
        return false;
    });

    test('a name never covers a curve; it moves to a free row below it', () => {
        const top = STEP.gap + PLOT.y;
        const line = [{ x: PLOT.x, y: top + 10 }, { x: PLOT.x + PLOT.width, y: top + 10 }];
        const placed = layoutStepLabels([{ x: 100, text: 'preinfusion' }], { ...STEP, lines: [line], clearance: 1 });
        assert.ok(placed[0], 'the name keeps a place');
        assert.equal(crosses(placed[0], line), false);
        assert.ok(placed[0].y > top + 10, 'it sits below the curve');
    });

    test('a curve across every row leaves the name out, not drawn over the curve', () => {
        const wall = (x) => [{ x, y: PLOT.y }, { x, y: PLOT.y + PLOT.height }];
        const placed = layoutStepLabels([{ x: 100, text: 'preinfusion' }], {
            ...STEP, lines: [wall(85), wall(120)], clearance: 1,
        });
        assert.equal(placed[0], null);
    });

    test('a name is cut short to stop before a curve when no row is free for all of it', () => {
        const line = [{ x: 200, y: PLOT.y }, { x: 200, y: PLOT.y + PLOT.height }];
        const placed = layoutStepLabels([{ x: 100, text: 'a long step name here' }], {
            ...STEP, lines: [line], clearance: 1,
        });
        assert.ok(placed[0].text.endsWith(ELLIPSIS), placed[0].text);
        assert.ok(placed[0].x + placed[0].width < 199);
        assert.ok(placed[0].x >= 100, 'it stays right of its marker');
    });

    test('a gap in a curve does not block the place above it', () => {
        const y = PLOT.y + STEP.gap + 8;
        const line = [{ x: PLOT.x, y }, { x: 90, y }, null, { x: 300, y }, { x: 400, y }];
        const [box] = layoutStepLabels([{ x: 100, text: 'bloom' }], { ...STEP, lines: [line], clearance: 1 });
        assert.equal(box.y, PLOT.y + STEP.gap, 'the name keeps the top row over the gap');
    });

    test('a curve just outside the plate but inside the clearance moves the name', () => {
        const top = PLOT.y + STEP.gap;
        const height = FONT.ascent + FONT.descent + 2 * STEP.pad;
        const y = top + height + 2;
        const line = [{ x: PLOT.x, y }, { x: PLOT.x + PLOT.width, y }];
        const near = layoutStepLabels([{ x: 100, text: 'bloom' }], { ...STEP, lines: [line], clearance: 1 });
        assert.equal(near[0].y, top, 'two pixels clear is enough for a clearance of one');
        const wide = layoutStepLabels([{ x: 100, text: 'bloom' }], { ...STEP, lines: [line], clearance: 3 });
        assert.ok(wide[0].y > y, 'a clearance of three moves the name below the curve');
    });

    test('a curve on the edge of the clearance moves the name', () => {
        const top = PLOT.y + STEP.gap;
        const height = FONT.ascent + FONT.descent + 2 * STEP.pad;
        for (const y of [top + height + 1, top + height + 1 - 1e-9]) {
            const line = [{ x: PLOT.x, y }, { x: PLOT.x + PLOT.width, y }];
            const [box] = layoutStepLabels([{ x: 100, text: 'bloom' }], { ...STEP, lines: [line], clearance: 1 });
            assert.ok(box.y > y, `a curve at ${y} moves the name below it ${JSON.stringify(box)}`);
        }
    });

    test('a name fits in a narrow band between two curves', () => {
        const top = PLOT.y + STEP.gap;
        const height = FONT.ascent + FONT.descent + 2 * STEP.pad;
        const row = height + STEP.gap;
        const upper = top + 2;
        const lower = top + row + height / 2;
        const across = (y) => [{ x: PLOT.x, y }, { x: PLOT.x + PLOT.width, y }];
        const [box] = layoutStepLabels([{ x: 100, text: 'bloom' }], {
            ...STEP, lines: [across(upper), across(lower), across(top + 2 * row + height / 2)], clearance: 1,
        });
        assert.ok(box.y > upper + 1 && box.y + box.height < lower - 1, JSON.stringify(box));
    });

    test('a diagonal curve through the row blocks only the part it crosses', () => {
        const top = PLOT.y + STEP.gap;
        const line = [{ x: 160, y: PLOT.y }, { x: 200, y: PLOT.y + PLOT.height }];
        const [box] = layoutStepLabels([{ x: 100, text: 'a long step name here' }], {
            ...STEP, lines: [line], clearance: 1,
        });
        const lineX = (y) => 160 + (40 * (y - PLOT.y)) / PLOT.height;
        assert.ok(box.text.endsWith(ELLIPSIS), box.text);
        assert.ok(box.x + box.width + 1 <= lineX(box.y), JSON.stringify(box));
        assert.ok(box.y > top, 'a longer cut fits lower down, where the curve is further right');
    });

    test('without curves the first rows are used, as before', () => {
        const [box] = layoutStepLabels([{ x: 100, text: 'bloom' }], { ...STEP, lines: [], clearance: 1 });
        assert.equal(box.y, PLOT.y + STEP.gap);
    });

    test('each name has a leader from its own marker to its plate', () => {
        const placed = layoutStepLabels([
            { x: 100, text: 'bloom' },
            { x: PLOT.x + PLOT.width - 2, text: 'end of the shot' },
        ], STEP);
        assert.deepEqual(placed[0].leader, { x1: 100, x2: placed[0].x, y: placed[0].y + placed[0].height / 2 });
        const last = placed[1];
        assert.ok(last.x + last.width <= PLOT.x + PLOT.width - 2, 'the last name sits left of its marker');
        assert.deepEqual(last.leader, { x1: PLOT.x + PLOT.width - 2, x2: last.x + last.width, y: last.y + last.height / 2 });
    });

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

    test('a name with a short form is drawn whole or as its short form, never cut', () => {
        const placed = layoutStepLabels([
            { x: 100, text: 'a very long step name indeed', short: '1' },
            { x: 110, text: 'b', short: '2' },
            { x: 120, text: 'c', short: '3' },
            { x: 200, text: 'decline', short: '4' },
        ], STEP);
        assert.equal(placed[0].text, '1');
        assert.equal(placed[0].x, 100 + STEP.gap, 'the number sits right of its marker');
        assert.equal(placed[3].text, 'decline');
        for (const box of placed) assert.ok(!box.text.endsWith(ELLIPSIS), box.text);
        assertApart(placed);
    });

    test('a name with a short form moves to the left whole before it falls back to the short form', () => {
        const placed = layoutStepLabels([
            { x: 300, text: 'decline', short: '1' },
            { x: 310, text: 'b', short: '2' },
            { x: 320, text: 'c', short: '3' },
            { x: 330, text: 'd', short: '4' },
        ], STEP);
        assert.equal(placed[0].text, 'decline');
        assert.ok(placed[0].x + placed[0].width <= 300 - STEP.gap, 'the whole name sits left of its marker');
    });

    test('a name with a short form keeps the short form beside a curve that leaves no room for the name', () => {
        const line = [{ x: 140, y: PLOT.y }, { x: 140, y: PLOT.y + PLOT.height }];
        const placed = layoutStepLabels([{ x: 100, text: 'a long step name here', short: '7' }], {
            ...STEP, lines: [line, [{ x: 60, y: PLOT.y }, { x: 60, y: PLOT.y + PLOT.height }]], clearance: 1,
        });
        assert.equal(placed[0].text, '7');
    });

    test('a name with a short form is omitted when neither form has a place', () => {
        const wall = (x) => [{ x, y: PLOT.y }, { x, y: PLOT.y + PLOT.height }];
        const placed = layoutStepLabels([{ x: 100, text: 'preinfusion', short: '1' }], {
            ...STEP, lines: [wall(95), wall(105)], clearance: 1,
        });
        assert.equal(placed[0], null);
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

    const nearCurve = (box, line, clearance) => line.some((p, k) => {
        if (k === 0) return false;
        const a = line[k - 1];
        for (let j = 0; j <= 200; j += 1) {
            const x = a.x + ((p.x - a.x) * j) / 200;
            const y = a.y + ((p.y - a.y) * j) / 200;
            if (x > box.x - clearance && x < box.x + box.width + clearance
                && y > box.y - clearance && y < box.y + box.height + clearance) return true;
        }
        return false;
    });

    test('times on a vertical curve sit beside it, never on it', () => {
        const line = [{ x: 150, y: 300 }, { x: 400, y: 290 }, { x: 400.5, y: 40 }];
        const marks = Array.from({ length: 5 }, (_, i) => ({
            x: 400 + i * 0.1, y: 290 - i * 40, radius: 4.5, text: `${i + 1}s`,
        }));
        const placed = layoutMarkLabels(marks, { ...MARK, lines: [line], clearance: 1.5 });
        assert.equal(placed.filter(Boolean).length, marks.length, 'every mark keeps its time');
        assertApart(placed);
        for (const box of placed) {
            assert.ok(boxInside(box, PLOT));
            assert.equal(nearCurve(box, line, 1.5), false, `${box.text} sits on the curve`);
        }
    });

    test('a time moves to a diagonal when the curve blocks the four sides', () => {
        const cross = [[{ x: 100, y: 200 }, { x: 300, y: 200 }], [{ x: 200, y: 60 }, { x: 200, y: 300 }]];
        const [box] = layoutMarkLabels([{ x: 200, y: 200, radius: 4, text: '7s' }],
            { ...MARK, lines: cross, clearance: 1 });
        assert.ok(box, 'the mark keeps its time');
        for (const line of cross) assert.equal(nearCurve(box, line, 1), false);
    });

    test('a time with no free place clear of the curves is omitted', () => {
        const fence = Array.from({ length: 41 }, (_, i) => [{ x: 150 + i * 2, y: 100 }, { x: 150 + i * 2, y: 300 }]);
        const [box] = layoutMarkLabels([{ x: 191, y: 200, radius: 4, text: '7s' }],
            { ...MARK, lines: fence, clearance: 1 });
        assert.equal(box, null);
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
