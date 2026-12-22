# ADR-0006: Demo parser — keep Rust NAPI initially, rebuild from a pinned checkout

- **Status:** accepted direction (keep Rust NAPI + adapter seam); rebuild plan proposed
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — clarified Rust vs Go/standalone executable strategy

## Context

The app ships a prebuilt native addon `vendor/demoparser2/demoparser2.win32-x64-msvc.node` built from `LaihoE/demoparser` `dd71c09` + `rush-fixes.patch` (with npm `@laihoe/demoparser2` as fallback). Vetting found no malicious indicators in the binary, but it is still an unverified prebuilt binary and the scanner skipped `vendor/`. Upstream parser updates are needed for newer CS2 demos.

The parser is already a Rust crate exposed through N-API; the app integrates it in worker threads. A ChatGPT suggestion to switch to Go (`demoinfocs-golang` v6) and SQLite was considered, but replacing a working Rust parser now adds rewrite risk without solving the current bottleneck (highlight discovery/review). A standalone Rust executable was also considered for process isolation.

## Decision

- **Keep the existing Rust NAPI parser for the initial fork.** Do not switch to Go/`demoinfocs-golang` or build a standalone parser executable now.
- **Add a parser abstraction/normalized schema before changing parser internals.** Adapters (native NAPI now; optional executable later) must produce the same normalized facts for the analysis engine. One extraction request per analysis pass should return all needed facts; do not spawn a parser process per query.
- **Fix the stale header comment** in `src/lib/parser.js` (`45ca85a` → `dd71c09`/`BASE_COMMIT`) when touching parser code.
- **Rebuild from a later exact pinned `LaihoE/demoparser` commit** when needed for current CS2 demos:
  - keep/replace `rush-fixes.patch` with exact base commit recorded (reduce if Rush support is dropped);
  - pin Rust toolchain and exact dependency versions (`Cargo.lock`, `--locked`);
  - record the built `.node` SHA-256;
  - decide whether to commit the binary or build it in Windows CI/packaging; if committed, verify its hash.
- **Consider a standalone parser executable only later** if crash isolation, memory control, process boundary or performance needs justify it. Not a current requirement.
- **Keep the existing parse-once cache** (`demo-data/` raw facts + lazy extra passes); SQLite is not adopted now (ADR-0010).
- Validate against a small corpus of friendly demos (including any Rush maps if kept).

## Consequences

- Parser upgrades become explicit, auditable rebuilds without a parser rewrite detour.
- Analysis code stays decoupled from parser query shapes, leaving a future process boundary open.
- Need a Windows build environment/CI and a demo test corpus.
- Linux dev can use a Linux parser build for parser tests; Windows target still needs the win32 addon.
- A native parser crash can still affect the process until/unless a standalone executable boundary is added.

## See also

- [`../demoparser.md`](../demoparser.md)
- [`0010-analysis-pipeline-and-data-model.md`](0010-analysis-pipeline-and-data-model.md)
- [`0009-version-pinning.md`](0009-version-pinning.md)
