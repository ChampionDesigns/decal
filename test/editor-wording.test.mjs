import { test } from 'node:test';
import assert from 'node:assert/strict';

import { discardLine } from '../src/lib/editor-wording.js';
import { Translations } from '../src/lib/i18n.js';
import { readTable } from '../scripts/build-i18n.js';

const english = new Translations();
const say = (line) => english.t(line.text, line.params);
const keys = new Set(readTable().entries.map((entry) => entry.key));

test('the Discard dialog says 1 change for one', () => {
    assert.equal(say(discardLine(1)), '1 change will be lost.');
});

test('the Discard dialog says N changes for two and for more', () => {
    assert.equal(say(discardLine(2)), '2 changes will be lost.');
    assert.equal(say(discardLine(11)), '11 changes will be lost.');
});

test('both discard sentences are catalog strings', () => {
    assert.ok(keys.has(discardLine(1).text));
    assert.ok(keys.has(discardLine(2).text));
});
