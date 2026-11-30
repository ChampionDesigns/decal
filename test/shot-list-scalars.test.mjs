import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { DEFAULT_DASH, shotRows } from '../src/lib/shot-summary.js';
import { deriveFromRecord } from '../src/lib/shot-derivation.js';
import { createShotsStore } from '../src/stores/shots-store.js';

const REPO = path.resolve(fileURLToPath(new URL('../', import.meta.url)));
const fixture = (name) => JSON.parse(readFileSync(path.join(REPO, 'tools/rea-fixtures', name), 'utf8'));

const PAGE = fixture('api__v1__shots~limit=20~offset=0~order=desc.json');
const RECORD = fixture('api__v1__shots__5fc3f631-6b18-471b-9800-00d552dbbecb.json');

const LIST_KEYS = ['durationSeconds', 'peakPressureBar', 'averageFlowMlPerSecond'];
const CELLS = ['duration', 'peakPressure', 'averageFlow'];

const listed = (item, index) => ({
    ...item,
    durationSeconds: 20 + index + 0.4,
    peakPressureBar: 8 + (index % 10) / 10,
    averageFlowMlPerSecond: 1 + (index % 10) / 10,
});

const expected = (index) => ({
    duration: `${20 + index} s`,
    peakPressure: `${(8 + (index % 10) / 10).toFixed(1)} bar`,
    averageFlow: `${(1 + (index % 10) / 10).toFixed(1)} mL/s`,
});

const cellTexts = (row) => Object.fromEntries(CELLS.map((key) => [key, row.cells[key].text]));

async function storeWith(items) {
    const page = { ...PAGE, items };
    const answers = {
        'GET /shots': { ok: true, status: 200, data: page, notModified: false, etag: '"t"' },
        [`GET /shots/${RECORD.id}`]: { ok: true, status: 200, data: RECORD, notModified: false },
    };
    const store = createShotsStore({
        transport: {
            request: async (reqPath, options = {}) => {
                const key = `${options.method ?? 'GET'} ${reqPath}`;
                if (!Object.hasOwn(answers, key)) throw new Error(`no answer for ${key}`);
                return answers[key];
            },
        },
    });
    await store.readPage();
    await store.loadShot(RECORD.id);
    return store;
}

describe('the shot list values fill the Data list rows', () => {
    test('every row shows the list values, and the selected row shows the same numbers', async () => {
        assert.ok(PAGE.items.some((item) => item.id === RECORD.id), 'the selected shot is on the page');
        for (const item of PAGE.items) {
            for (const key of LIST_KEYS) assert.ok(!Object.hasOwn(item, key), `the recorded page has no ${key}`);
        }
        const items = PAGE.items.map(listed);
        const store = await storeWith(items);
        const { rows } = store.get();
        assert.equal(rows.length, items.length);

        const walked = deriveFromRecord(RECORD).scalars;
        const selected = items.findIndex((item) => item.id === RECORD.id);
        assert.notEqual(Math.round(walked.durationSeconds), 20 + selected,
            'the walk of the selected shot differs from its list value');

        rows.forEach((row, index) => {
            assert.deepEqual(cellTexts(row), expected(index), `row ${index}`);
            for (const key of CELLS) assert.equal(row.cells[key].present, true, `row ${index} ${key}`);
        });
        const row = rows[selected];
        assert.equal(row.hasDerivation, true, 'the selected shot was walked');
        assert.equal(row.scalars.durationSeconds, 20 + selected + 0.4);
        assert.equal(row.scalars.peakPressure, items[selected].peakPressureBar);
        assert.equal(row.scalars.averageFlow, items[selected].averageFlowMlPerSecond);
    });

    test('without the list values, the rows keep the dashes and the selected row keeps the walk', async () => {
        const store = await storeWith(PAGE.items);
        const { rows } = store.get();
        const walked = deriveFromRecord(RECORD).scalars;
        for (const row of rows) {
            assert.equal(row.listValues, false, `row ${row.id} carries no list values`);
            if (row.id === RECORD.id) {
                assert.equal(row.scalars.durationSeconds, walked.durationSeconds);
                assert.equal(row.cells.duration.present, true);
                continue;
            }
            for (const key of CELLS) assert.equal(row.cells[key].text, DEFAULT_DASH, `${row.id} ${key}`);
        }
    });

    test('a null list value shows a dash in that cell only', async () => {
        const items = PAGE.items.map(listed);
        const selected = items.findIndex((item) => item.id === RECORD.id);
        const other = selected === 0 ? 1 : 0;
        items[other] = { ...items[other], peakPressureBar: null };
        items[selected] = { ...items[selected], durationSeconds: null };
        const store = await storeWith(items);
        const { rows } = store.get();

        assert.deepEqual(cellTexts(rows[other]), { ...expected(other), peakPressure: DEFAULT_DASH });
        assert.equal(rows[other].cells.peakPressure.present, false);
        assert.equal(rows[other].listValues, true);

        assert.deepEqual(cellTexts(rows[selected]), { ...expected(selected), duration: DEFAULT_DASH },
            'the walk does not fill a value that the list states as null');
        assert.equal(rows[selected].scalars.durationSeconds, null);

        rows.forEach((row, index) => {
            if (index === other || index === selected) return;
            assert.deepEqual(cellTexts(row), expected(index), `row ${index}`);
        });
    });

    test('a value that is not a finite number shows a dash', () => {
        const [row] = shotRows([{ ...listed(PAGE.items[0], 0), averageFlowMlPerSecond: 'fast' }]);
        assert.equal(row.cells.averageFlow.text, DEFAULT_DASH);
        assert.equal(row.cells.duration.text, '20 s');
    });
});
