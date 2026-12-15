/**
 * Translation as a reactive value each component reads.
 */

export const DEFAULT_LANGUAGE = 'en';

const PLACEHOLDER = /\{(\w+)\}/g;

/** Fill {name} placeholders. Unknown names are left visible rather than blanked. */
export function interpolate(text, params) {
  if (!params) return text;
  return text.replace(PLACEHOLDER, (whole, name) =>
    Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : whole);
}

const language = (code, endonym, english, extra = {}) =>
  Object.freeze({ code, endonym, english, partial: code !== DEFAULT_LANGUAGE, ...extra });

export const LANGUAGES = Object.freeze([
  language('en', 'English', 'English'),
  language('fr', 'Français', 'French'),
  language('es', 'Español', 'Spanish'),
  language('de', 'Deutsch', 'German'),
  language('de-ch', 'Deutsch (Schweiz)', 'Swiss Standard German'),
  language('it', 'Italiano', 'Italian'),
  language('pt', 'Português (Brasil)', 'Brazilian Portuguese'),
  language('nl', 'Nederlands', 'Dutch'),
  language('da', 'Dansk', 'Danish'),
  language('sv', 'Svenska', 'Swedish'),
  language('nb', 'Norsk bokmål', 'Norwegian'),
  language('zh-hans', '简体中文', 'Chinese, Simplified'),
  language('zh-hant', '繁體中文', 'Chinese, Traditional'),
  language('ko', '한국어', 'Korean'),
  language('he', 'עברית', 'Hebrew', { dir: 'rtl' }),
]);

export const LANGUAGE_CODES = Object.freeze(LANGUAGES.map((entry) => entry.code));

export const HELD_BACK_LANGUAGES = Object.freeze([
  language('ar', 'العربية', 'Arabic', { dir: 'rtl' }),
]);

const ALIASES = Object.freeze({ iw: 'he', no: 'nb', nn: 'nb' });
const TRADITIONAL_REGIONS = new Set(['tw', 'hk', 'mo']);
const CHOSEN_ONLY = new Set(['de-ch']);
const DOCUMENT_TAGS = Object.freeze({ 'zh-hans': 'zh-Hans', 'zh-hant': 'zh-Hant', 'de-ch': 'de-CH' });

function matchLanguage(tag, available = LANGUAGE_CODES) {
  const parts = String(tag ?? '').trim().toLowerCase().split(/[-_]/).filter(Boolean);
  if (!parts.length) return null;
  const [primary] = parts;
  let code = ALIASES[primary] ?? primary;
  if (primary === 'zh') {
    if (parts.includes('hant')) code = 'zh-hant';
    else if (parts.includes('hans')) code = 'zh-hans';
    else code = parts.some((part) => TRADITIONAL_REGIONS.has(part)) ? 'zh-hant' : 'zh-hans';
  }
  return available.includes(code) && !CHOSEN_ONLY.has(code) ? code : null;
}

export function pickLanguage(saved, browserLanguages, available = [DEFAULT_LANGUAGE]) {
  if (saved && available.includes(saved)) return saved;
  for (const tag of [].concat(browserLanguages ?? [])) {
    const match = matchLanguage(tag, available);
    if (match) return match;
  }
  return DEFAULT_LANGUAGE;
}

function textDirection(code) {
  return [...LANGUAGES, ...HELD_BACK_LANGUAGES].find((entry) => entry.code === code)?.dir ?? 'ltr';
}

function applyDocumentLanguage(root, code) {
  if (!root) return;
  root.lang = DOCUMENT_TAGS[code] ?? code;
  root.dir = textDirection(code);
}

const WORD_UNITS = Object.freeze({ s: 's', sec: 's', min: 'min', hr: 'hr' });

export class Translations {
  #language = DEFAULT_LANGUAGE;
  #strings = new Map();
  #index = new Map(); // lowercased key -> canonical key, tolerating casing drift
  #listeners = new Set();
  #isolateFallback = false;

  get language() { return this.#language; }

  /** Translate. Bound, so it can be handed to a template or a helper directly. */
  t = (key, params) => {
    const direct = this.#strings.get(key);
    if (direct !== undefined && direct !== '') return interpolate(direct, params);
    const canonical = this.#index.get(String(key).toLowerCase());
    const hit = canonical === undefined ? undefined : this.#strings.get(canonical);
    if (hit && hit.toLowerCase() !== String(key).toLowerCase()) return interpolate(hit, params);
    const fallback = interpolate(key, params);
    return this.#isolateFallback && fallback ? `\u2068${fallback}\u2069` : fallback;
  };

  unit = (symbol) => {
    const key = WORD_UNITS[symbol];
    if (!key || this.#language === DEFAULT_LANGUAGE) return symbol;
    const word = this.#strings.get(key);
    return word ? word : symbol;
  };

  /** Install a language's strings and notify every subscriber. */
  set(language, strings = {}) {
    this.#language = language;
    this.#isolateFallback = textDirection(language) === 'rtl';
    this.#strings = new Map(Object.entries(strings));
    const unitKeys = new Set(Object.values(WORD_UNITS));
    this.#index = new Map([...this.#strings.keys()]
      .filter((key) => !unitKeys.has(key))
      .map((key) => [key.toLowerCase(), key]));
    for (const listener of [...this.#listeners]) listener(this);
  }

  /** Subscribe to language changes. Returns the unsubscribe function. */
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
}

/** The one instance every component reads. */
export const translations = new Translations();

/** Module-level convenience for non-component code (stores, lib helpers). */
export const t = (key, params) => translations.t(key, params);

export const unitLabel = (symbol) => translations.unit(symbol);

export class I18nController {
  constructor(host, source = translations) {
    this.host = host;
    this.source = source;
    this.unsubscribe = null;
    host.addController(this);
  }

  get language() { return this.source.language; }

  t = (key, params) => this.source.t(key, params);

  unit = (symbol) => this.source.unit(symbol);

  hostConnected() {
    this.unsubscribe ??= this.source.subscribe(() => this.host.requestUpdate());
  }

  hostDisconnected() {
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}

/** Fetch one generated language file (i18n/<lang>.json). Returns its string map. */
export async function loadLanguage(language, { fetch: fetchImpl, base = 'i18n/' } = {}) {
  const get = fetchImpl ?? globalThis.fetch;
  const response = await get(`${base}${encodeURIComponent(language)}.json`);
  if (!response.ok) throw new Error(`i18n: ${base}${language}.json — HTTP ${response.status}`);
  const payload = await response.json();
  return payload?.strings ?? {};
}

export async function initI18n({
  saved = null,
  browserLanguage = undefined,
  browserLanguages = browserLanguage ?? globalThis.navigator?.languages ?? globalThis.navigator?.language,
  available = [DEFAULT_LANGUAGE],
  target = translations,
  ...io
} = {}) {
  const language = pickLanguage(saved, browserLanguages, available);
  let strings = {};
  try {
    strings = await loadLanguage(language, io);
  } catch (error) {
    strings = {};
    globalThis.console?.warn?.(`i18n: falling back to keys — ${error.message}`);
  }
  target.set(language, strings);
  return language;
}

export async function followLanguageSetting({
  settings,
  root = null,
  key = 'language',
  available = LANGUAGE_CODES,
  browserLanguages = globalThis.navigator?.languages ?? globalThis.navigator?.language,
  target = translations,
  base = new URL('../../i18n/', import.meta.url).href,
  ...io
}) {
  let stopped = false;
  let turn = 0;
  let last;
  const show = async (saved) => {
    if (stopped || (turn > 0 && saved === last)) return;
    last = saved;
    const mine = ++turn;
    let language = pickLanguage(saved, browserLanguages, available);
    let strings = {};
    try {
      strings = await loadLanguage(language, { ...io, base });
    } catch (error) {
      globalThis.console?.warn?.(`i18n: falling back to English — ${error.message}`);
      language = DEFAULT_LANGUAGE;
    }
    if (stopped || mine !== turn) return;
    target.set(language, strings);
    applyDocumentLanguage(root, language);
  };
  try {
    await settings.load(key);
  } catch (error) {
    globalThis.console?.warn?.(`i18n: the saved language could not be read — ${error.message}`);
  }
  let unsubscribe = null;
  try {
    unsubscribe = settings.subscribe(key, (saved) => { void show(saved); });
  } catch (error) {
    globalThis.console?.warn?.(`i18n: the language setting cannot be followed — ${error.message}`);
    await show(undefined);
  }
  return () => {
    stopped = true;
    unsubscribe?.();
  };
}
