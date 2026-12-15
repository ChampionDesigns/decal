#!/usr/bin/env node
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { readTable, DEFAULT_SOURCE_DIR } from './build-i18n.js';

export const SHEET_COLUMNS = Object.freeze({
  fr: 'fr',
  es: 'es',
  de: 'de',
  'de-ch': 'de-ch',
  'zh-hans': 'zh-hans',
  'zh-hant': 'zh-hant',
  kr: 'ko',
  pt: 'pt',
  ar: 'ar',
  he: 'he',
  da: 'da',
  sv: 'sv',
  no: 'nb',
  it: 'it',
  nl: 'nl',
});

export const KEPT_SYMBOLS = new Set(['g', 'mL', 'mm', 'bar', 'mL/s', 'g/s', '°C', '°F', 'W', 'V', 'Hz', 'kPa']);

export const OTHER_MEANING = new Set(['Active', 'Date', 'Done', 'Exit', 'No', 'Out', 'Rise', 'Source', 'Updated', 'Yes']);

export const OTHER_MEANING_IN = Object.freeze({
  ko: new Set(['Available', 'Disabled', 'Remove']),
});

const MARK = /\p{Nd}|[º°%٪℃℉㎖㎜]|(?<!\p{L})(?:ml|mm|g|bar)(?!\p{L})/giu;
const marks = (text) => new Set([...String(text).matchAll(MARK)]
  .map(([mark]) => (/\p{Nd}/u.test(mark) ? '0' : mark.toLowerCase().replace(/[º℃℉]/, '°').replace('٪', '%'))));

export function addsMark(key, value) {
  const own = marks(key);
  return [...marks(value)].some((mark) => !own.has(mark));
}

const refusedIn = (language, key) => OTHER_MEANING_IN[language]?.has(key) ?? false;

const PLACEHOLDER = /\{(\w+)\}/g;
const placeholders = (text) => [...new Set([...String(text).matchAll(PLACEHOLDER)].map((m) => m[1]))].sort().join(',');
const hasLetters = (text) => /\p{L}/u.test(text);
const isCapitals = (text) => hasLetters(text) && text === text.toUpperCase() && text !== text.toLowerCase();

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  let fresh = true;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (c === '"') quoted = false;
      else cell += c;
      continue;
    }
    if (c === '"' && fresh) { quoted = true; fresh = false; continue; }
    if (c === ',') { row.push(cell); cell = ''; fresh = true; continue; }
    if (c === '\r' && text[i + 1] === '\n') continue;
    if (c === '\n' || c === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      fresh = true;
      continue;
    }
    cell += c;
    fresh = false;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function indexRows(rows) {
  const [header, ...body] = rows;
  const exact = new Map();
  const folded = new Map();
  for (const row of body) {
    const english = String(row[0] ?? '').trim();
    if (!english) continue;
    if (!exact.has(english)) exact.set(english, []);
    exact.get(english).push(row);
    const lower = english.toLowerCase();
    if (!folded.has(lower)) folded.set(lower, []);
    folded.get(lower).push(row);
  }
  return { header, exact, folded };
}

export function mapSheet(rows, keys) {
  const { header, exact, folded } = indexRows(rows);
  const columns = Object.entries(SHEET_COLUMNS)
    .map(([column, language]) => ({ language, at: header.indexOf(column) }))
    .filter(({ at }) => at >= 0);
  const overlays = Object.fromEntries(columns.map(({ language }) => [language, {}]));
  const report = {
    keys: keys.length,
    coverage: Object.fromEntries(columns.map(({ language }) => [language, 0])),
    unmatched: [],
    kept: [],
    otherMeaning: [],
    otherMeaningIn: [],
    addedMark: [],
    conflicts: [],
    placeholderMismatch: [],
  };

  for (const key of keys) {
    if (KEPT_SYMBOLS.has(key)) { report.kept.push(key); continue; }
    if (OTHER_MEANING.has(key)) { report.otherMeaning.push(key); continue; }
    const sameText = exact.get(key);
    const others = (folded.get(key.toLowerCase()) ?? []).filter((row) => !sameText?.includes(row));
    const candidates = sameText ?? sameCasing(key, others);
    const caseFree = others.filter((row) => isCapitals(String(row[0]).trim()) === isCapitals(key));
    if (!candidates.length) { report.unmatched.push(key); continue; }
    for (const { language, at } of columns) {
      if (refusedIn(language, key)) { report.otherMeaningIn.push({ key, language }); continue; }
      const read = (rows) => rows
        .map((row) => ({ value: String(row[at] ?? '').trim(), english: String(row[0]).trim() }))
        .filter(({ value }) => value !== '');
      const keep = (entries) => entries.filter(({ value }) => {
        if (!addsMark(key, value)) return true;
        report.addedMark.push({ key, language, value });
        return false;
      });
      const firstOffered = read(candidates);
      let offered = keep(firstOffered);
      if (!offered.length && firstOffered.length && sameText) offered = keep(read(caseFree));
      if (!offered.length) continue;
      const chosen = mostOffered(offered, key);
      if (!chosen) {
        report.conflicts.push({ key, language, values: [...new Set(offered.map(({ value }) => value))] });
        continue;
      }
      if (placeholders(chosen.value) !== placeholders(key)) {
        report.placeholderMismatch.push({ key, language });
        continue;
      }
      overlays[language][key] = inKeyCasing(key, chosen, language);
      report.coverage[language] += 1;
    }
  }
  return { overlays, report };
}

function sameCasing(key, rows) {
  const wanted = isCapitals(key);
  const matching = rows.filter((row) => isCapitals(String(row[0]).trim()) === wanted);
  return matching.length ? matching : rows;
}

function mostOffered(offered, key) {
  const groups = new Map();
  for (const entry of offered) {
    const fold = entry.value.toLowerCase();
    if (!groups.has(fold)) groups.set(fold, []);
    groups.get(fold).push(entry);
  }
  const ranked = [...groups.values()].sort((a, b) => b.length - a.length);
  if (ranked.length > 1 && ranked[0].length === ranked[1].length) return null;
  const upper = /^\p{Lu}/u.test(key);
  return ranked[0].find(({ value }) => /^\p{Lu}/u.test(value) === upper) ?? ranked[0][0];
}

function inKeyCasing(key, { value }, language) {
  if (isCapitals(key)) return value.toLocaleUpperCase(language);
  const text = isCapitals(value) ? value.toLocaleLowerCase(language) : value;
  const [first, ...rest] = text;
  const upper = /^\p{Lu}/u.test(key) ? first.toLocaleUpperCase(language) : first;
  return upper + rest.join('');
}

export const DERIVED = Object.freeze({
  'de-ch': Object.freeze({ from: 'de', convert: (text) => text.replaceAll('ß', 'ss').replaceAll('ẞ', 'SS') }),
});

export const correctionsDir = (sourceDir = DEFAULT_SOURCE_DIR) => join(sourceDir, 'corrections');

const readJson = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {});

export function readCorrections({ sourceDir = DEFAULT_SOURCE_DIR, keys }) {
  const dir = correctionsDir(sourceDir);
  if (!existsSync(dir)) return {};
  const known = new Set(keys);
  const problems = [];
  const corrections = {};
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
    const language = name.slice(0, -'.json'.length);
    const raw = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    corrections[language] = {};
    for (const [key, entry] of Object.entries(raw)) {
      const where = `corrections/${name} "${key}"`;
      if (!known.has(key)) { problems.push(`${where}: not in strings.json`); continue; }
      if (typeof entry?.text !== 'string' || entry.text.trim() === '') { problems.push(`${where}: no text`); continue; }
      if (typeof entry.reason !== 'string' || entry.reason.trim() === '' || /\n/.test(entry.reason)) {
        problems.push(`${where}: the reason must be one line`);
        continue;
      }
      if (placeholders(entry.text) !== placeholders(key)) { problems.push(`${where}: placeholders differ`); continue; }
      if (addsMark(key, entry.text)) { problems.push(`${where}: adds a digit or unit`); continue; }
      corrections[language][key] = entry.text;
    }
  }
  if (problems.length) throw new Error(`corrections refused:\n  - ${problems.join('\n  - ')}`);
  return corrections;
}

function mergeLanguage(language, fromSheet, current, corrected, keys) {
  const merged = {};
  for (const key of keys) {
    if (Object.hasOwn(corrected, key)) { merged[key] = corrected[key]; continue; }
    if (OTHER_MEANING.has(key) || KEPT_SYMBOLS.has(key) || refusedIn(language, key)) continue;
    const value = fromSheet[key] ?? current[key];
    if (typeof value === 'string' && value.trim() !== '' && !addsMark(key, value)) merged[key] = value;
  }
  return merged;
}

export function writeOverlays(overlays, { sourceDir = DEFAULT_SOURCE_DIR, keys }) {
  const corrections = readCorrections({ sourceDir, keys });
  const pathOf = (language) => join(sourceDir, `${language}.json`);
  const results = {};
  for (const [language, fromSheet] of Object.entries(overlays)) {
    if (DERIVED[language]) continue;
    results[language] = mergeLanguage(language, fromSheet, readJson(pathOf(language)), corrections[language] ?? {}, keys);
  }
  for (const [language, { from, convert }] of Object.entries(DERIVED)) {
    if (!Object.hasOwn(overlays, language) && !Object.hasOwn(results, from)) continue;
    const base = results[from] ?? readJson(pathOf(from));
    const converted = Object.fromEntries(Object.entries(base).map(([key, value]) => [key, convert(value)]));
    results[language] = mergeLanguage(language, {}, {}, { ...converted, ...corrections[language] }, keys);
  }
  const written = [];
  for (const [language, merged] of Object.entries(results)) {
    writeFileSync(pathOf(language), JSON.stringify(merged, null, 2) + '\n');
    written.push(`${language}.json`);
  }
  return written;
}

export function applyCorrections({ sourceDir = DEFAULT_SOURCE_DIR, keys }) {
  const languages = Object.keys(readCorrections({ sourceDir, keys }));
  return writeOverlays(Object.fromEntries(languages.map((language) => [language, {}])), { sourceDir, keys });
}

function main(argv) {
  const keys = readTable().entries.map((entry) => entry.key);
  if (argv.includes('--corrections')) {
    const written = applyCorrections({ keys });
    console.log(`wrote ${written.map((name) => `i18n/source/${name}`).join(', ')}; now run: npm run i18n`);
    return 0;
  }
  const sheetPath = argv.find((arg) => !arg.startsWith('--'));
  if (!sheetPath) {
    console.error('usage: node scripts/import-translations.js <sheet.csv> [--dry-run] | --corrections');
    return 2;
  }
  const { overlays, report } = mapSheet(parseCsv(readFileSync(sheetPath, 'utf8')), keys);
  for (const [language, count] of Object.entries(report.coverage)) {
    console.log(DERIVED[language]
      ? `  ${language}: made from ${DERIVED[language].from}; its sheet column is not read`
      : `  ${language}: ${count}/${report.keys} from the sheet`);
  }
  console.log(`no sheet row: ${report.unmatched.length}; kept symbols: ${report.kept.length}; ` +
    `other meaning: ${report.otherMeaning.length + report.otherMeaningIn.length}; ` +
    `added digit or unit: ${report.addedMark.length}; conflicting rows: ${report.conflicts.length}; placeholder mismatches: ${report.placeholderMismatch.length}`);
  for (const { key, language, values } of report.conflicts) {
    console.log(`  conflict ${language} "${key}": ${values.map((v) => JSON.stringify(v)).join(' | ')}`);
  }
  for (const { key, language, value } of report.addedMark) {
    console.log(`  adds a digit or unit ${language} "${key}": ${JSON.stringify(value)}`);
  }
  for (const { key, language } of report.placeholderMismatch) {
    console.log(`  placeholders differ ${language} "${key}"`);
  }
  if (argv.includes('--dry-run')) return 0;
  const written = writeOverlays(overlays, { keys });
  console.log(`wrote ${written.map((name) => `i18n/source/${name}`).join(', ')}; now run: npm run i18n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
