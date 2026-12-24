# TODO

Live status and router for the fork. Check items off as they land; keep it short. ADRs/design docs are point-in-time records and are only updated for substantial decision changes.

## Phase 0 — planning baseline

- [x] Unzip and review the repo-vet bundle.
- [x] Record architecture, vetting outcome, dependency findings and fork plan in `fork_docs/`.
- [x] Document intended product scope, highlight pipeline/candidate model, team-wide roster generation, review workflow, replay/map strategy and clip handoff (ADRs 0010–0016 + design docs).
- [x] Confirm product name stays `DemoLab` / `CS2 DemoLab` (no k0valik-branded rename).
- [x] Confirm removal scope: CS.Money, FACEIT, and upstream auto-updater detachment only; keep Steam login/inventory/user comparison and other inherited features (ADR-0004/0015).

## Phase 1 — detach and rebrand

- [x] Add a short fork note to `README.md` (fork of `Ze-Chr0ME/demo_lab`, maintained by `k0valik`, detached, no upstream compatibility/support).
- [x] Point the auto-updater at `k0valik/demo_lab` (stays repointed; never upstream).
- [x] Update `package.json` / `pnpm-lock.yaml` ownership identity: `author`/`repository` set to `k0valik`; `name`, `appId`, `productName`, shortcut/artifact names kept as DemoLab.
- [x] Update `scripts/release.js` (uses updater `REPO`/title) and `src/main.js` `shell:github` link.
- [x] Keep `%APPDATA%\cs2-demolab` and existing output folder names; no migration code.
- [x] Update functional upstream URLs only where needed (gallery/GitHub Pages, docs pages and main GitHub link); historical attribution remains in README/AGENTS/fork_docs.

## Phase 2 — dependencies and automation

- [x] Choose Dependabot (native GitHub, supports pnpm lockfile); config for npm, Cargo (`/replay`) and GitHub Actions in `.github/dependabot.yml`.
- [x] Convert direct dependencies to exact pins (npm exact; lockfile committed). See ADR-0009.
- [x] Switch repo from npm to pnpm (`packageManager`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` with 7-day `minimumReleaseAge`).
- [x] Add oxlint/oxfmt configs + scripts, simple-git-hooks + lint-staged pre-commit hook, and Windows/Linux CI workflow.
- [x] Pin `electron` to `44.9.1` and add exact overrides `adm-zip 0.6.1`, `steam-appticket 2.0.1`, `protobufjs 7.6.6`; `pnpm audit --audit-level high` is clean.
- [x] Add blocking `pnpm audit --audit-level high` CI job.
- [x] Push to GitHub so Dependabot/CI/CodeQL/dependency-review run (remote `main` at `0b7ee8a`; pushing works via user `GH_TOKEN`, never print credentials).
- [ ] Check the first CI/CodeQL/Dependabot runs after push and resolve any failures. (CI test-runner/line-ending fix landed in `c02f95b`; verify next run.)
- [x] Pin HLAE to `v2.193.2` + archive SHA-256 (`44eec643…e0dd86`); removed `releases/latest` and size-only acceptance.
- [ ] Deferred until real-life validation (ADR-0017): manually smoke-test real Steam login/storage flow with the `steam-appticket 2.0.1` override (Steam login/inventory/download remain per ADR-0015). Until then, study upstream source/tests statically and keep tests/mocks green.
- [ ] Let Dependabot handle future bumps; verify its PRs pass `pnpm check` + audit.

## Phase 3 — narrow removal scope

- [x] Remove CS.Money integration (`csmoneyHistory.js`, CS.Money site capture path, investments UI/IPC/settings/tests, screenshot/docs).
- [x] Remove FACEIT integration (`faceit.js`, main/preload/settings/renderer references, downloader source, notifications, profile row/modal, Compare FACEIT benchmarks, UI cards/tabs, styles, tests).
- [x] Ensure auto-updater never targets upstream (`k0valik/demo_lab` only; disable decision remains in Phase 6).
- [ ] Keep retained inherited features working: Steam storage login, inventory/investments/marketplaces, user comparison, Steam GC/Community download, training/scenarios, gallery/sharing, HLTV, 3D viewer, themes. Do not iterate/redesign them unless they block core work or have a security issue (ADR-0015).
- [x] Clean dead code/deps specific to CS.Money/FACEIT only; keep Steam dependency stack and overrides.

## Phase 4 — intended review/highlight product (active focus)

- [x] Write ADRs/design docs for the analysis pipeline/candidate model, local ingestion/archive, review workflow, 2D replay/maps and clip handoff (no specific NLE required).
- [x] Agree highlight recommendation design: round timeline/event-indexed state, one canonical moment with facets, evidence provenance + confidence separate from quality, lane ranking, soft coverage/dedup, separate chaos lane and a 25-moment evidence-curated evaluation set. See [`highlight-recommendation-design.md`](highlight-recommendation-design.md).
- [x] Add persistent evaluation harness and moment-candidate layer: `scripts/highlight-eval.js` + `src/lib/highlightCandidates.js` + tests; writes local gitignored `eval/candidates.json` and `eval/dossiers.md` for the 25-moment evidence-curated set. Multi-account person roster (`k0valik`/`k0wapowa`) kept in local gitignored `eval/roster.json`.
- [x] Add permanent explainable lane ranker and review utilities: `src/lib/highlightRanking.js` (sequence/pressure/execution/impact lanes, capped bonuses, score breakdown, soft coverage selection), ranked `eval/candidates.json`, numbered `eval/review.json` + `eval/review-dossiers.md`, and `scripts/highlight-review-labels.js` for mapping the friend's numbered labels back to candidate IDs. No temporary UI path: same ranker/selector becomes the app proposal path; only weights/features change after calibration.
- [x] Candidate/ranking cleanup pass: raw read-time thresholds (no reparse for weight/tag changes), sequence facets only for real kill chains, fixed opening/closing/teamkill/post-round/clutch state bugs, integrated `killMoves` + raw `weapon_fire`/`player_hurt` probable first-shot facts + compact `bullet_damage` facts (penetration/inaccuracy) + utility/equipment/bomb-defuse context, weapon-relative distance, spray transfers, and score-hidden deterministic `eval/evidence-dossiers.md` samples for independent agent labels.
- [ ] Add local demo archive workflow (configurable archive folder/copy-on-import, metadata; keep local replays folder scanning + Steam download). See ADR-0013.
- [x] Add first slice of normalized parser adapter seam around `parser.js`; keep Rust NAPI initially: `src/lib/parserAdapter.js` normalizes the demo header and parser identity for core extraction (`demo.js`) and worker header reads; remaining lazy passes still call `parser.js` directly and migrate as touched. See ADR-0006.
- [x] Add local parser compatibility watchdog: `src/lib/parseHealth.js` detects silent/partial extraction breakage (missing events, missing/changed event fields, missing core facts), persists health per parser build in `demo-data/health.json`, and surfaces hard failures + warnings through a persistent localized top-bar warning/popover, toast/native notification, and copyable diagnostics with CS2 patch/game-directory fingerprint. No upstream polling or automatic upload. See [`demoparser.md`](demoparser.md).
- [x] Implement candidate layer (moment + sequence candidates, multiple per round, clip suggestions) and retire the legacy single-player `buildHighlights` path; tests cover multiple moments in one round. See ADR-0011.
- [x] **Rework highlights to the team-wide candidate path:** shared `highlightAnalysis.js` candidate pools + read-time ranking; cached raw `.snapshots.json` pass; per-match saved stack (`match-stacks.json`, `highlights:queue`/`stacks:set`) with single-player default fallback; Highlights studio stack picker; Party size estimate reused as a suggestion (`renderer/party.js`); candidate-backed match page and `analysis()`; candidate IDs through recording jobs, clip library/context/share; tests for stack selection, party estimate, candidate analysis and recording view. See ADR-0016.
- [ ] Add configurable scoring weights/thresholds (the legacy detection/timing settings UI was removed when `buildHighlights` retired; ranking config currently lives in `highlightRanking.js` `CONFIG`); preserve existing signals and add high-value missing ones.
- [ ] Add local feedback (`keep`/`maybe`/`skip`/`duplicate`/`bad_detection` + missed) and calibrate defaults on real friendly demos.
- [x] Evolve review UI: team-wide candidate queue with stack picker, tags, evidence/reasons, confidence/clip windows, filters, manual selection and match page integration. Feedback controls (`keep`/`maybe`/`skip`/`missed`) and jump-to-replay/CS2 from a candidate remain open.
- [x] Update recording jobs/library/share to consume candidate segments + `candidateId` metadata and candidate-based kill times; old legacy `highlightId` clip metadata is intentionally not migrated (no compatibility layer).
- [x] **Player identity manifest + slot-based camera targeting (2026-12-22):** extract per-round demo `user_id` in `demo.js`; new `playerIdentity.js` maps SteamID64/account id/`user_id`/1-based `spec_player` slot/name aliases; recording and Watch in CS2 now set `spec_mode` before `spec_player <numeric slot>`, load HLAE `mirv_script_spec_lock.js` and lock the camera to the slot; sanitized display-name fallback only when no slot exists; target name/SteamID/slot logged. Fixes special-character/emoji names (e.g. `KÁZSÉ♿♿`) being ignored by name-based `spec_player`, which recorded another player's POV.
- [x] **Configurable highlight clip timing + overlap preflight warning (2026-12-22):** `settings.clipTiming` (`beforeSec`/`afterSec`, bounded 1.5–5 s, default 2/2) exposed in Settings → Output and the shared recording confirmation used by both Highlight studio Record queue and Matches Record clips; `clipTiming.js` recomputes segments from candidate action windows + round limits at read/record time without re-parsing or invalidating candidate pools; preflight warns when same-demo clips overlap or are closer than the recorder’s 3 s seek lead-in.
- [ ] Future design recorded: **[per-clip camera presets and post-kill cinematics](clip-camera-presets.md)** — optional `POV only` default + per-clip death-cam/zoom/slow-mo presets, utility-like reusable camera presets, and all captured HLAE/mirv-script/spec-lock/`mirv_cmd` constraints + phased rollout. Not implemented; Windows CS2/HLAE validation needed.
- [ ] **Recording engine handoff (planned, ADR-0020):** delegate Highlight studio recording to a headless sidecar built from the `k0vaclanker/FragLight` fork; single HLAE/recording implementation, DemoLab keeps queue/candidates/library via stdio JSON contract. See [`recording-engine.md`](recording-engine.md) and [`adr/0020-recording-engine-handoff.md`](adr/0020-recording-engine-handoff.md).
  - [ ] Slice 1 — fork sidecar foundation (JSON-lines protocol, auto-start, POV targeting/slot lock parity, per-clip parts, explicit pinned paths/no network).
  - [ ] Slice 2 — DemoLab sidecar client + request builder, switch `record:start`/cancel to sidecar, remove duplicate recorder HLAE code, preserve naming/fit/thumbnail/library metadata and tests.
  - [ ] Slice 3 — expose recording/effect presets (victim POV, HUD, slow-mo, kill flash, zoom, overlays) + Highlight studio recording director subpage (EN/HU).
  - [ ] Slice 4 — camera direction presets (orbit/pan/follow) via pinned HLAE `mirv_campath`/pass planner; evaluate custom hook only if needed.
  - [ ] Slice 5 — migrate remaining Watch/Practice/training HLAE lifecycle to sidecar and finalize sidecar packaging/CI + licence notices.
- [ ] Add an optional local editor handoff manifest (JSON/CSV; no specific NLE requirement) for recorded clips.
- [ ] Validate 2D radar map coverage against the friend group's demo corpus; add missing maps via `scripts/extract-radars.js`; confirm Rush support. See [`replay-and-maps.md`](replay-and-maps.md).
- [ ] Split monolithic `src/main.js` and renderer `app.js` into domain modules around demos/library, analysis/candidates, review, recording and settings without stripping retained features.

## Phase 5 — parser, CI, web investigation

- [x] Clone `LaihoE/demoparser` at `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17` for static source study; logged findings in [`references.md`](references.md).
- [x] Rebuild the native parser in Windows + Linux CI (`.github/workflows/parser.yml`) from `857808f`; both vendored binaries pinned in `vendor/demoparser2/SHA256SUMS`. See [`demoparser.md`](demoparser.md).
- [ ] Add parser rebuild validation / friendly demo corpus tests; keep Windows CI validation and decide installer build in CI. See [`ci-validation.md`](ci-validation.md). Real-demo/Steam/HLAE validation is deferred (ADR-0017).
- [x] Pin/record map geometry to awpy-data release `2000955` with `geometry.zip` SHA-256 verification; cached-mesh/offline behavior preserved and tested.
- [ ] Deferred: spike headless-core + browser-UI split only if Linux/Docker/LAN review is still worth it. See [`web-exposure.md`](web-exposure.md).

## Phase 6 — Windows build CI, tagged release and GitHub OIDC verified build (ADR-0018)

- [ ] Finalize package/build identity and rebranding (`appId`, `productName`, shortcut/artifact names, userData) after the first release. Version set to `1.0.0`; first release published as `v1.0.0` on 2026-12-22.
- [x] Add exact-pinned `electron-builder@26.18.0` devDependency and make `pnpm run dist` platform-aware (Windows NSIS config preserved; Linux AppImage/`--dir` target added).
- [x] Stop committing FFmpeg archives: pin FFmpeg-Builds `autobuild-2026-12-21-12-44` / `N-130505-g065ec55e1d` in `vendor/ffmpeg/PIN.json`, download + size/SHA-256 verify into a gitignored cache at build time (`scripts/ffmpeg-vendor.js`), extract and bundle only `resources/ffmpeg/` (no `vendor/**/*` archive packaging).
- [x] Bundle pinned HLAE `v2.193.2` (`hlae_2_193_2.zip`, SHA-256) into the Windows installer (`build/hlae` → `resources/hlae/`), verify at build/install, prefer the bundled archive, keep ephemeral pinned fallback for source runs, and keep explicit install/update in Settings (no `releases/latest`).
- [x] Add third-party licenses/notices (`THIRD-PARTY-NOTICES.md`, `vendor/hlae/LICENSE`, `vendor/demoparser2/LICENSE`, FFmpeg `LICENSE.txt` included in package).
- [ ] Decide inherited 3D replay packaging (`dust-replay.exe` extraResources; WIP/noncompiling).
- [x] Add Windows GitHub Actions release workflow (`.github/workflows/release.yml`) on `v*` tags + build-only `workflow_dispatch`: verify tag matches `package.json`, run `pnpm check` + audit, build NSIS installer on `windows-latest`, generate `SHA256SUMS`, publish GitHub Release on `k0valik/demo_lab`; all actions pinned by full SHA (latest available checked). Fixed Windows FFmpeg extraction to use bundled bsdtar zip support after the first dry-run exposed PowerShell `Expand-Archive` leaving a partial extraction.
- [x] Add GitHub OIDC artifact attestation/provenance (`actions/attest-build-provenance@v4.2.2`, scoped `id-token: write`/`attestations: write`/`contents: write`), stage `.intoto.jsonl` bundle, verify with `gh attestation verify`; no long-lived secrets. Authenticode signing remains optional/deferred.
- [x] Rework `scripts/release.js` to tag/push `v<version>` and trigger the workflow; make updater SHA-256 verification mandatory (no missing-digest fallback); update README install/release instructions and English/Hungarian copy.
- [x] Companion artifacts: `CS2-DemoLab-Setup-<version>.exe`, `SHA256SUMS`, attestation bundle (`.intoto.jsonl`); SBOM/portable zip still optional/deferred; no `latest.yml` (custom updater).
- [x] Dry-run the workflow successfully, then publish the first tagged release `v1.0.0`; verified release assets, `SHA256SUMS` and `gh attestation verify` locally. Release: https://github.com/k0valik/demo_lab/releases/tag/v1.0.0
- [x] Publish bugfix release **`v1.0.1`** on 2026-12-22 (Windows Settings/language fixes, navigation/scroll/queue/rating/player picker, direct Overview customize button, update confirmation dialog, player-identity POV targeting and clip timing): workflow run `51095987387` succeeded; verified downloaded installer SHA-256 `12174fff2c0672ce438947ad7f37409a5fa90db9a80a3f178c475ea98d7510b2`, `SHA256SUMS` and OIDC attestation. Release: https://github.com/k0valik/demo_lab/releases/tag/v1.0.1
- [ ] Download/install/run the release installer on Windows and validate runtime behavior (real validation deferred per ADR-0017); give the friend the GitHub Release link.

## Research / prior art (static-first, ADR-0017)

- [x] Record `LaihoE/demoparser` clone commit/findings in [`references.md`](references.md); keep adding CS2/Half-Life wiki pages, known CS2 repos and prior-art repos brought by the user (URL/commit/license/borrowed ideas).
- [ ] Cross-check parser event/property names and game semantics against references; add unit tests/fixtures where possible; mark inferred/runtime-unverified behavior.
- [ ] Keep real CS2 demos in gitignored `/demos/` (`*.dem`/`*.dem.info` also ignored); never commit real demos.
- [ ] Plan/implement Windows validation harness: Windows Docker image/container (or Windows host) parses `/demos/` and outputs inspectable normalized `demo-data`/analysis facts; Linux cannot run Windows containers.
- [ ] Real-life validation under Windows host with CS2 installed: Electron app, real Steam login/storage, HLAE/CS2 + ffmpeg recording, clip library/optional metadata export workflow.
- [ ] Deferred runtime validation backlog: real Steam login/storage, real friendly demo corpus parsing/analysis, HLAE/CS2 + ffmpeg recording, clip library/optional metadata export workflow.

## Phase 7 — Linux validation / dual-OS support (implemented; Windows runtime validation deferred)

- [x] Implement Linux Steam/CS2 path discovery (native/Flatpak/Snap candidates + `libraryfolders.vdf` + `DEMOLAB_STEAM_DIR` + custom `cs2Dir` normalization) with fixture tests; never hardcode a user path. See [`linux-support.md`](linux-support.md).
- [x] Add main-process capability flags and guards for Windows-only services (HLAE/recording, GC download source, Steam storage units until validated, 3D viewer, training/scenario live actions, updater) and Linux-safe `ffmpeg.resolve`.
- [x] Gate Windows-only renderer actions using capability flags; Linux status shows Parser, Settings hides Recording/Updates/advanced HLAE controls, downloads explains Valve list is Windows-only; analysis/review/Highlights/2D replay UI remain usable.
- [x] Validate the Electron app locally on Linux against gitignored `/demos/` (source, `dist/linux-unpacked`, and AppImage started headless; demo parsed; Overview/Highlights/Settings screenshots checked) and smoke-test the Linux parser binary on a demo; Windows runtime/recording validation stays deferred.
- [x] Make `scripts/dist.js`/electron-builder platform-aware and add a Linux validation build target (`AppImage`/`--dir`); keep Windows NSIS/release CI/OIDC plan unchanged.
- [x] Vendored FFmpeg verified on Linux (extracted binary reports `N-130505-g065ec55e1d-20261221`; `probe`, `thumbnail`, `pickEncoder('libx264')` and packaged `resources/ffmpeg` validated).
- [x] Add headless screenshot harness (`pnpm run screenshots` → `scripts/screenshots.js`): builds/runs `dist/linux-unpacked` headless, waits for pages, saves timestamped `screenshots/<timestamp>/` + manifest/logs (gitignored; persistent `screenshots/.userdata/` cache); supports `--no-build`, `--pages`, `--demos`, `--steamid`, `--fresh`, `--lang en|hu|system`, `--system-locale <locale>`.

## Phase 8 — UI polish & localization (branch `ui/ux-polish`)

- [x] Create the dedicated UI/UX branch and add a project-local headless iteration loop: `pnpm run screenshots` now supports `--size` (default 1920×1080; validated at 2560×1440 and 1100×680) and optional match-tab/overview-editor/utility/inventory/investments pages (`match-deaths`, `match-aim`, `match-weapons`, `match-heatmap`, `match-replay`, `match-highlights`, `overview-edit`, `utility`, `inventory`, `investments`).
- [x] First polish pass (refinement, not a replacement world): refreshed dark tokens/contrast, 64 px top bar with calmer nav/status/player pills, consistent 38 px controls and focus rings, 12–16 px surfaces, stronger type hierarchy, roomier page/section rhythm, full-width highlights cards (`auto-fit`) and bordered filter sidebar, clearer match scoreboard/hero, refined Compare/Settings/Themes, empty-state CTAs on Clips/Highlights, offset-only elevation, reduced-motion handling and localization-safe wrapping.
- [x] User direction recorded (2026-12-22): keep visual identity/themes; current density + some scrolling is good; 1440p auto-scale is fine; split match view stays; subtle motion stays; **Highlights becomes a top-level nav button**; next iteration is a dedicated **Highlight studio** pass; overview stays a player overview but should prioritize/rotate highlight/review entry points; fonts deferred.
- [x] **Highlight studio pass (2026-12-22):** promoted **Highlights** (and **Clips**) to top-level top-bar buttons; added studio header with labeled player picker and Best rated / Newest match / By match sorting; added match strip with radar art, date/score/result/rounds/highlight count, match filtering and Show all matches; richer cards with map radar art + map emblem/initials fallback, match metadata, mode/result, round/player/avatar, tag chips, kill feed, weapon list and segment count; added grouped-by-match view with Open match; redesigned clip queue with count/meta/avatar/map rows and expanded state; added Overview quick links (Highlights, Matches, Review deaths); added screenshot pages `highlights-by-match`, `highlights-queued`, `highlights-match`; validated at 1920×1080, 2560×1440 and 1100×680. Kept existing match/replay links, queue/record flow and Windows behavior intact.
- [x] Highlight studio follow-up (2026-12-22): candidate-backed team-wide queue, per-match stack picker with saved local selections and default player fallback, Party size estimate suggestion, CT/T grouping, candidate summaries/evidence/reasons and stack-aware match counts. Optional clip metadata export remains open above.
- [x] **Core-flow UI/UX polish pass (2026-12-22):** acted on `ui_improvements_check.md` for Overview/Matches/Maps/Clips/Highlights: explicit unavailable/small-sample states, `Below typical` wording, clarified chart legends; labeled Filters with active count, Highlights & clips tab moved next + Open Highlight studio, collapsed duplicate match Aim cards with neutral wording, explicit Weapons scope, T/CT event labels, Replay timeline legend, POV wording; adaptive Maps grid, small-sample records without misleading win rate, explicit `Open map →` and `Highlights on this map` landing; single-primary Clips empty state; Highlight fallback naming, Clips shortcut, star/reason/tag tooltips and clean scoped landings from Maps/Matches; Downloads empty-state refocus; Linux-gated Windows notifications and explicit CS2 detection state; Hungarian POV/typos/tag-label fixes. Validated EN/HU at 1920×1080 and 1100×680; 238 tests passing.
- [ ] Fonts revisit deferred per user direction (2026-12-22).
- [x] **Localization pass (2026-12-22):** added exact-pinned `i18next@27.2.12` and one human-editable bilingual catalog (`src/locales/en-hu.json`, grouped by page/context with `en`/`hu`/`note` plus `_readme` and CS2/Hunglish `_glossary`); main (`src/lib/i18n.js`) + renderer (`src/renderer/i18n.js`) translators; first run follows OS language (Hungarian OS → Hungarian, otherwise English); persisted `settings.language` override in Settings and top-bar EN/HU quick toggle; localized app navigation/headers, matches, Highlights, maps, Overview, review/clips, settings, training/scenarios, compare, insights, utility, gallery, inventory/investments headers, toasts, main-process notifications/errors/dialog titles; dates/numbers use `en-GB`/`hu-HU`; added `tests/i18n.test.js` (catalog/placeholder parity, language resolution, template specificity, renderer parity, static keys, notification strings). Scope intentionally focuses on the app's own navigation/UI/header copy and Hunglish CS2 terms; Steam inventory deep item/detail copy is partial by design. Validated EN/HU screenshots at 1920×1080 and 1100×680, system-locale start (`hu-HU`/`en-US`), explicit override, and top-bar toggle persistence (`settings.language`). See [`localization.md`](localization.md) and ADR-0019.
- [ ] Optional localization follow-up: fill remaining low-priority inventory/detail strings and any new UI copy as features land; wording fixes belong in `src/locales/en-hu.json` (keep `{placeholders}` and stable keys).
- [x] **Windows release bugfixes (2026-12-22):** fixed blank Settings page on Windows (the Advanced timing card referenced an undefined `t.startupWait` alias; it only rendered when the Windows recording capability was active); added a settings render regression test covering Windows and Linux capabilities, shipped the `hu` Electron locale pack alongside `en-US`, and made first-run language detection prefer `app.getPreferredSystemLanguages()` (non-Hungarian fallback remains English).
- [x] **Update prompt UX (2026-12-22):** extracted updater UI into `src/renderer/update-ui.js`; the top-bar pill now appears as soon as a newer release is found (`available` → `downloading` with percent → `ready`), clicking it opens a confirmation dialog with release notes, SHA-256 / auto-install transparency, and `Download update` / `Restart to update` / `Later` / `Release page` actions instead of installing immediately; automatic install on close stays for default Automatic updates (dialog/pill/toast copy reflects the condition); localized EN/HU and added focused `tests/update-ui.test.js` coverage.
- [x] **Direct Overview customize entry point (2026-12-22):** added `OverviewEditor.button()` in `overview-customize.js` and placed the localized `Customize overview` button next to the player name in the Overview header; hidden while editing so the editor bar stays the only Save/Cancel surface; account menu shortcut kept; default layout unchanged and direct button click covered in `tests/overview-layout.test.js`.
- [x] **Post-release UX pass (2026-12-22):** top-left Back/Forward history buttons (Alt+Left/Right) with route snapshots for top-level views, open match + tab/POV, Highlight studio filters and scroll positions; scroll preservation across match-detail rerenders (`renderDetail`, replay round changes) and keyed page renderers; Matches → Highlights & clips action to add selected highlights to the Highlight studio Clip queue; calibrated 1–5 star bands (15/30/50/70, 5★ reachable); shared player ranking (shared matches → teammates → total matches → recency) and default hiding of <2 shared-match players when >1 parsed demo (search still finds everyone; single-demo library shows all); new `tests/highlight-rating.test.js`, `tests/player-rank.test.js`, EN/HU copy, headless smoke validation.

## Later / keep in mind

- [ ] Rust `replay/` 3D viewer is inherited/frozen (WIP/noncompiling upstream); do not remove or add Cargo CI unless we start touching it (ADR-0015).
- [ ] Add license/security policy only if the fork is made public and it actually matters.
- [ ] Re-scan after major changes; the original repo-vet assessment expires 2026-12-29.
