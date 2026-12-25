# Review workflow and clip handoff

Status: intended end-to-end workflow for the fork. See ADR-0005, ADR-0011, ADR-0013, ADR-0014 and ADR-0016.

## Person and constraints

- Friend group plays competitive CS2 as a 3–5 stack; the friend records demos and makes funny compilations/fragmovies.
- A session produces roughly 8–15 demos. Manually taking notes and watching every round is the bottleneck.
- Friend is on Windows 10/11; development is on Linux. The app is Electron/Windows-first; recording uses HLAE/CS2 + ffmpeg.
- The friend downloads demos in CS2 after games (`Watch → Your Matches`) and finishes videos in DaVinci Resolve (or another NLE). Post-processing is external.

## End-to-end flow

```text
Play match(es)
  → record/download .dem in CS2
  → demo lands in CS2 replays folder (or configured local folder)
  → app scans local folders, fingerprints
  → parse once + lazy analysis passes
  → derived signals + moment/sequence candidates for ALL tracked roster players
  → friend reviews ranked team-wide queue (filters, evidence, replay/timestamp)
  → friend selects and queues clips
  → HLAE/CS2 + ffmpeg records clips
  → clip library + local manifest
  → DaVinci Resolve final edit
```

## Ingestion

- Local `.dem` files are the primary input: CS2's `game/csgo/replays` folder plus user-configured folders.
- Manual download through CS2 is acceptable; automatic Steam GC/Community match downloading and Steam storage-unit login remain available as inherited features (ADR-0013/0015).
- A local demo archive workflow is **out of scope**: users delete/archive/manage their demos externally (including external demo-manager tools); the app only scans configured local folders. Content fingerprinting avoids re-parsing copied/renamed demos.
- Show parse status/failures in the library; a CS2 update can break parsing until the pinned parser is rebuilt (ADR-0006).
- No hidden uploads or credential collection; demo review/analysis stays local-first. Retained Steam/marketplace features stay explicit and local.

## Review UI (in the existing Electron app)

Existing pages already cover much of this: Overview/matches, match review/scoreboard, rounds/economy, 2D Replay, Aim, Integrity, and Highlights & clips. The fork should reshape these around the friend workflow rather than add a separate tool.

1. **Match library**
   - Recent local demos, map/date/result, tracked roster players present, parse status; summaries reflect roster highlights, not only the logged-in user.
   - Roster filter for the regular group; all players remain available for context.
2. **Match review**
   - Scoreboard/stats, round timeline, kills/deaths, 2D radar replay; aim/integrity views optional for deeper inspection.
   - Jump from any candidate to the round/tick in 2D replay or open in CS2 through HLAE.
3. **Moments / highlight queue**
   - Cross-match, **team-wide** candidate queue: every parsed match has a saved per-match stack selection (defaulting to the single logged-in/selected player when unset), chosen through the match participant picker in Highlight studio; the Party size heuristic offers a one-click suggested stack. Candidates are ranked from one shared pool per demo; filters cover map, side, tags, weapons, rating, not-yet-clipped. Matches with no candidate for the selected stack still appear so the stack picker stays reachable.
   - Candidate detail: match/map, round, player + team/side, weapon/victims, tags, evidence reasons, confidence, candidate summary, tick + demo time, suggested clip window. The match page Highlights & clips tab shows the same candidate views for the selected point-of-view player.
   - Implemented actions: select/queue, open match, inspect candidate evidence/reasons; recording jobs carry candidate IDs and clip windows. Local-pool comparison cards appear on the match stats view and Compare page; timing/snap/aim-lock review flags appear in the same ranked/dispersed highlight cards (amber background, evidence chips, Replay jump) and flow through queue/recording/export. See [`community-baseline.md`](community-baseline.md). Deferred until review access: local `keep` / `maybe` / `skip` / `duplicate` / `bad_detection` feedback (and calibration). Open: direct jump-to-replay/CS2 from a candidate.
   - A round can show multiple candidates; clip duplicate matching uses candidate IDs, not round/player.
4. **Recording queue and clip library**
   - Queue groups jobs by demo; supports multiple players' clips in one run; shows progress/cancel; output folder and clip library list.
   - Finished clips retain metadata linking back to candidate/demo/round/tick/player and export to a local manifest.

## Manual approval and scope

- Automated detection should maximize useful recall and explain itself; the friend decides what is actually good.
- Recording happens only for selected/queued candidates (manual approval).
- The app does not become a video editor: final cutting, color, audio, music, titles and pacing happen in DaVinci.
- Optional existing clip/montage/export helpers can stay if they help; inherited gallery/sharing/short-link features remain available as-is and are not expanded as part of the core workflow.

## Editor handoff

- Recorded clips go to a local output folder with deterministic, readable names.
- Export an **editor-oriented handoff manifest** (implemented 2026-12-25) from the Clips page **Export editor handoff** action or `node scripts/export-editor-handoff.js`: four local files in a chosen folder (`editor-handoff.md`, self-contained `editor-handoff.html`, `editor-handoff.json` schema v1, `editor-handoff.csv`). It covers batches of ~20–50 clips with an executive overview, acts/suggested order/grouping (opener/build-up/climax/closer/chaos/wildcard; by match/map/player/weapon/sequence), per-clip cards (path/deterministic suggested name/duration/map/date/player/team/round/tick/demo time/score/confidence/lane/reasons/evidence/tags/kills/weapons/timeline/slow-mo markers/preset/camera/look/warnings/fallbacks/unknowns), duplicate/overlap flags and cut/trim/focus notes. Missing metadata degrades to explicit unknowns; no cloud or NLE dependency. See [`editor-handoff.md`](editor-handoff.md).
- Optional later: EDL/FCPXML/XML export if it saves manual timeline assembly. No cloud/account dependency.
- Sharing with the group can remain local folder sync initially; hosted review page is a later investigation (ADR-0008), not a dependency.

## MVP vs later

**MVP:** local folder scanning, parse-once cache, tracked roster by SteamID64, team-wide generation for all tracked players in each demo, individual moment candidates + sequences, review queue with evidence/timestamps and player filters, manual selection, multi-player recording queue, clip library + editor-oriented handoff manifest. Inherited Steam/login/inventory/comparison features remain available untouched.

**Later / deferred:** feedback-driven tuning once review access is available, richer aim/utility/team signals, optional web/LAN review, optional NLE timeline export, map/geometry refinements.

## Open questions

- Final app/display name and rebranding (ADR-0001).
- Final CS.Money/FACEIT removal diff (keep Steam login/download, inventory/investments, comparison and other inherited features; ADR-0004/0015).
- Per-match saved stack selection is implemented (participant picker + Party size estimate suggestion, default single-player fallback); whether a separate global roster/default list is useful remains open.
- Editor handoff schema v1 is implemented; whether NLE import via EDL/FCPXML is worth adding later remains open.
- Whether recording happens only on the friend's PC or the developer also pre-generates clips.
- How clips are shared with the group (local folder sync vs a later hosted page).
