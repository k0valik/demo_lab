# English / Hungarian localization

DemoLab ships English and Hungarian UI copy in one editable bilingual file. The pass focuses on the app's own navigation, headers, page chrome, empty/error/loading states, toasts and notifications; established CS2 terms stay Hunglish on purpose.

## Start language and switching

- First run follows the OS locale: Hungarian systems (`hu`, `hu-HU`, `hu_*`) start in Hungarian; everything else starts in English.
- Settings → **Language** has **System**, **English** and **Magyar**.
- The top-bar **EN/HU** button is a quick explicit override.
- The choice persists as `settings.language`: `''` follows the system, `'en'` and `'hu'` are explicit overrides. Changing language updates dates/numbers (`en-GB` / `hu-HU`), main-process messages and the current page.

## Editing the word file

Edit **`src/locales/en-hu.json`** directly. It is the source of truth; no generator script is part of the repository.

- Entries are grouped by page/context (`nav`, `settings`, `highlights`, `matches`, `maps`, `main`, …).
- Each entry has `en` (the source string the app looks up), `hu` (the text shown in Hungarian) and an optional `note` explaining context or a Hunglish choice.
- **Edit `hu` only.** Keep `en` and the keys stable, and keep every `{placeholder}` name unchanged (for example `{n}`, `{name}`, `{map}`, `{total}`). The tests check placeholder parity and duplicate English conflicts.
- `_readme` explains the file; `_glossary` records shared CS2 vocabulary. Prefer natural Hungarian around recognized gamer terms rather than literal translations.
- Intentional terminology examples: **Highlights** stays Highlights; **Clutch** stays Clutch/Clutchok (never kuplung/tengelykapcsoló); ACE, Flick, Fast reaction, Lucky, Collateral, No-scope, Wallbang, Jumpshot, Aim, Utility, Replay, Heatmap, Scoreboard, round/demo, trade/economy callouts and stat abbreviations stay English or mixed.

The lookup supports exact English source strings and `{placeholder}` templates. More specific templates (fewer placeholders, longer literal text) win. Static HTML labels use keyed `data-i18n*` attributes; dynamic UI can use keyed helpers (below) or the legacy `h()`/`toast()`/`trText()` English-source fallback; main-process notifications, errors and dialog titles use `trMain()`.

## Keyed localization (incremental migration)

New and migrated renderer code should pass catalog keys directly instead of relying on reverse lookup of English source text at render time:

- `trKey(key, vars)` / `I18n.t(key, vars)` return the resolved string now (used for direct `textContent`/error strings).
- `loc(key, vars)` returns a key-bound descriptor accepted by `h()` and `hL()` as a child or attribute (`title`, `aria-label`, `placeholder`, etc.). Descriptors resolve once from the catalog key, never through the English-source template index, and carry interpolation vars. Nested `loc()` values in `vars` are resolved in the active language.
- `locFn(fn)` is a computed descriptor for strings assembled from several keys (for example the localized highlight reason lines); it re-runs `fn` on a language change.
- `hL(tag, attrs, ...children)` is the keyed/raw builder: descriptors are resolved and bound, while plain strings are raw user/data text and never translated. `h()` remains the compatibility builder for untouched modules (plain strings still go through `trText`, descriptors are bound too).
- `renderKeyedContent(el, key, ...nodes)` marks a page container as fully keyed (`__i18nKeyed`). On a language switch `app.js` refreshes all bound nodes in place and skips `rerender()` for keyed views; legacy pages and Settings still rerender (`renderSettings()`). Bound text/attribute metadata lives on the DOM node itself, so rendering pays no global registry cost and a switch walks the live document once (`I18n.refreshLocalized()`).
- Shared helpers (`sideTag`/`sideIcon`, `select`, `cmpMenu`/`playerMenu`, highlight cards/queue bar, director/clip-preview modals, recording dialogs) accept or emit descriptors.

Migrated so far: Dependencies / Dependency Center / feature preflight (`dependencies.js`, `dependencies-ui.js`, `dependencies-preflight.js`, including onboarding, release-diff and geometry consent copy), Highlights studio (`highlights.js`, `highlights-match.js`, `format.js` tag/reason dictionaries), the recording confirmation/size/progress dialogs (`recording-ui.js`), recording director (`recording-director.js`), clip preview (`clip-preview.js`), demo list/filters (`demos-ui.js`), match detail/highlights tab (`match-detail.js`), clips library (`clips-ui.js`), community-baseline flag badges/evidence and the shared player menus. `highlights.js` renders through `renderKeyedContent`, so switching EN/HU on the Highlight studio updates it in place without rebuilding cards/queue.

Highlight tag labels, tag tooltips and score-reason lines are canonical English/derived data in the pipeline; `format.js` maps them through catalog keys and translates the known reason tokens in the renderer (unknown tokens stay as-is). New catalog groups/keys cover these reason strings, preset/recording errors and step strings, and missing UI copy. `tests/i18n-keyed.test.js` covers descriptors, `hL` raw strings, in-place refresh, nested interpolation, reason/tag localization, the multi-placeholder template matching fix and catalog key existence for migrated modules.

Remaining legacy areas (Overview, Compare/Weapons/Maps, inventory/investments, deep Settings cards, Steam pages, etc.) still use the source-string fallback and work unchanged; migrate them incrementally with `hL`/`loc`/`trKey` as modules are touched. Do not mark a page keyed until all its shared helpers are descriptor-based; otherwise keep the rerender fallback.

## Scope and intentional gaps

- Player names, demo names, Steam data, map names and user content are not translated.
- The Steam inventory page is intentionally partial: its headers/navigation are translated, while deep item details, wear labels and marketplace-specific copy may stay English.
- New UI copy should get a catalog entry as features land; translation wording can be fixed later in the JSON without code changes.
- Tests live in `tests/i18n.test.js` and `tests/i18n-keyed.test.js`; they cover catalog completeness, placeholder parity, Hunglish guards, system-language resolution, template specificity, renderer/main parity, static keys, notification strings, keyed builders/descriptors, in-place language refresh and priority-module key existence.

## Screenshot checks

The headless harness accepts language flags:

```bash
# Hungarian screenshots (explicit override)
pnpm run screenshots -- --lang hu --size 1920x1080 --pages overview,matches,highlights,maps

# First-run system-language simulation (no explicit override)
pnpm run screenshots -- --no-build --lang system --system-locale hu-HU --size 1100x680 --pages overview,matches,highlights,maps

# English on a Hungarian OS (explicit override wins)
pnpm run screenshots -- --no-build --lang en --system-locale hu-HU --size 1100x680 --pages overview
```

`--lang system` writes `language: ''` and uses `--system-locale` (or `en-US` when unset) to exercise first-run detection. Results and logs are saved under gitignored `screenshots/<timestamp>/`; `manifest.json` records the language and system locale used.
