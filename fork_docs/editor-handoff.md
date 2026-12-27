# Editor handoff manifest (local edit sheet + JSON/CSV)

Status: implemented 2026-12-25 (schema `demolab.editor-handoff` v1). Local-only; no cloud, account or NLE-specific dependency. See ADR-0014 and [`review-workflow.md`](review-workflow.md).

## Why

A fragmovie batch is roughly 20–50 recorded clips. Filenames alone don't say which clip opens the edit, which one peaks it, where the kills land, or whether two recordings are duplicates. The handoff is a **production edit sheet / shot list plus structured data**: it turns the clip library into at-a-glance signals for an editor working in DaVinci Resolve, After Effects, Vegas or any other NLE.

Facts (paths, timings, kills, tags, score, reasons, preset/camera, warnings) are kept separate from editorial suggestions (acts, order, notes). Missing metadata is shown as an explicit unknown, never invented.

## Export

### In the app

Clips page → **Export editor handoff** (EN: `Export editor handoff`, HU: `Szerkesztői átadás exportálása`) → choose a folder. The main process writes the four bundle files into the chosen folder and shows a localized result dialog with **Open folder**. The action exports all recorded clip entries (`kind: "clip"`); montages/shared clips are ignored. It does not upload anything or require a specific editor.

Implementation: `src/renderer/editor-handoff.js` (UI action/result dialog) → `preload.js` `exportEditorHandoff` → `main.js` `clips:exportHandoff` → `src/lib/editorHandoffWriter.js` → pure `src/lib/editorHandoff.js`.

### CLI

```bash
# from a clip output folder (reads <folder>/demolab-library.json)
node scripts/export-editor-handoff.js --out /path/to/handoff --output-dir /path/to/CS2\ Clips

# explicit library or clip-array file
node scripts/export-editor-handoff.js --out /path/to/handoff --library /path/demolab-library.json
node scripts/export-editor-handoff.js --out /path/to/handoff --clips clips.json --title "Match night"

# options: --clip-id <id> (repeatable), --generated-at <iso>, --dry-run, --json, --help
```

With no input option the CLI reads `DEMOLAB_LIBRARY` or `./demolab-library.json` if present. A `--generated-at` timestamp is only written when supplied (the app supplies the export time; CLI/test exports can stay deterministic).

## Bundle contents

Always four fixed files in the chosen folder:

| File | Purpose |
| --- | --- |
| `editor-handoff.md` | Human-readable edit sheet (overview, acts, order, groups, clip cards, timelines, notes). |
| `editor-handoff.html` | Self-contained, printable HTML edit sheet with inline CSS only; no scripts, network, fonts or external assets. All metadata is HTML-escaped. |
| `editor-handoff.json` | Full machine-readable manifest (`schema: "demolab.editor-handoff"`, `schemaVersion: 1`). |
| `editor-handoff.csv` | One row per clip with key fields for spreadsheets/timeline prep; fields are CSV-escaped and formula-injection-neutralized. |

Markdown/HTML/CSV escape metadata safely; CSV strings starting with `= + - @` get a leading `'` to prevent spreadsheet formula injection. Clip paths are shown as text (no hyperlinks/network fetches); suggested timeline names are sanitized deterministic slugs.

## How an editor uses it

1. Open `editor-handoff.html` (or `.md`) and read the executive overview: clip count, stored runtime, maps, players, matches, suggested acts, quality flags.
2. Build the timeline in the suggested cut order / acts (Opener → Build-up → Climax → Closer, plus Chaos/Wildcards when present). The order is a starting point, not a lock.
3. For each clip card / CSV row, check the suggested timeline name, duration, POV player, map/date/round, score/confidence/lane, reasons, weapons/kill summary, kill/action timeline (clip time, absolute demo time, tick), slow-mo markers, look/camera summary, warnings/fallbacks, duplicate/overlap flags and cut/trim/focus notes.
4. Import or copy the CSV/JSON if a spreadsheet/tooling pass helps; keep clips in the same folder referenced by `file`.
5. Trim lead-ins/tails and place manual accents using the kill timestamps. Preset-applied looks (e.g. slow-mo, kill flash, motion blur) are already baked into recorded clips; the sheet labels them instead of asking to apply them twice.

## JSON schema (v1)

Top level:

- `schema`: `"demolab.editor-handoff"`
- `schemaVersion`: `1`
- `generatedAt`: ISO string or `null`
- `title`: handoff title
- `summary`: `{ clipCount, totalDurationSec, durationLabel, durationKnownCount, durationUnknownCount, averageDurationSec, maps[], players[], matches[], roles[], acts[], warningCount, fallbackCount, unknownMetadataCount, duplicatePairCount, overlapPairCount, slowMoClipCount }`
  - `maps[]`: `{ map, label, count, durationSec, clipIds }`
  - `players[]`: `{ steamid, name, count, durationSec, clipIds }`
  - `matches[]`: `{ demoId, demoFile, map, mapLabel, date, count, durationSec, clipIds }`
  - `roles[]`: `{ role, label, count, durationSec }`
  - `acts[]`: `{ id, role, title, clipCount, durationSec, durationLabel, clipIds }`
- `editPlan`:
  - `suggestedOrder`: clip IDs in suggested cut order
  - `acts[]`: `{ id, role, title, intent, clipCount, clipIds, durationSec, durationLabel, durationComplete }`
  - `groups`: `{ byMatch[], byMap[], byPlayer[], byWeapon[], bySequence[] }`; each group has `{ key, label, clipCount, durationSec, durationLabel, durationComplete, clipIds }`
  - `pacing`: `{ totalDurationSec, durationLabel, durationUnknownCount, averageDurationSec, slowMoClipCount, fastMultikillCount, notes[] }`
  - `duplicates[]` / `overlaps[]`: `{ type, message, clipIds, ...(overlapSec|gapSec) }`
- `clips[]`: clips in suggested cut order; each has:
  - Identity/path: `id`, `candidateId`, `title`, `label`, `file`, `fileName`, `suggestedName`, `sourceIndex`, `suggestedOrder`
  - Timing/window: `durationSec`, `durationLabel`, `tick`, `demoTimeSec`, `tickrate`, `segments[]`, `actionWindow`, `clipWindow`, `clipLimits`
  - Match/player context: `demoId`, `demoFile`, `map`, `mapLabel`, `matchDate` (`YYYY-MM-DD`), `playerName`, `playerSteamid`, `team`, `round`
  - Selection: `score`, `scoreBreakdown`, `confidence`, `primary`, `lane`, `laneSource`, `tags`, `reasons`, `evidence`, `facets`, `role`, `roleLabel`, `roleSignals`, `act`, `actTitle`
  - Kills/weapons: `weapons`, `mainWeapon`, `kills[]` (`{ index, clipTimeSec, tick, demoTimeSec, victim, weapon, headshot, flags }`), `killCount`, `killCountSource`, `killSummary`, `timeline[]` (`kill`/`action_start`/`action_end` events with clip/demo time, tick, detail, slowMo flag), `slowMoMarkers[]`
  - Look/camera: `presetId`, `presetVersion`, `presetEffects`, `presetCamera`, `cameraPlan`, `lookSummary`, `cameraSummary`, `warnings[]`, `fallbacks[]`
  - Editor guidance/quality: `unknowns[]`, `duplicateFlags[]`, `overlapFlags[]`, `editNotes[]`, `atGlance`

`duplicateFlags[]` / `overlapFlags[]` entries carry `type`, `otherId`, `message` (plus `overlapSec`/`gapSec` where relevant). All arrays/objects are plain JSON; no functions, cycles or external references.

### CSV columns

`id, suggested_order, role, act, title, candidate_id, file, file_name, suggested_name, duration_sec, map, map_label, match_date, demo, demo_id, player, steamid, team, round, clip_start_tick, demo_time_sec, confidence, primary, lane, score, tags, weapons, main_weapon, kill_count, kill_summary, kill_timeline, reasons, evidence, facets, score_breakdown, preset_id, preset_version, preset_effects, preset_camera, look_summary, camera_summary, warnings, fallbacks, duplicate_flags, overlap_flags, edit_notes, unknowns, at_a_glance`

## Heuristics and signals (deterministic)

- **Roles** (`role`): `chaos` for chaos/funny/teamkill/suicide/failed-defuse tags; `climax` for ACE, 4K+, fast 3K+, won 2v+ clutch or score ≥ 75; `closer` for closing/round-winning kills or 1v1 won clutch; `opener` for opening kills; `build_up` for ordinary scored/kill clips; `wildcard` for low-confidence/weak/missing-metadata clips. Each clip carries `roleSignals` explaining the inputs.
- **Acts/order**: `Opener → Build-up → Climax → Closer → Chaos → Wildcard`, clips within an act ordered by score desc, kill count desc, then stable ID. Acts report intent and stored runtime.
- **Groups**: by match, map, player, main weapon, and sequence context (match · round · player) for alternate takes.
- **Lane** is stored when available (`scoreBreakdown.primaryLane`/`primary`); otherwise inferred from candidate type/tags and labelled `laneSource`.
- **Duplicate flags**: same non-empty `candidateId` (same demo), same normalized clip path, or same demo/round/player with matching kill timing/signatures.
- **Overlap flags**: same demo and overlapping clip/segment/action windows; clips within the recorder's 3 s seek lead-in; same demo/round/player with no stored timings.
- **Edit notes**: suggested placement, POV/weapon/tag focus, lead-in/tail trim guidance from first/last kill times, short-clip note, slow-mo look vs optional manual slow-mo accent, camera insert/fallback, warnings, duplicate/overlap checks and unknown metadata gaps.
- **Slow-mo markers**: generated only when `presetEffects.slowmo === true`; each stored kill gets a marker at its clip time (source clearly labelled as the preset flag), plus a no-timing note if appropriate.
- **Degradation**: missing map/date/player/round/duration/score/reasons/evidence/confidence/windows/preset/camera plan produce explicit `unknowns[]` entries and “unknown/not stored” text; no values are fabricated. Unknown durations are excluded from runtime totals with an explicit count. Missing kill timing produces “no kill timing stored” guidance.

## Metadata captured by recording finalization

`src/lib/recordingRun.js` `finalizeJob` keeps existing library fields unchanged and additively preserves optional review metadata when present on the highlight view: `segments`, `actionWindow`, `clipLimits`, `tickrate`, `primary`, `reasons`, `evidence`, `confidence`, and `killTimeline` (absolute tick + clip time + flags alongside the existing `kills`). Old/partial library entries still work; the handoff lists what is missing.

## Limits / follow-ups

- No NLE-specific timeline export (EDL/FCPXML/XML) yet; remains optional later (ADR-0014).
- No archive workflow, feedback/calibration, or review mutation; read-only over recorded clips.
- Local validation used the 3 ESL demos through the real parser → candidates → recording job → finalize → handoff pipeline with synthetic part files (no recorded clip library / Windows HLAE recording present locally); see the task handoff notes.
