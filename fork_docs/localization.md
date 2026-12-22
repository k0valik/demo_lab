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

The lookup supports exact English source strings and `{placeholder}` templates. More specific templates (fewer placeholders, longer literal text) win. Static HTML labels use keyed `data-i18n*` attributes; dynamic UI uses `h()`/`toast()`/`trText()` in the renderer and `trMain()` for main-process notifications, errors and dialog titles.

## Scope and intentional gaps

- Player names, demo names, Steam data, map names and user content are not translated.
- The Steam inventory page is intentionally partial: its headers/navigation are translated, while deep item details, wear labels and marketplace-specific copy may stay English.
- New UI copy should get a catalog entry as features land; translation wording can be fixed later in the JSON without code changes.
- Tests live in `tests/i18n.test.js`; they cover catalog completeness, placeholder parity, Hunglish guards, system-language resolution, template specificity, renderer/main parity, static keys and notification strings.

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
