import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { REPO_ROOT, readTable } from '../scripts/build-i18n.js';
import {
  DERIVED, KEPT_SYMBOLS, readCorrections, writeOverlays, applyCorrections, correctionsDir,
} from '../scripts/import-translations.js';
import { LANGUAGE_CODES, HELD_BACK_LANGUAGES } from '../src/lib/i18n.js';

const SOURCE = join(REPO_ROOT, 'i18n', 'source');
const CORRECTIONS = correctionsDir(SOURCE);
const KEYS = readTable().entries.map((entry) => entry.key);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const corrected = readdirSync(CORRECTIONS).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
const correctionsOf = (language) => readJson(join(CORRECTIONS, `${language}.json`));
const built = (language) => readJson(join(REPO_ROOT, 'i18n', `${language}.json`)).strings;
const source = (language) => readJson(join(SOURCE, `${language}.json`));

const SAFETY = [
  'Steam is still on',
  'Press stop to purge and clean it.',
  'Fill the tank with descaling solution.',
  'This cannot be stopped once it has started.',
  'Normal purges the wand as soon as steam stops. Two Tap Stop waits for a second tap, so the wand can stay in the jug.',
  'Hot water stop',
  'Out',
];

const PLACEHOLDER = /\{(\w+)\}/g;
const placeholders = (text) => [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))].sort();
const SYMBOLS = [...KEPT_SYMBOLS, '%'].sort((a, b) => b.length - a.length);
const symbolsIn = (text) => {
  const found = [];
  let rest = text;
  for (const symbol of SYMBOLS) {
    const escaped = symbol.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'gu');
    if (pattern.test(rest)) found.push(symbol);
    rest = rest.replace(pattern, ' ');
  }
  return found.sort();
};

test('every shipped translated language has a corrections file, and Arabic has none', () => {
  const shipped = LANGUAGE_CODES.filter((code) => code !== 'en').sort();
  assert.deepEqual(corrected, shipped);
  for (const { code } of HELD_BACK_LANGUAGES) assert.ok(!corrected.includes(code), code);
});

for (const language of corrected) {
  test(`each ${language} correction is in the source and in the built i18n/${language}.json`, () => {
    const corrections = correctionsOf(language);
    const inSource = source(language);
    const inBuilt = built(language);
    assert.ok(Object.keys(corrections).length > 0);
    for (const [key, { text, reason }] of Object.entries(corrections)) {
      assert.ok(KEYS.includes(key), `${key} is not a key`);
      assert.equal(inSource[key], text, key);
      assert.equal(inBuilt[key], text, key);
      assert.ok(reason.trim() && !reason.includes('\n'), `${key}: the reason is one line`);
    }
  });
}

const numbersIn = (text) => (text.replace(/\{[^}]*\}/g, ' ').match(/\d+(?:[.,]\d+)?/g) ?? []).sort().join(' ');

test('numbersIn ignores placeholders and keeps decimals', () => {
  assert.equal(numbersIn('{count} shots at 9 bar, 2.5 ml'), '2.5 9');
});

test('every correction keeps the placeholders, the unit symbols and the numbers of its English key', () => {
  const problems = [];
  for (const language of corrected) {
    for (const [key, { text }] of Object.entries(correctionsOf(language))) {
      if (placeholders(text).join() !== placeholders(key).join()) problems.push(`${language} "${key}": placeholders`);
      const missing = symbolsIn(key).filter((symbol) => !symbolsIn(text).includes(symbol));
      if (numbersIn(text) !== numbersIn(key)) problems.push(`${language} "${key}": numbers ${numbersIn(text)}`);
      if (missing.length) problems.push(`${language} "${key}": drops ${missing.join(' ')}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('the symbol check finds a unit symbol only as a whole symbol', () => {
  assert.deepEqual(symbolsIn('Flow (mL/s)'), ['mL/s']);
  assert.deepEqual(symbolsIn('Weight (g)'), ['g']);
  assert.deepEqual(symbolsIn('Gewicht'), []);
  assert.deepEqual(symbolsIn('Temp °C, 9 bar'), ['bar', '°C']);
});

test('the steam, descale and hot-water texts are translated in every shipped language', () => {
  const missing = [];
  for (const language of LANGUAGE_CODES.filter((code) => code !== 'en')) {
    const strings = built(language);
    for (const key of SAFETY) if (!strings[key]) missing.push(`${language}: ${key}`);
  }
  assert.deepEqual(missing, []);
});

test('Swiss German is the German text with ss for ß, apart from its own corrections', () => {
  const { from, convert } = DERIVED['de-ch'];
  assert.equal(from, 'de');
  const swiss = built('de-ch');
  const german = built(from);
  const own = correctionsOf('de-ch');
  for (const text of Object.values(swiss)) assert.ok(!/[ßẞ]/.test(text), text);
  const differs = Object.keys({ ...swiss, ...german })
    .filter((key) => !Object.hasOwn(own, key))
    .filter((key) => swiss[key] !== (german[key] === undefined ? undefined : convert(german[key])));
  assert.deepEqual(differs, []);
  assert.ok(Object.values(german).some((text) => text.includes('ß')), 'the German text has an ß to replace');
});

function scratch(files) {
  const dir = mkdtempSync(join(tmpdir(), 'decal-corrections-'));
  mkdirSync(join(dir, 'corrections'));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(body));
  return dir;
}

test('an import keeps a correction over the sheet, also for a word the sheet translates in another sense', () => {
  const dir = scratch({
    'fr.json': { Steam: 'Vapeur' },
    'corrections/fr.json': { Steam: { text: 'Vapeur !', reason: 'stronger' }, Out: { text: 'Sortie', reason: 'missing translation' } },
  });
  try {
    writeOverlays({ fr: { Steam: 'Vapeur du tableur', Water: 'Eau' } }, { sourceDir: dir, keys: ['Steam', 'Water', 'Out'] });
    assert.deepEqual(readJson(join(dir, 'fr.json')), { Steam: 'Vapeur !', Water: 'Eau', Out: 'Sortie' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an import makes Swiss German from German and ignores the Swiss column of the sheet', () => {
  const dir = scratch({
    'de.json': { Steam: 'Dampf' },
    'corrections/de.json': { Size: { text: 'Größe', reason: 'missing translation' } },
    'corrections/de-ch.json': { Steam: { text: 'Dampf (CH)', reason: 'regional term' } },
  });
  try {
    const written = writeOverlays({ de: { Water: 'Wasser, groß' }, 'de-ch': { Water: 'Wasser, gross, im Dialekt' } },
      { sourceDir: dir, keys: ['Steam', 'Water', 'Size'] });
    assert.deepEqual(written.sort(), ['de-ch.json', 'de.json']);
    assert.deepEqual(readJson(join(dir, 'de.json')), { Steam: 'Dampf', Water: 'Wasser, groß', Size: 'Größe' });
    assert.deepEqual(readJson(join(dir, 'de-ch.json')), { Steam: 'Dampf (CH)', Water: 'Wasser, gross', Size: 'Grösse' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('applying the corrections alone writes only the corrected languages and Swiss German', () => {
  const dir = scratch({
    'de.json': { Steam: 'Dampf' },
    'ar.json': { Steam: 'بخار ١' },
    'corrections/de.json': { Water: { text: 'Wasser', reason: 'missing translation' } },
  });
  try {
    const written = applyCorrections({ sourceDir: dir, keys: ['Steam', 'Water'] });
    assert.deepEqual(written.sort(), ['de-ch.json', 'de.json']);
    assert.deepEqual(readJson(join(dir, 'ar.json')), { Steam: 'بخار ١' });
    assert.deepEqual(readJson(join(dir, 'de-ch.json')), { Steam: 'Dampf', Water: 'Wasser' });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a correction is refused when its key is unknown, its placeholders differ, it adds a unit or its reason is not one line', () => {
  const cases = [
    [{ Nope: { text: 'Non', reason: 'x' } }, /not in strings\.json/],
    [{ '{n} shots': { text: 'extractions', reason: 'x' } }, /placeholders differ/],
    [{ Steam: { text: 'Vapeur 5 bar', reason: 'x' } }, /adds a digit or unit/],
    [{ Steam: { text: 'Vapeur', reason: 'one\ntwo' } }, /one line/],
    [{ Steam: { text: ' ', reason: 'x' } }, /no text/],
  ];
  for (const [body, pattern] of cases) {
    const dir = scratch({ 'corrections/fr.json': body });
    try {
      assert.throws(() => readCorrections({ sourceDir: dir, keys: ['Steam', '{n} shots'] }), pattern);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test('with no corrections folder an import reads no corrections', () => {
  const dir = mkdtempSync(join(tmpdir(), 'decal-corrections-'));
  try {
    assert.ok(!existsSync(correctionsDir(dir)));
    assert.deepEqual(readCorrections({ sourceDir: dir, keys: ['Steam'] }), {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
