# Product direction — friendly demo review and highlight pipeline

Status: accepted direction (ADR-0005), expanded with the intended fork scope. See the linked design docs and ADRs for details.

## Goal

A local Windows desktop tool for the friend group to review friendly CS2 demos and produce highlight clips for compilations/fragmovies, without fighting the upstream tool's unrelated features.

The friend:

1. Plays competitive matches with a 3–5 stack and records demos.
2. Downloads the `.dem` files in CS2 after games (or copies them into a local folder).
3. Gets 8–15 demos per session; manually taking notes and watching every round is the bottleneck.
4. Reviews ranked, explained highlight candidates instead of sifting every round.
5. Selects/queues moments, lets the app record clips via HLAE/CS2 + ffmpeg.
6. Finishes the fragmovie/compilation in DaVinci Resolve (or another NLE).

The app reduces the manual discovery/recording work; post-processing remains external.

## Core workflow

1. **Ingest locally:** watch/scan CS2's replays folder and configured folders; fingerprint and archive demos because Valve replays expire.
2. **Parse once:** extract raw facts per demo, then lazily compute heavier analysis passes; keep raw facts separate from derived signals/candidates.
3. **Surface moments:** detect individual epic moments (flick headshots, first-bullet kills, wallbangs, smoke kills, no-scopes, etc.) and sequences (fast multikills, clutches, retakes, trades) independently — not just multikill count.
4. **Rank for the group:** roster by SteamID64, configurable scoring/weights, evidence/confidence shown; manual approval stays with the friend.
5. **Record and hand off:** select/queue candidates, record clips with HLAE/CS2 + ffmpeg, keep a clip library and export a local manifest for DaVinci.

See [`highlight-pipeline.md`](highlight-pipeline.md), [`review-workflow.md`](review-workflow.md) and [`replay-and-maps.md`](replay-and-maps.md).

## Scope (initial)

- Local demo library/ingestion and archive (manual CS2 download is fine).
- Parse-once raw facts + recomputable derived signals/candidates (existing `store.js` file cache; no SQLite rewrite initially).
- Roster/config by SteamID64; configurable highlight scoring and local feedback (good / not interesting / missed).
- Individual moment candidates + sequence/clip suggestions; multiple candidates per round.
- Review UI in the existing Electron app: match list, match review, candidate queue with evidence/timestamps, 2D radar replay, optional aim/integrity context.
- Clip selection/queue, HLAE/CS2 + ffmpeg recording, clip library, local DaVinci handoff manifest.
- Keep the existing Rust parser initially behind a normalized adapter; rebuild from a later pinned checkout later.
- Keep 2D radar replay; extend maps via radar asset extraction rather than per-map replay code.

## Non-goals (initial)

- Skins/trading/investments/inventory/storage units.
- CS.Money / CSFloat / Skinport / FACEIT / marketplace scraping and Steam storage-unit login.
- Automatic Steam GC/Community match discovery/downloading (local manual download is the workflow; removal to confirm).
- Training drills, scenarios, lineup library, bot brains, GSI training server.
- Public gallery hosting / share codes / catbox/qu.ax publishing.
- HLTV pro stats / broad pro analytics.
- Standalone 3D Rust replay (Dust II-only WIP) unless it becomes central; current preference is remove/defer.
- Built-in video editing/NLE features; final edit is in DaVinci.
- Backwards compatibility with upstream data/settings/share codes.
- Web/Docker-hosted UI now (investigation only, ADR-0008).

## Architecture implications

- Keep the parse-once/raw-facts cache (`src/lib/demo.js`, `store.js`, `parseWorker.js`) and add candidate/derived layers on top; scoring changes must not re-parse demos (ADR-0010).
- Evolve `highlights.js` from "one highlight per round" into moment/sequence candidates + optional round grouping; reuse `killMoves.js`, `aim.js`, `integrity.js`, `deaths.js` facts (ADR-0011).
- Keep the parser behind an adapter seam; keep Rust NAPI initially, no Go rewrite or standalone executable unless justified (ADR-0006).
- `src/main.js` and `src/renderer/app.js` are monoliths with a huge IPC surface; split around domain modules (demos/library, review, candidates, recording, settings).
- Recording remains Windows-specific (HLAE/CS2/ffmpeg); review/parsing should stay headless-friendly for Linux dev/testing.
- Data model can be reset freely; no schema versioning/migration burden.

## Resolved from earlier planning

- Friend uses Windows desktop and DaVinci Resolve; post-processing is external.
- Local demos are the primary ingestion path; Steam download/login are likely removals.
- 2D radar replay is the review replay; 3D viewer is deferred/removal candidate.
- Existing Rust parser is kept initially; Go/demoinfocs and SQLite are not adopted now.
- Multiple moments per round must be reviewable; manual approval remains.

## Open questions

- Final product/display name and rebranding details (ADR-0001).
- Final removal confirmation for Steam download/login, inventory/investments, training, gallery/sharing, HLTV, 3D viewer (ADR-0004/0013).
- Exact roster/scoring config schema, default weights/thresholds, and feedback UI.
- Archive folder UX and whether clips are recorded only on the friend's PC or also pre-generated by the developer.
- Local manifest format and whether DaVinci EDL/FCPXML export is worth adding.
- Whether a later web/LAN review page is useful; not part of initial scope.
