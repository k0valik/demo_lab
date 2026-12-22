# Demoparser rebuild and pinning

Status: proposed (ADR-0006). Current state: `vendor/demoparser2/demoparser2.win32-x64-msvc.node` is a prebuilt native addon loaded into the Electron main process.

## Current setup

- `src/lib/parser.js` prefers `vendor/demoparser2/demoparser2.win32-x64-msvc.node`, falls back to npm `@laihoe/demoparser2` (currently `0.42.0`). `DEMOLAB_PARSER=npm` forces npm.
- `vendor/demoparser2/BASE_COMMIT` = `dd71c09b32fb7ada7597bd83390a2ec3d3cd3812`; README says `LaihoE/demoparser` `dd71c09` + `rush-fixes.patch` (Rush serializer version lookup + 32-bit `qangle_precise`).
- `parser.js` header comment is stale (`45ca85a`); README/BASE_COMMIT are the accurate ones.
- Vetting: binary imports only standard Win32/CRT/bcrypt/advapi/ntdll APIs, exports only `napi_register_module_v1`, no network/process/registry APIs or suspicious URLs/commands; looks like a normal Rust N-API build. Still an unverified prebuilt binary — replace it.

## Plan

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

## Open questions

- Which upstream commit/version is needed for the current CS2 build at implementation time?
- Do we need Rush support? If not, the patch surface shrinks.
- Do we ship the `.node` binary or build it in Windows CI?
