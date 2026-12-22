# Demoparser rebuild, pinning and integration

Status: proposed (ADR-0006). Current state: `vendor/demoparser2/demoparser2.win32-x64-msvc.node` is a prebuilt native addon loaded into Electron worker threads via `src/lib/parser.js`. Upstream repo: `https://github.com/LaihoE/demoparser`.

## Current setup

- `src/lib/parser.js` prefers `vendor/demoparser2/demoparser2.win32-x64-msvc.node`, falls back to npm `@laihoe/demoparser2` (currently `0.42.0`). `DEMOLAB_PARSER=npm` forces npm.
- `vendor/demoparser2/BASE_COMMIT` = `dd71c09b32fb7ada7597bd83390a2ec3d3cd3812`; README says `LaihoE/demoparser` `dd71c09` + `rush-fixes.patch` (Rush serializer version lookup + 32-bit `qangle_precise`; the patch also includes CS2 14197 fixed8 encoder handling).
- `parser.js` header comment is stale (`45ca85a`); README/BASE_COMMIT are the accurate ones. Fix the comment when touching parser code.
- Vetting: binary imports only standard Win32/CRT/bcrypt/advapi/ntdll APIs, exports only `napi_register_module_v1`, no network/process/registry APIs or suspicious URLs/commands; looks like a normal Rust N-API build. Still an unverified prebuilt binary — replace it.
- The parser is a Rust crate + NAPI binding (`LaihoE/demoparser`), not a Go/JS parser. A ChatGPT suggestion to switch to `demoinfocs-golang` v6 was considered; it is **not** being adopted now.

## Decision: keep Rust NAPI initially, add an adapter seam

- Keep the existing Rust NAPI parser (`@laihoe/demoparser2`/vendored `.node`) for the initial fork. Do not rewrite parsing in Go or build a standalone Rust executable now.
- Introduce a parser abstraction/normalized schema before changing parser internals. Adapters (native NAPI now; optional executable later) must return the same normalized facts so `demo.js`/analysis code is parser-agnostic.
- One extraction request per pass should return all facts needed; do not spawn a parser process per query. Existing worker modes (`default`, `moves`, `integrity`, `track`, `rounds`, `meta`) stay the model.
- Consider a standalone parser executable only if crash isolation, memory control, process boundary or performance needs justify it later; it is not a current requirement.

## Static-first source study

Real Steam/app/CS2 validation is delayed (ADR-0017). Clone `https://github.com/LaihoE/demoparser` locally at an exact commit (outside tracked repo or gitignored `/upstream/`) and work against its source/tests/patch behavior; record the commit and findings in [`references.md`](references.md). Keep local clones outside the tracked repo and do not vendor unverified changes. Verify parser property/event names against CS2/Half-Life wikis and known CS2 repos; label behavior not exercised on real demos as unverified. When runtime validation starts, parse user-provided demos from gitignored `/demos/` under Windows (Windows host or Windows Docker image) and inspect normalized output.

1. Pick a later `LaihoE/demoparser` commit that supports current CS2 demos (and Rush if still needed).
2. Re-apply/replace `rush-fixes.patch` on that checkout; keep the patch in-tree with exact base commit recorded.
3. Build reproducibly:
   - Rust toolchain version pinned (record in `rust-toolchain.toml` or docs).
   - `src/csgoproto/build.rs` stub if `protoc` not desired; remove `voice` feature if present (per upstream README).
   - Build on Windows (native addon target `win32-x64-msvc`); Linux dev can still run tests with the npm linux binary or a linux build if needed.
4. Pin exact npm `@laihoe/demoparser2` version and exact Rust toolchain; record SHA-256 of the built `.node` in docs/release metadata.
5. Decide whether to keep the vendored binary in git or build it in CI/packaging. If kept, it must match the pinned source/patch and be hash-checked.
6. Remove the `DEMOLAB_PARSER`/vendored-vs-npm fallback complexity if no longer useful; tests should run against the pinned parser.
7. Validate against a small corpus of friendly demos (including any Rush maps if kept).

## Consequences

- Parser upgrades become explicit, auditable rebuilds.
- The analysis engine stays stable while the parser integration can later move behind a process boundary.
- Linux dev can use a Linux parser build for parser tests; Windows target still needs the win32 addon.
- No Go/`demoinfocs` or SQLite migration burden now; the existing raw-facts/cache pipeline is preserved (ADR-0010).

## Open questions

- Which upstream commit/version is needed for the current CS2 build at implementation time?
- Do we need Rush support? If not, the patch surface shrinks.
- Do we ship the `.node` binary or build it in Windows CI?
- What exact normalized schema/adapter interface should `parser/` expose? Keep it thin and shaped around existing `demo.js` needs first.
