# Product direction — centralized CS2 app focused on demo intelligence

Status: accepted direction (ADR-0005), updated per ADR-0015. The app remains a centralized "my Counter-Strike 2" tool; active development concentrates on the demo creation/parsing/demo-intelligence pipeline.

## Goal

A local Windows "my CS2" app for the friend group that keeps the useful upstream features (Steam storage login, inventory/investments, user comparison, match downloads, etc.) while focusing fork development on turning friendly CS2 demos into ranked, explainable highlight candidates and clips for **all tracked players in the team (3–5 players)**, not only the logged-in user.

The friend:

1. Plays competitive matches with a 3–5 stack and records demos.
2. Downloads the `.dem` files in CS2 after games (or copies them into a local folder).
3. Gets 8–15 demos per session; manually taking notes and watching every round is the bottleneck.
4. Reviews ranked, explained highlight candidates for the whole tracked roster instead of sifting every round.
5. Selects/queues moments, lets the app record clips via HLAE/CS2 + ffmpeg.
6. Finishes the fragmovie/compilation in DaVinci Resolve (or another NLE).

The app reduces the manual discovery/recording work; post-processing remains external. Inherited upstream features remain available but are not active development targets.

## Active development focus

1. **Local demo ingestion:** watch/scan CS2's replays folder and configured folders; fingerprinting avoids duplicate parsing. Steam GC/Community download remains as an inherited feature; local folders are the friend-workflow path. A local archive workflow is out of scope — users manage/delete/archive demos externally.
2. **Parse once:** extract raw facts per demo, then lazily compute heavier analysis passes; keep raw facts separate from derived signals/candidates.
3. **Demo intelligence / moments:** detect individual epic moments (flick headshots, first-bullet kills, wallbangs, smoke kills, no-scopes, etc.) and sequences (fast multikills, clutches, retakes, trades) independently — not just multikill count — for every tracked roster player in the demo.
4. **Team-wide ranking for the group:** tracked roster by SteamID64 separate from the logged-in account; generate candidates for all tracked players present in a match; configurable scoring/weights, evidence/confidence shown; manual approval stays with the friend.
5. **Review, record and hand off:** team-wide review queue in the existing Electron app (filterable by player/team), 2D radar replay/optional aim context, select/queue clips for multiple players, record with HLAE/CS2 + ffmpeg, keep clip library and export an editor-oriented local handoff manifest.

See [`highlight-pipeline.md`](highlight-pipeline.md), [`review-workflow.md`](review-workflow.md) and [`replay-and-maps.md`](replay-and-maps.md).

## Removal scope

Only:

- CS.Money integration (not used).
- FACEIT integration (not used).
- Upstream auto-updater detachment: disable/remove or repoint only to `k0valik/demo_lab` (never leave it targeting upstream).

## Inherited features — keep as-is (freeze)

Do not strip and do not iterate on these unless they block the demo pipeline or have a security issue:

- Steam storage-unit login, inventory/investments/marketplaces other than CS.Money, user comparison/profile.
- Steam GC/Community match discovery/downloading.
- Training drills/scenarios/utility lineups/GSI/bot brains.
- Public gallery/sharing/short links.
- HLTV/pro comparison.
- Standalone 3D Rust viewer and themes/theme art.
- Existing settings/library/output handling.

## Non-goals (active development)

- No active iteration/redesign of inherited upstream features.
- Built-in video editing/NLE features; final edit is in DaVinci.
- Backwards compatibility with upstream data/settings/share codes.
- Web/Docker-hosted UI now (investigation only, ADR-0008).
- Rewriting the parser in Go/`demoinfocs` or migrating storage to SQLite now.
- Hidden network calls, credential exfiltration or upstream auto-updates.

## Architecture implications

- Keep the parse-once/raw-facts cache (`src/lib/demo.js`, `store.js`, `parseWorker.js`) and add candidate/derived layers on top; scoring changes must not re-parse demos (ADR-0010).
- Candidate/ranker path is now the app's canonical highlight path (`highlightCandidates.js`, `highlightRanking.js`, `highlightAnalysis.js`); legacy single-player `buildHighlights` is removed. Candidate pools cover all participants from cached raw facts (`moves`, `snapshots`, events) and rank per selected stack at read time (ADR-0011).
- Highlight orchestration is team-wide via per-match saved stack selection (`match-stacks.json`, participant picker in Highlight studio, Party size estimate suggestion) with single-player default fallback; `analysis`, match page, recording jobs and clip metadata use candidate views/IDs (ADR-0016).
- Keep the parser behind an adapter seam; keep Rust NAPI initially, no Go rewrite or standalone executable unless justified (ADR-0006).
- `src/main.js` and `src/renderer/app.js` are monoliths with a huge IPC surface; split around demo domains without stripping retained features.
- Recording remains Windows-specific (HLAE/CS2/ffmpeg); review/parsing should stay headless-friendly for Linux dev/testing.
- Data model can be reset freely; no schema versioning/migration burden.
- Steam stack dependencies/overrides remain; real Steam login/storage flow still needs a manual smoke test.

## Resolved from earlier planning

- App stays centralized "my CS2"; Steam login/inventory/user comparison are useful and remain.
- Removal scope is CS.Money + FACEIT (+ upstream auto-updater detachment), not broad feature stripping.
- Friend uses Windows desktop and DaVinci Resolve; post-processing is external.
- Local demo folders are the friend-workflow path; users manage/archive demos externally; Steam download remains available.
- 2D radar replay remains the map-independent review replay; the 3D replay viewer (`replay/`, vendored from `origin/feat/linux-3d-replay`) is **unfrozen/first-party intended work** and the primitive base for 3D replay/preview integration.
- Existing Rust parser is kept initially; Go/demoinfocs and SQLite are not adopted now.
- Highlights are for all tracked team players (3–5 roster), not only the logged-in user; tracked roster is separate from `settings.steamId`/login.
- Multiple moments per round must be reviewable; manual approval remains.
- Active development: demo creation/parsing/demo intelligence; inherited features are not iterated.

## Open questions

- Final product/display name and rebranding details (ADR-0001).
- Exact CS.Money/FACEIT removal diff and any shared capture/download cleanup.
- Configurable scoring weights/thresholds and feedback UI: deferred until real review feedback is available; current scoring is considered useful, and per-match saved stack selection is implemented (participants picker + Party size estimate suggestion), while whether a separate global roster/default list is useful remains open.
- Whether clips are recorded only on the friend's PC or also pre-generated by the developer.
- Editor handoff manifest format/details and whether NLE EDL/FCPXML export is worth adding later.
- Whether a later web/LAN review page is useful; not part of initial scope.
