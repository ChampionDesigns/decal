import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  LANGUAGES, LANGUAGE_CODES, HELD_BACK_LANGUAGES, pickLanguage, initI18n, Translations, followLanguageSetting,
} from '../src/lib/i18n.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test('every language in the list or held back has a generated file, and every generated file is in one of them', () => {
  const dir = fileURLToPath(new URL('../i18n/', import.meta.url));
  const files = readdirSync(dir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
  assert.deepEqual([...LANGUAGE_CODES, ...HELD_BACK_LANGUAGES.map((entry) => entry.code)].sort(), files);
});

test('the list carries English and the fourteen translated languages, each with its own name', () => {
  assert.equal(LANGUAGES.length, 15);
  assert.equal(LANGUAGES[0].code, 'en');
  for (const language of LANGUAGES) {
    assert.ok(language.endonym, language.code);
    assert.ok(language.english, language.code);
    assert.equal(language.partial, language.code !== 'en', language.code);
  }
});

test('a device tag finds the language it names', () => {
  const cases = {
    'fr-FR': 'fr', 'es-419': 'es', 'pt-BR': 'pt', 'it-IT': 'it', 'nl-BE': 'nl', 'da-DK': 'da', 'sv-SE': 'sv',
    'de-DE': 'de', 'de-AT': 'de', 'de-CH': 'de', 'he-IL': 'he', 'iw-IL': 'he', 'ko-KR': 'ko',
    'nb-NO': 'nb', 'nn-NO': 'nb', no: 'nb', 'zh-CN': 'zh-hans', 'zh-SG': 'zh-hans', zh: 'zh-hans',
    'zh-TW': 'zh-hant', 'zh-HK': 'zh-hant', 'zh-MO': 'zh-hant', 'zh-Hant-CN': 'zh-hant', 'zh-Hans-HK': 'zh-hans',
    'en-GB': 'en', 'EN_us': 'en', 'zh-hant': 'zh-hant',
  };
  for (const [tag, wanted] of Object.entries(cases)) assert.equal(pickLanguage(null, [tag], LANGUAGE_CODES), wanted, tag);
});

test('Arabic is held back: the picker does not offer it, and a saved or device Arabic starts in English', () => {
  assert.deepEqual(HELD_BACK_LANGUAGES.map((entry) => entry.code), ['ar']);
  assert.ok(!LANGUAGE_CODES.includes('ar'));
  assert.ok(!LANGUAGES.some((entry) => entry.code === 'ar'));
  assert.equal(pickLanguage('ar', [], LANGUAGE_CODES), 'en');
  assert.equal(pickLanguage('ar', ['ar-EG'], LANGUAGE_CODES), 'en');
  assert.equal(pickLanguage(null, ['ar-EG', 'ar'], LANGUAGE_CODES), 'en');
});

test('a device that saved Arabic opens in English, left to right, with no warning', async () => {
  const settings = fakeSettings('ar');
  const files = fakeFiles(Object.fromEntries([...LANGUAGE_CODES, 'ar'].map((code) => [code, { Steam: code }])));
  const target = new Translations();
  const root = { lang: '', dir: '' };
  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(' ')); };
  try {
    const stop = await followLanguageSetting({ settings, root, target, browserLanguages: ['ar-EG'], fetch: files.fetch });
    await settle();
    assert.equal(target.language, 'en');
    assert.deepEqual(root, { lang: 'en', dir: 'ltr' });
    assert.equal(target.t('Steam'), 'en');
    stop();
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(warnings, []);
});

test('the picker names Portuguese as Brazilian Portuguese and Swiss German as Standard German for Switzerland', () => {
  const byCode = Object.fromEntries(LANGUAGES.map((entry) => [entry.code, entry]));
  assert.equal(byCode.pt.endonym, 'Português (Brasil)');
  assert.equal(byCode.pt.english, 'Brazilian Portuguese');
  assert.equal(byCode['de-ch'].endonym, 'Deutsch (Schweiz)');
  assert.equal(byCode['de-ch'].english, 'Swiss Standard German');
});

test('a device tag for a language Decal does not carry starts in English', () => {
  for (const tag of ['ja-JP', 'ru', 'xx', '', null, undefined]) assert.equal(pickLanguage(null, [tag], LANGUAGE_CODES), 'en', String(tag));
});

test('the device languages are tried in their order of preference', () => {
  assert.equal(pickLanguage(null, ['ja-JP', 'ko-KR', 'fr'], LANGUAGE_CODES), 'ko');
  assert.equal(pickLanguage(null, ['ja-JP', 'ru-RU'], LANGUAGE_CODES), 'en');
});

test('Swiss German is shown only when the user picks it: a Swiss device starts in German', () => {
  assert.equal(pickLanguage(null, ['de-CH'], LANGUAGE_CODES), 'de');
  assert.equal(pickLanguage('de-ch', ['de-CH'], LANGUAGE_CODES), 'de-ch');
});

test('a language the user chose wins over the device language', () => {
  assert.equal(pickLanguage('en', ['fr-FR'], LANGUAGE_CODES), 'en');
  assert.equal(pickLanguage('he', ['fr-FR'], LANGUAGE_CODES), 'he');
});

test('with no saved choice the app starts in the device language', async () => {
  const store = new Translations();
  const asked = [];
  const language = await initI18n({
    saved: null,
    browserLanguages: ['zh-TW', 'en-US'],
    available: LANGUAGE_CODES,
    target: store,
    fetch: async (url) => { asked.push(url); return ok({ strings: { Steam: '蒸汽' } }); },
  });
  assert.equal(language, 'zh-hant');
  assert.deepEqual(asked, ['i18n/zh-hant.json']);
  assert.equal(store.t('Steam'), '蒸汽');
});

function fakeSettings(initial) {
  let value = initial;
  const listeners = new Set();
  return {
    loads: 0,
    async load() { this.loads += 1; },
    subscribe(key, listener) {
      listeners.add(listener);
      listener(value);
      return () => listeners.delete(listener);
    },
    put(next) { value = next; for (const listener of listeners) listener(next); },
  };
}

function fakeFiles(map) {
  const asked = [];
  return {
    asked,
    fetch: async (url) => {
      asked.push(url);
      const code = url.match(/([\w-]+)\.json$/)[1];
      return map[code] ? ok({ strings: map[code] }) : { ok: false, status: 404 };
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the language setting is read before the first language is shown, and a saved choice wins', async () => {
  const settings = fakeSettings('he');
  const files = fakeFiles({ he: { Steam: 'קיטור' }, fr: { Steam: 'Vapeur' } });
  const target = new Translations();
  const root = { lang: '', dir: '' };
  const stop = await followLanguageSetting({ settings, root, target, browserLanguages: ['fr-FR'], fetch: files.fetch });
  await settle();
  assert.equal(settings.loads, 1);
  assert.equal(files.asked.length, 1);
  assert.ok(files.asked[0].endsWith('/i18n/he.json'), files.asked[0]);
  assert.equal(new URL(files.asked[0]).pathname, new URL('../i18n/he.json', import.meta.url).pathname,
    'the file is found from the module, not from the page that loads it');
  assert.equal(target.t('Steam'), 'קיטור');
  assert.deepEqual(root, { lang: 'he', dir: 'rtl' });
  stop();
});

test('a change of the setting switches the language, and clearing it goes back to the device language', async () => {
  const settings = fakeSettings(undefined);
  const files = fakeFiles({ fr: { Steam: 'Vapeur' }, he: { Steam: 'קיטור' } });
  const target = new Translations();
  const root = { lang: '', dir: '' };
  const stop = await followLanguageSetting({ settings, root, target, browserLanguages: ['fr-CA'], fetch: files.fetch });
  await settle();
  assert.equal(target.language, 'fr');
  settings.put('he');
  await settle();
  assert.equal(target.t('Steam'), 'קיטור');
  assert.equal(root.dir, 'rtl');
  settings.put(undefined);
  await settle();
  assert.equal(target.language, 'fr');
  assert.deepEqual(root, { lang: 'fr', dir: 'ltr' });
  stop();
  settings.put('he');
  await settle();
  assert.equal(target.language, 'fr', 'a stopped follower changes nothing');
});

test('a slow language file that arrives after a newer choice is not shown', async () => {
  const settings = fakeSettings('fr');
  const target = new Translations();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const fetch = async (url) => {
    if (url.endsWith('fr.json')) await gate;
    return ok({ strings: { Steam: url.endsWith('fr.json') ? 'Vapeur' : 'Dampf' } });
  };
  const stop = await followLanguageSetting({ settings, target, browserLanguages: [], fetch });
  settings.put('de');
  await settle();
  release();
  await settle();
  assert.equal(target.language, 'de');
  assert.equal(target.t('Steam'), 'Dampf');
  stop();
});

test('a missing language file shows English, left to right', async () => {
  const settings = fakeSettings('he');
  const target = new Translations();
  const root = { lang: '', dir: '' };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const stop = await followLanguageSetting({ settings, root, target, browserLanguages: [], fetch: async () => ({ ok: false, status: 404 }) });
    await settle();
    assert.equal(target.t('Steam'), 'Steam');
    assert.equal(target.language, 'en');
    assert.deepEqual(root, { lang: 'en', dir: 'ltr' });
    stop();
  } finally {
    console.warn = warn;
  }
});

test('a right-to-left language isolates the English text that it has no translation for', () => {
  const target = new Translations();
  target.set('he', { Settings: 'הגדרות' });
  assert.equal(target.t('Settings'), 'הגדרות');
  assert.equal(target.t('Steam stops.'), '⁨Steam stops.⁩');
  assert.equal(target.t('{n} shots', { n: 3 }), '⁨3 shots⁩');
  assert.equal(target.t(''), '');
  target.set('fr', {});
  assert.equal(target.t('Steam stops.'), 'Steam stops.');
  target.set('ar', {});
  assert.equal(target.t('Steam stops.'), '⁨Steam stops.⁩');
  target.set('en', {});
  assert.equal(target.t('Steam stops.'), 'Steam stops.');
});

test('word units follow the language, and unit symbols do not', () => {
  const target = new Translations();
  const strings = { s: 'ث', min: 'د', hr: 'س', 'mL/s': 'مل/ث', bar: 'ضغط' };
  target.set('en', strings);
  assert.deepEqual(['s', 'sec', 'min', 'hr', 'bar'].map(target.unit), ['s', 'sec', 'min', 'hr', 'bar']);
  target.set('ar', strings);
  assert.deepEqual(['s', 'sec', 'min', 'hr'].map(target.unit), ['ث', 'ث', 'د', 'س']);
  assert.deepEqual(['g', 'mL', 'mL/s', 'bar', '°C', '°F', 'mm', '%', ''].map(target.unit),
    ['g', 'mL', 'mL/s', 'bar', '°C', '°F', 'mm', '%', '']);
  target.set('fr', {});
  assert.deepEqual(['s', 'sec', 'min', 'hr'].map(target.unit), ['s', 'sec', 'min', 'hr']);
});

test('a store that cannot be followed still shows the device language, and stop does not throw', async () => {
  const settings = { load: async () => {}, subscribe: () => { throw new Error('no listeners'); } };
  const files = fakeFiles({ de: { Steam: 'Dampf' } });
  const target = new Translations();
  const root = { lang: '', dir: '' };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const stop = await followLanguageSetting({
      settings, root, target, browserLanguages: ['de-DE'], fetch: files.fetch,
    });
    assert.equal(target.language, 'de');
    assert.equal(target.t('Steam'), 'Dampf');
    assert.equal(root.lang, 'de');
    assert.doesNotThrow(stop);
  } finally {
    console.warn = warn;
  }
});

test('a label that differs from a word unit only in case does not take the unit word', () => {
  const target = new Translations();
  target.set('ko', { min: '분', s: '초', hr: '시', Steam: '스팀' });
  assert.equal(target.t('Min'), 'Min');
  assert.equal(target.t('S'), 'S');
  assert.equal(target.t('Hr'), 'Hr');
  assert.equal(target.t('min'), '분');
  assert.equal(target.t('steam'), '스팀');
});

test('each language sets the document language and its direction: Arabic and Hebrew read right to left', async () => {
  const settings = fakeSettings(null);
  const files = fakeFiles(Object.fromEntries(LANGUAGE_CODES.map((code) => [code, { Steam: code }])));
  const target = new Translations();
  const root = { lang: '', dir: '' };
  const stop = await followLanguageSetting({ settings, root, target, browserLanguages: [], fetch: files.fetch });
  await settle();
  assert.deepEqual(root, { lang: 'en', dir: 'ltr' });
  const tags = { 'zh-hans': 'zh-Hans', 'zh-hant': 'zh-Hant', 'de-ch': 'de-CH' };
  for (const code of LANGUAGE_CODES) {
    settings.put(code);
    await settle();
    assert.deepEqual(root, { lang: tags[code] ?? code, dir: ['ar', 'he'].includes(code) ? 'rtl' : 'ltr' }, code);
  }
  stop();
});
