# References and prior art

Status: living research log for static-first development (ADR-0017). Real-life validation with the actual Steam user / CS2 / HLAE / real demos is delayed for now.

## How to use this log

Record sources consulted and findings that affect the fork:

- **Known CS2 / Half-Life wikis** — engine/game semantics, entities, events, map/overview metadata, weapon/utility behavior.
- **Known CS2 repositories** — parser implementations, analysis heuristics, demo tooling, map/radar extraction.
- **`LaihoE/demoparser` upstream** — clone locally at an exact commit and study source/tests/patch behavior; record commit + any patch.
- **Prior-art repositories** brought by the user — record URL/path, commit, license, what was borrowed and why.
- **Existing `Ze-Chr0ME/demo_lab` baseline** — current behavior, tests and implementation details (baseline `0e860b4`).

Keep local clones outside the tracked repo (or ignored). Do not copy code blindly; note provenance/license. Never record credentials/tokens here.

## Log

| Date       | Source                                                       | Version / commit                                                | Used for                                                       | Findings / confidence                                                                           |
| ---------- | ------------------------------------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 2026-12-22 | `Ze-Chr0ME/demo_lab` baseline                                | `0e860b4`                                                       | Current parser/analysis/cache/highlight/recording architecture | Verified from local source/tests; see `architecture.md`                                         |
| 2026-12-22 | `LaihoE/demoparser`                                          | `dd71c09b32fb7ada7597bd83390a2ec3d3cd3812` + `rush-fixes.patch` | Vendored parser source base; rebuild target                    | Verified from `vendor/demoparser2/BASE_COMMIT`/patch; upstream source study pending local clone |
| 2026-12-22 | `src/renderer/radar/maps.json` + `scripts/extract-radars.js` | Baseline `0e860b4`                                              | 2D radar map coverage and extraction                           | 18 map entries verified locally; real-demo alignment validation pending                         |

Add rows as references/prior-art repos are reviewed.

## Static validation checklist

- [ ] Cross-check event/property names and semantics against CS2/Half-Life wiki or upstream source.
- [ ] Read upstream implementation/tests for any borrowed algorithm or parser behavior.
- [ ] Add/adjust a unit test or fixture where possible; run `pnpm check`.
- [ ] Label behavior as verified (source/test) vs inferred (needs runtime validation).
- [ ] Record commit/version/date and license/provenance for prior-art repos.
- [ ] Never ask for, inspect, print or log real Steam credentials/tokens.

## Deferred runtime validation backlog

- Real Steam login / storage-unit flow with the `steam-appticket 2.0.1` override.
- Real friendly demo parsing/analysis on the friend's CS2 build and map pool.
- HLAE/CS2 + ffmpeg recording and clip output on Windows.
- DaVinci handoff manifest workflow with real clips.

## Open questions

- Which prior-art repos will be brought in, and what exact pieces (algorithms, data, UI patterns) are useful?
- Which CS2/Half-Life wiki pages and upstream CS2 repos are authoritative for demo format/entity semantics?
- Which upstream `LaihoE/demoparser` commit should be used for the local clone/rebuild?
