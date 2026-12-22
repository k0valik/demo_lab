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
  → app scans local folders, fingerprints, archives
  → parse once + lazy analysis passes
  → derived signals + moment/sequence candidates for ALL tracked roster players
  → friend reviews ranked team-wide queue (filters, evidence, replay/timestamp)
  → friend selects and queues clips
  → HLAE/CS2 + ffmpeg records clips
  → clip library + local manifest
  → DaVinci Resolve final edit
```

## Ingestion and archive

- Local `.dem` files are the primary input: CS2's `game/csgo/replays` folder plus user-configured folders.
- Manual download through CS2 is acceptable; automatic Steam GC/Community match downloading and Steam storage-unit login remain available as inherited features (ADR-0013/0015).
- Keep an archive folder/copy step so demos survive Valve replay expiry and can be re-parsed/re-recorded. Content fingerprinting avoids re-parsing copied/renamed demos.
- Show parse status/failures in the library; a CS2 update can break parsing until the pinned parser is rebuilt (ADR-0006).
- No hidden uploads or credential collection; demo review/analysis stays local-first. Retained Steam/marketplace features stay explicit and local.

## Review UI (in the existing Electron app)

Existing pages already cover much of this: Overview/matches, match review/scoreboard, rounds/economy, 2D Replay, Aim, Integrity, and Highlights & clips. The fork should reshape these around the friend workflow rather than add a separate tool.

1. **Match library**
   - Recent local/archived demos, map/date/result, tracked roster players present, parse status; summaries reflect roster highlights, not only the logged-in user.
   - Roster filter for the regular group; all players remain available for context.
2. **Match review**
   - Scoreboard/stats, round timeline, kills/deaths, 2D radar replay; aim/integrity views optional for deeper inspection.
   - Jump from any candidate to the round/tick in 2D replay or open in CS2 through HLAE.
3. **Moments / highlight queue**
   - Cross-match, **team-wide** list of moment and sequence candidates for all tracked roster players (not just the logged-in/selected player), sortable by score/date/player/tag; filters for roster players, maps, tags, confidence, not-yet-clipped. The current single-player `state.who`/`highlights:all` behavior needs rework per ADR-0016.
   - Candidate detail: match/map, round, player + team/side, weapon/victims, tags, metrics/evidence, confidence, explanation, tick + demo time, suggested clip window.
   - Actions: select/queue, mark `keep` / `maybe` / `skip` / `duplicate` / `bad_detection` (plus `missed` for unproposed moments), inspect in replay/CS2.
   - A round can show multiple candidates; optional grouped round/sequence clip remains available.
4. **Recording queue and clip library**
   - Queue groups jobs by demo; supports multiple players' clips in one run; shows progress/cancel; output folder and clip library list.
   - Finished clips retain metadata linking back to candidate/demo/round/tick/player and export to a local manifest.

## Manual approval and scope

- Automated detection should maximize useful recall and explain itself; the friend decides what is actually good.
- Recording happens only for selected/queued candidates (manual approval).
- The app does not become a video editor: final cutting, color, audio, music, titles and pacing happen in DaVinci.
- Optional existing clip/montage/export helpers can stay if they help; inherited gallery/sharing/short-link features remain available as-is and are not expanded as part of the core workflow.

## DaVinci handoff

- Recorded clips go to a local output folder with deterministic, readable names.
- Export a manifest (JSON or CSV initially) containing clip path, demo/match id, map, date, player SteamID64/name, round, tick/demo time, tags, score/evidence summary, clip in/out and duration.
- Optional later: EDL/FCPXML/XML export if it saves manual timeline assembly. No cloud/account dependency.
- Sharing with the group can remain local folder sync initially; hosted review page is a later investigation (ADR-0008), not a dependency.

## MVP vs later

**MVP:** local folders + archive, parse-once cache, tracked roster by SteamID64, team-wide generation for all tracked players in each demo, individual moment candidates + sequences, review queue with evidence/timestamps and player filters, manual selection, multi-player recording queue, clip library + local manifest for DaVinci. Inherited Steam/login/inventory/comparison features remain available untouched.

**Later:** feedback-driven tuning, richer aim/utility/team signals, optional web/LAN review, optional NLE timeline export, map/geometry refinements.

## Open questions

- Final app/display name and rebranding (ADR-0001).
- Final CS.Money/FACEIT removal diff (keep Steam login/download, inventory/investments, comparison and other inherited features; ADR-0004/0015).
- How the tracked roster is selected per demo/session (default whole roster vs subset) and whether non-roster players' candidates should ever be shown.
- Archive folder UX and whether importing copies or references originals by default.
- Exact manifest schema and whether DaVinci import via EDL/FCPXML is needed.
- Whether recording happens only on the friend's PC or the developer also pre-generates clips.
- How clips are shared with the group (local folder sync vs a later hosted page).
