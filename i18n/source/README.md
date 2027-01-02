# i18n/source/

The authored string table. `i18n/en.json` (and one file per language after it) is
GENERATED from here by `scripts/build-i18n.js` and committed, so contributors need no
toolchain — and because a committed artifact can go stale silently (the old tree's
a global stylesheet did exactly that), `test/i18n-freshness.test.js` regenerates and fails on a
diff. Edit here, then run:

    node scripts/build-i18n.js          # write i18n/<lang>.json
    node scripts/build-i18n.js --check  # exit 1 if anything committed is stale

The old skin fetched a 1.5 MB CSV at boot and translated
by walking the document (`document.querySelectorAll('[data-i18n-key]')`, then
overwriting `textContent`); a `querySelectorAll` cannot cross a shadow boundary, so
that approach is not slow here, it is impossible. `src/lib/i18n.js` replaces it: a
reactive value each component reads.

## Files

| File | What |
|---|---|
| `strings.json` | the key set, in one place, one entry per line. Authored. |
| `<lang>.json` | a flat `{ "<key>": "<translation>" }` map for one language. Add one to add a language. |
| `corrections/<lang>.json` | corrected texts for one language: `{ "<key>": { "text": "...", "reason": "..." } }`. The importer applies them. |

## Languages and where their text comes from

Decal ships English and 14 more languages: `fr es de de-ch it pt nl da sv nb zh-hans
zh-hant ko he`. `src/lib/i18n.js` lists them for the language picker. Hebrew sets
`dir="rtl"` on the document, and the layout mirrors.

`pt` is Brazilian Portuguese, and the picker says so. `de-ch` is Swiss Standard German:
the `de` text with ss for ß, plus its own corrections.

Arabic is held back: `i18n/source/ar.json` and `i18n/ar.json` stay, but the picker does
not offer Arabic, and a saved or device Arabic starts in English. The text needs a check
by a native speaker before it ships. `HELD_BACK_LANGUAGES` in `src/lib/i18n.js` lists it,
and the fit tests still walk the app with its text.

Most translations come from a GPL translation sheet. `NOTICE` names the sheet, its
repository, the commit and the licences.

`scripts/import-translations.js` maps the sheet onto the keys in `strings.json`:

    node scripts/import-translations.js "<path to the sheet>.csv" --dry-run
    node scripts/import-translations.js "<path to the sheet>.csv"
    node scripts/build-i18n.js

The import rules:

* A sheet row matches a key by its English text. An exact match wins over a match that
  differs only in case.
* When rows disagree, the value that most rows give wins. A tie is left out.
* A key that the sheet does not have stays as it is. The importer translates nothing.
* A translation must have the same `{name}` placeholders as its key.
* A translation takes the casing of its key (capitals, or a capital first letter).
* Unit symbols (`g`, `mL`, `mm`, `bar`, `mL/s`, `g/s`, `°C`, `°F`, `W`, `V`, `Hz`, `kPa`)
  are never translated. Word units (`s`, `min`, `hr`) are.
* `OTHER_MEANING` in the script lists English words that the sheet translates in a
  different sense than Decal uses them (for example "Date" as the fruit). They stay English.
* An entry already in a `<lang>.json` that the sheet does not give stays.

The texts of the Group Cleaning page, and the button words that it shares with other
pages, are not in the sheet. They are machine translations, written direct into each
`<lang>.json`, and no native speaker checked them. A check goes in `corrections/`.

The sheet columns `kr` and `no` become `ko` and `nb`. A device that asks for `de-CH`
starts in German; Swiss German (`de-ch`) is a choice in the picker only. The importer
does not read the sheet column `de-ch`: it makes `de-ch.json` from the `de` text.

The texts about the water tank on the Machine Descaling page, and the line "The drink
stops." on the live screen, are not in the sheet. They are machine translations, written
direct into each `<lang>.json`, and no native speaker checked them. They name the button
"Continue" in English, because that button has no translation. Change both together.

The line on how to restart the machine after an error, the texts of the errors of the
pumps and of the pump reset, the state "Busy", and on the Machine Descaling page the
causes about a blocked steam wand, the line for no more tries and the line about a water
path that is not rinsed, are not in the sheet. They are machine translations, written
direct into each `<lang>.json`, and no native speaker checked them. The last line names
the button "Unlock without a rinse" in English, because that button has no translation.
Change both together.

The reasons why a start did not work, the line about a profile that did not reach the
machine, the two lines about a scale that stopped or did not zero, the caption of the hot
water duration, the line about the charge limit and the line under Water Tank are not in
the sheet. They are machine translations, written direct
into each `<lang>.json`, and no native speaker checked them.

## Corrections

A file in `corrections/` holds the corrected texts for one language:

    { "<key>": { "text": "<the corrected translation>", "reason": "<one line>" } }

The reason is one short line about the language problem, for example "European form"
or "'Pile' is a replaceable cell".

The importer applies the corrections after it reads the sheet, so a new sheet import
keeps them. A correction wins over the sheet, over the current text, and over the
`OTHER_MEANING` list. A correction is refused, and the import stops, when its key is not
in `strings.json`, its placeholders differ from its key, it adds a digit or a unit that
its key does not have, or its reason is not one line.

To apply the corrections with no sheet:

    node scripts/import-translations.js --corrections
    node scripts/build-i18n.js

`de-ch.json` is made from the corrected `de.json`, with ß written as ss, and then the
`corrections/de-ch.json` entries are applied. `test/i18n-corrections.test.mjs` checks that
each correction is in the built file, keeps its placeholders and unit symbols, and that
`de-ch` differs from `de` only by ss and its own corrections.

## The rules the generator enforces

* **A key IS its English text.** `t('Save')`, not `t('editor.save')`. An untranslated
  string therefore renders as English, never as a bare identifier (key-as-fallback,
  carried from the old module).
* **Lookup is case-insensitive**, so two keys differing only in case are a build
  error — one would silently shadow the other. Ask for the casing you want on screen:
  for English the caller's own casing is returned, so `t('OFF')` renders `OFF` even
  though the table stores `Off`.
* **Placeholders are `{name}`** and are filled by `t(key, params)` — never by
  concatenating at the call site, which cannot survive a word-order change. A
  translation whose placeholders disagree with the key fails the build.
* **A missing or empty translation is absent from the generated file**, never
  back-filled with English at build time; the runtime falls back to the key. That
  keeps "untranslated" visible in the coverage report the generator prints.
* **A translation for a key that no longer exists fails the build**, as does a
  language file in `i18n/` with no source here.

## Where these 534 entries came from

Seeded once, mechanically, from the string surface the previous skin actually asks
for: every literal `getTranslation()` key and `data-i18n-key` attribute in it, read
only. That scan found **543 distinct literal keys
across 68 files**, and the only subtraction from it is **9 case-variants collapsed**
onto the spelling they duplicate — 543 − 9 = **534**.

A further **7 keys are built at runtime** from variables (`${...}`) and were never part
of that 543: a source scan cannot know what they evaluate to, so the extractor drops
them before counting and lists them separately in its report. They are not missing
entries — the screens that need them will author them. The extractor and its report
are run state, not product.

That is a starting inventory of the app being rewritten, not a specification. Entries
are deleted as screens land without them and added as screens need them; from here the
table is authored by hand. The old one-shot scripts do not come across — the wiring script
codemodded `data-i18n-key` into a file this rewrite deletes, and Lit templates mark
translatable strings at authoring time, so there is nothing to codemod. The audit script's
*idea* survives as the generator's coverage report ("which strings have no
translation?") and, later, as a lint over the new marking convention.
