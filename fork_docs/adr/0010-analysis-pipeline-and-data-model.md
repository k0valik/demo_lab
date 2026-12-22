# ADR-0010: Recomputation-first analysis pipeline and data model

- **Status:** accepted direction (implementation details open)
- **Date:** 2026-12-22

## Context

The fork needs to review 8–15 friendly demos at a time and keep improving which moments it surfaces. Parsing every demo again whenever a heuristic, threshold or score changes would make iteration slow and discourage experimentation.

The existing code already has the right base: `demo.js` stores raw extracted facts in content-addressed `demo-data/` files, `store.js` keeps derived caches separate, and extra passes (`moves`, `aim`, `integrity`, `rounds`, `track`, `meta`) are built lazily and version-stamped. A ChatGPT suggestion to introduce SQLite or replace the Rust parser with Go was considered, but neither is needed for this single-user local workload right now.

## Decision

Keep four distinct layers:

1. **Raw demo facts** — one parser pass per demo (`core`: map, players, rounds, kills; `events`: damage, shots, flashes, grenades, bomb) plus lazy extra passes for heavier facts. Stored under the demo's content id; never overwritten with finished scores.
2. **Derived gameplay signals** — per-kill, per-round and per-player metrics computed from raw facts (flick sweep, crosshair placement, bullet index, reaction estimate, time to damage, clutch context, etc.). Thresholds and scoring rules are applied at analysis/read time where possible.
3. **Highlight candidates** — moment and sequence records built from those signals (ADR-0011).
4. **Clip segments / recording jobs** — padded tick windows derived from selected candidates and passed to the recorder (ADR-0014).

Other decisions:

- **Parse each demo once.** New heuristics and scoring changes must work from cached facts without re-reading the `.dem` unless the raw facts themselves changed.
- **Keep the existing file-based cache initially.** `demo-data/` JSON plus the binary track file is sufficient for a few friends and a few hundred demos. Do not add SQLite now; revisit only if querying/reporting outgrows the cache.
- **Keep a parser adapter boundary** (ADR-0006). Analysis code consumes normalized facts, not raw parser query shapes; one extraction request should return all facts needed for a pass, not spawn a parser process per query.
- **Store ticks and demo time.** Candidates and clip suggestions carry round, server tick and seconds (derived from tickrate); do not assume 64 tick.
- **Estimates carry evidence and confidence.** Line-of-sight, reaction and time-to-damage are estimates (see ADR-0012), not facts about what a human noticed.
- **No migrations.** Cache/pass versions exist to invalidate stale data; changing a shape means bumping/deleting the cache, not migrating it (ADR-0002).

## Consequences

- Heuristics and ranking can be iterated quickly against the same parsed demos.
- Cache data can grow, but it is local and disposable; deleting `demo-data/` is always safe.
- Candidate/scoring data shapes will change freely; there is no compatibility burden.
- The existing `store.js`/`parseWorker.js` architecture stays, with the candidate layer added on top rather than a rewrite.

## See also

- [`../highlight-pipeline.md`](../highlight-pipeline.md)
- [`0011-highlight-candidates-and-ranking.md`](0011-highlight-candidates-and-ranking.md)
- [`0006-demoparser-rebuild.md`](0006-demoparser-rebuild.md)
