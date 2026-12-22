# Demoparser rebuild, pinning and integration

Status: implemented pin + CI build path (ADR-0006). Current state: `vendor/demoparser2/demoparser2.win32-x64-msvc.node` is a native addon loaded into Electron worker threads via `src/lib/parser.js`, rebuilt from pinned upstream in GitHub Actions. Upstream repo: `https://github.com/LaihoE/demoparser`; built binary SHA-256 is in `vendor/demoparser2/SHA256SUM` (`fd33b67503e5712a8bb8d9029179093417f91ed92503ea29ab0437c7d82ea6c7`).

## Current setup

- `src/lib/parser.js` prefers `vendor/demoparser2/demoparser2.win32-x64-msvc.node`, falls back to npm `@laihoe/demoparser2` (currently `0.42.0`). `DEMOLAB_PARSER=npm` forces npm.
- `vendor/demoparser2/BASE_COMMIT` = `857808f32a57e5d4b3ecc9e2ff3fa308cfdc3a17` (latest `main` on 2026-12-22; 14 commits after `v0.42.2`/`dd71c09`). `rush-fixes.patch` was removed; Rush support is explicitly not a parser target, and latest upstream already contains the `fixed8` encoder fix.
- `.github/workflows/parser.yml` checks out that exact upstream commit on `windows-latest`, verifies it against `BASE_COMMIT`, builds with pinned Rust `1.100.1`, smoke-tests exports, records the built SHA-256 in `vendor/demoparser2/SHA256SUM`, and uploads the addon artifact. Build scripts `src/csgoproto/build.rs` and `src/parser/build.rs` are stubbed to avoid protoc/network and use upstream's committed generated tables; the committed vendored binary is checked against `SHA256SUM` in tests.
- Vetting: binary imports only standard Win32/CRT/bcrypt/advapi/ntdll APIs, exports only `napi_register_module_v1`, no network/process/registry APIs or suspicious URLs/commands; looks like a normal Rust N-API build. Still an unverified prebuilt binary — replace it.
- The parser is a Rust crate + NAPI binding (`LaihoE/demoparser`), not a Go/JS parser. A ChatGPT suggestion to switch to `demoinfocs-golang` v6 was considered; it is **not** being adopted now.

## Decision: keep Rust NAPI initially, add an adapter seam

- Keep the existing Rust NAPI parser (`@laihoe/demoparser2`/vendored `.node`) for the initial fork. Do not rewrite parsing in Go or build a standalone Rust executable now.
- Introduce a parser abstraction/normalized schema before changing parser internals. Adapters (native NAPI now; optional executable later) must return the same normalized facts so `demo.js`/analysis code is parser-agnostic.
- One extraction request per pass should return all facts needed; do not spawn a parser process per query. Existing worker modes (`default`, `moves`, `integrity`, `track`, `rounds`, `meta`) stay the model.
- Consider a standalone parser executable only if crash isolation, memory control, process boundary or performance needs justify it later; it is not a current requirement.

## Static-first source study

Real Steam/app/CS2 validation is delayed (ADR-0017). Clone `https://github.com/LaihoE/demoparser` locally at an exact commit (outside tracked repo or gitignored `/upstream/`) and work against its source/tests/patch behavior; record the commit and findings in [`references.md`](references.md). Keep local clones outside the tracked repo and do not vendor unverified changes. Verify parser property/event names against CS2/Half-Life wikis and known CS2 repos; label behavior not exercised on real demos as unverified. When runtime validation starts, parse user-provided demos from gitignored `/demos/` under Windows (Windows host or Windows Docker image) and inspect normalized output.

1. Pick a later `LaihoE/demoparser` commit that supports current CS2 demos (done: `857808f`).
2. Keep the exact base commit in `vendor/demoparser2/BASE_COMMIT`; no patch is needed for the non-Rush target.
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
- Rush support is dropped; the parser patch surface is gone.
- The `.node` binary is built in Windows CI and its SHA-256 is pinned in `vendor/demoparser2/SHA256SUM`.
- What exact normalized schema/adapter interface should `parser/` expose? Keep it thin and shaped around existing `demo.js` needs first.
