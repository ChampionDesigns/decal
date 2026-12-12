import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  parseCsv, mapSheet, writeOverlays, addsMark, SHEET_COLUMNS, KEPT_SYMBOLS, OTHER_MEANING, OTHER_MEANING_IN,
} from '../scripts/import-translations.js';
import { generate } from '../scripts/build-i18n.js';

const HEADER = 'en,fr,arb,he,heb,kr,no,jp-unfinished';

function sheet(...lines) {
  return parseCsv([HEADER, ...lines].join('\n') + '\n');
}

test('the CSV reader keeps quoted commas, quotes and line breaks inside one cell', () => {
  const rows = parseCsv('en,fr\n"Hello, world","Bonjour, le ""monde"""\n"two\nlines",deux\r\nlast,dernier');
  assert.deepEqual(rows, [
    ['en', 'fr'],
    ['Hello, world', 'Bonjour, le "monde"'],
    ['two\nlines', 'deux'],
    ['last', 'dernier'],
  ]);
});

test('each sheet column maps to one Decal language, and the visual-order and unfinished columns are not read', () => {
  assert.equal(SHEET_COLUMNS.kr, 'ko');
  assert.equal(SHEET_COLUMNS.no, 'nb');
  assert.equal(SHEET_COLUMNS.he, 'he');
  assert.equal(SHEET_COLUMNS.ar, 'ar');
  assert.equal(Object.keys(SHEET_COLUMNS).length, 15);
  for (const column of ['arb', 'heb', 'jp-unfinished', 'de-oe unfinished']) {
    assert.equal(SHEET_COLUMNS[column], undefined, column);
  }
  const { overlays } = mapSheet(sheet('Save,Enregistrer,x,שמור,x,저장,Lagre,保存'), ['Save']);
  assert.deepEqual(Object.keys(overlays).sort(), ['fr', 'he', 'ko', 'nb']);
});

test('a Decal key takes the sheet row with the same English text', () => {
  const { overlays } = mapSheet(sheet('Steam,Vapeur,,,,,,'), ['Steam', 'Water']);
  assert.deepEqual(overlays.fr, { Steam: 'Vapeur' });
});

test('a key the sheet does not have stays English: it is absent from every overlay', () => {
  const { overlays, report } = mapSheet(sheet('Steam,Vapeur,,,,,,'), ['Water']);
  assert.deepEqual(overlays.fr, {});
  assert.deepEqual(report.unmatched, ['Water']);
});

test('a row with the exact casing wins over a row that differs only in case', () => {
  const rows = sheet('Min,Minimum,,,,,,', 'min,min,,,,분,,');
  assert.deepEqual(mapSheet(rows, ['min']).overlays.fr, { min: 'min' });
  assert.deepEqual(mapSheet(rows, ['Min']).overlays.fr, { Min: 'Minimum' });
});

test('rows that differ only in case and disagree give no translation for a third casing', () => {
  const rows = sheet('Min,Minimum,,,,,,', 'min,min,,,,,,');
  const { overlays, report } = mapSheet(rows, ['MIN']);
  assert.deepEqual(overlays.fr, {});
  assert.deepEqual(report.conflicts, [{ key: 'MIN', language: 'fr', values: ['Minimum', 'min'] }]);
});

test('duplicate rows that disagree give no translation, and the report names them', () => {
  const rows = sheet('Rinse,Rinçage,,,,,,', 'Rinse,Rincer,,,,,,');
  const { overlays, report } = mapSheet(rows, ['Rinse']);
  assert.deepEqual(overlays.fr, {});
  assert.equal(report.conflicts.length, 1);
});

test('duplicate rows give the translation that most of them agree on, ignoring case', () => {
  const rows = sheet('Start,démarrer,,,,,,', 'Start,Lancer,,,,,,', 'Start,Démarrer,,,,,,');
  assert.deepEqual(mapSheet(rows, ['Start']).overlays.fr, { Start: 'Démarrer' });
});

test('with no exact row, a row in capitals serves a key in capitals and a plain row serves a plain key', () => {
  const rows = sheet('on,en marche,,,,,,', 'ON,ACTIVÉ,,,,,,');
  assert.deepEqual(mapSheet(rows, ['ON']).overlays.fr, { ON: 'ACTIVÉ' });
  assert.deepEqual(mapSheet(rows, ['On']).overlays.fr, { On: 'En marche' });
});

test('a capitalised key gets a capitalised translation', () => {
  const rows = sheet('water,eau,,,,,,', 'Settings,paramètres,,,,,,', 'remaining,restant,,,,,,');
  assert.deepEqual(mapSheet(rows, ['Water', 'Settings', 'remaining']).overlays.fr,
    { Water: 'Eau', Settings: 'Paramètres', remaining: 'restant' });
});

test('a translation in capitals is put in sentence case when the key is not in capitals', () => {
  const rows = sheet('Presets,PRÉRÉGLAGES,,,,,,', 'finer,PLUS FIN,,,,,,');
  assert.deepEqual(mapSheet(rows, ['Presets', 'finer']).overlays.fr, { Presets: 'Préréglages', finer: 'plus fin' });
});

test('a key whose sheet row means something else on its Decal screen is not taken', () => {
  const rows = sheet('Date,Datte,,,,,,', 'Done,Terminé depuis,,,,,,', 'No,Non,,,,숨김,,', 'Out,À l\'extérieur,,,,,,');
  const { overlays, report } = mapSheet(rows, ['Date', 'Done', 'No', 'Out']);
  assert.deepEqual(overlays.fr, {});
  assert.deepEqual(overlays.ko, {});
  assert.deepEqual(report.otherMeaning, ['Date', 'Done', 'No', 'Out']);
  for (const key of ['Active', 'Exit', 'Rise', 'Source', 'Updated', 'Yes']) assert.ok(OTHER_MEANING.has(key), key);
});

test('duplicate rows that agree after trimming give the one translation', () => {
  const rows = sheet('Rinse, Rinçage ,,,,,,', 'Rinse,Rinçage,,,,,,');
  assert.deepEqual(mapSheet(rows, ['Rinse']).overlays.fr, { Rinse: 'Rinçage' });
});

test('a translation whose placeholders differ from the key is refused', () => {
  const rows = sheet('Step {n},Étape {n},,,,,,', 'Shot {n},Café,,,,,,');
  const { overlays, report } = mapSheet(rows, ['Step {n}', 'Shot {n}']);
  assert.deepEqual(overlays.fr, { 'Step {n}': 'Étape {n}' });
  assert.deepEqual(report.placeholderMismatch, [{ key: 'Shot {n}', language: 'fr' }]);
});

test('unit symbols stay as they are in every language', () => {
  const rows = sheet('mL,ml,,מ"ל,,,,', 'g,g,,ג\',,,,', 'mm,mm,,מ"מ,,,,', 's,s,,ש\',,초,,');
  const { overlays } = mapSheet(rows, ['mL', 'g', 'mm', 's']);
  assert.deepEqual(overlays.he, { s: 'ש\'' });
  assert.deepEqual(overlays.ko, { s: '초' });
  for (const symbol of ['mL', 'g', 'mm', 'bar', 'mL/s', 'g/s', '°C', '°F']) {
    assert.ok(KEPT_SYMBOLS.has(symbol), symbol);
  }
});

test('a key in capitals gets its translation in capitals when the sheet row is not', () => {
  const rows = sheet('Off,Arrêt,,,,,,', 'Live,En direct,,,,,,', 'OK,OK,,,,,,');
  const { overlays } = mapSheet(rows, ['OFF', 'LIVE', 'OK']);
  assert.deepEqual(overlays.fr, { OFF: 'ARRÊT', LIVE: 'EN DIRECT', OK: 'OK' });
});

test('the report counts translated keys per language', () => {
  const rows = sheet('Steam,Vapeur,,קיטור,,스팀,,', 'Water,Eau,,,,,,');
  const { report } = mapSheet(rows, ['Steam', 'Water', 'Milk']);
  assert.equal(report.keys, 3);
  assert.deepEqual(report.coverage.fr, 2);
  assert.deepEqual(report.coverage.he, 1);
  assert.deepEqual(report.coverage.ko, 1);
  assert.deepEqual(report.coverage.nb, 0);
});

test('a written overlay keeps an entry the sheet does not cover, drops refused keys, and the build accepts it', () => {
  const root = mkdtempSync(join(tmpdir(), 'decal-import-'));
  test.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceDir = join(root, 'source');
  mkdirSync(sourceDir);
  writeFileSync(join(sourceDir, 'strings.json'), JSON.stringify({
    sourceLanguage: 'en',
    strings: [{ key: 'Steam' }, { key: 'Milk' }, { key: 'Gone' }],
  }));
  writeFileSync(join(sourceDir, 'fr.json'), JSON.stringify({ Milk: 'Lait', Steam: 'Old', Gone: 'Parti', Date: 'Datte', mL: 'ml' }));
  const keys = ['Steam', 'Milk', 'Date', 'mL'];
  const { overlays } = mapSheet(sheet('Steam,Vapeur,,,,,,'), keys);
  writeOverlays(overlays, { sourceDir, keys });
  const fr = JSON.parse(readFileSync(join(sourceDir, 'fr.json'), 'utf8'));
  assert.deepEqual(fr, { Steam: 'Vapeur', Milk: 'Lait' });
  assert.deepEqual(Object.keys(fr), ['Steam', 'Milk']);
  writeFileSync(join(sourceDir, 'strings.json'), JSON.stringify({
    sourceLanguage: 'en', strings: [{ key: 'Steam' }, { key: 'Milk' }],
  }));
  const { report } = generate({ sourceDir });
  assert.deepEqual(report.coverage.find((c) => c.language === 'fr'), { language: 'fr', translated: 2, missing: 0 });
});

test('a translation that adds a digit or a unit mark its key does not have is refused', () => {
  const rows = sheet('Temp,TempºC,,,,,,', 'Two Tap Stop,Arrêt en 2 appuis,,,,,,', 'Dose,Dose (g),,,,,,', 'Flow,Débit %,,,,,,');
  const { overlays, report } = mapSheet(rows, ['Temp', 'Two Tap Stop', 'Dose', 'Flow']);
  assert.deepEqual(overlays.fr, {});
  assert.deepEqual(report.addedMark.map(({ key }) => key), ['Temp', 'Two Tap Stop', 'Dose', 'Flow']);
});

test('a digit or a unit the key already has is not refused, and a unit inside a word is not a unit', () => {
  assert.equal(addsMark('Target Weight (g)', 'Peso Alvo (g)'), false);
  assert.equal(addsMark('Tank Temperature (°C)', 'Température (ºc)'), false);
  assert.equal(addsMark('Tank Temperature (°c)', '水箱温度（℃）'), false);
  assert.equal(addsMark('Step 1', 'الخطوة ١'), false);
  assert.equal(addsMark('Grind', 'Mahlgrad'), false);
  assert.equal(addsMark('Pressure', 'Pression bar'), true);
  assert.equal(addsMark('Preinfusion', 'قبل السكب ثم إضافة ٤٥ مل من الماء'), true);
});

test('when the row with the exact casing adds a mark, a row that differs only in case can serve the key', () => {
  const rows = sheet('Preinfusion,Préinfusion puis 45 mL,,,,,,', 'preinfusion,préinfusion,,,,,,');
  const { overlays } = mapSheet(rows, ['Preinfusion']);
  assert.deepEqual(overlays.fr, { Preinfusion: 'Préinfusion' });
});

test('a key whose sheet row means something else in one language stays English in that language only', () => {
  const rows = sheet('Remove,Supprimer,,הסר,,연결 종료,,', 'Disabled,Désactivé,,,,현 상태 유지,,', 'Available,Disponible,,,,새로운 펌웨어,,');
  const { overlays, report } = mapSheet(rows, ['Remove', 'Disabled', 'Available']);
  assert.deepEqual(overlays.ko, {});
  assert.deepEqual(overlays.fr, { Remove: 'Supprimer', Disabled: 'Désactivé', Available: 'Disponible' });
  assert.deepEqual(overlays.he, { Remove: 'הסר' });
  assert.deepEqual(report.otherMeaningIn.map(({ key, language }) => `${language} ${key}`).sort(),
    ['ko Available', 'ko Disabled', 'ko Remove']);
  for (const key of ['Available', 'Disabled', 'Remove']) assert.ok(OTHER_MEANING_IN.ko.has(key), key);
});

test('a written overlay drops an earlier value that a refusal now covers', () => {
  const root = mkdtempSync(join(tmpdir(), 'decal-import-'));
  test.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceDir = join(root, 'source');
  mkdirSync(sourceDir);
  writeFileSync(join(sourceDir, 'ko.json'), JSON.stringify({ Remove: '연결 종료', Steam: '스팀' }));
  writeFileSync(join(sourceDir, 'fr.json'), JSON.stringify({ Temp: 'TempºC', Remove: 'Supprimer' }));
  const keys = ['Remove', 'Steam', 'Temp'];
  writeOverlays({ ko: {}, fr: {} }, { sourceDir, keys });
  assert.deepEqual(JSON.parse(readFileSync(join(sourceDir, 'ko.json'), 'utf8')), { Steam: '스팀' });
  assert.deepEqual(JSON.parse(readFileSync(join(sourceDir, 'fr.json'), 'utf8')), { Remove: 'Supprimer' });
});

test('an empty cell in the row with the exact casing gives no translation, even when a row in another case has one', () => {
  const rows = sheet('Preinfusion,,,,,,,', 'preinfusion,préinfusion,,,,,,');
  assert.deepEqual(mapSheet(rows, ['Preinfusion']).overlays.fr, {});
});

test('after a refused exact row, a row in capitals does not serve a key that is not in capitals', () => {
  const rows = sheet('Disabled,Désactivé 5,,,,,,', 'DISABLED,ARRÊT,,,,,,');
  assert.deepEqual(mapSheet(rows, ['Disabled']).overlays.fr, {});
});

test('a degree sign, a percent sign or a unit written as one character counts as an added unit', () => {
  for (const value of ['Temp ℃', 'Temp ℉', 'Débit ٪', 'Eau ㎖', 'Niveau ㎜']) assert.equal(addsMark('Level', value), true, value);
});
