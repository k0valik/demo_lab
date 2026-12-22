# ADR-0006: Rebuild the demo parser from a later pinned checkout

- **Status:** proposed
- **Date:** 2026-12-22

## Context

The app ships a prebuilt native addon `vendor/demoparser2/demoparser2.win32-x64-msvc.node` built from `LaihoE/demoparser` `dd71c09` + `rush-fixes.patch`. Vetting found no malicious indicators in the binary, but it is still an unverified prebuilt binary in the main process and the scanner skipped `vendor/`. Upstream parser updates are needed for newer CS2 demos.

## Decision

- Replace the vendored binary with a reproducible build from a **later exact pinned** `LaihoE/demoparser` commit.
- Keep the patch (or reduce it if Rush support is dropped) with the exact base commit recorded.
- Pin Rust toolchain and exact dependency versions; record the built `.node` SHA-256.
- Decide whether to commit the binary or build it in Windows CI/packaging; if committed, verify hash.
- Simplify/remove the npm-vs-vendored fallback once the pinned build is reliable.

## Consequences

- Parser upgrades become explicit, auditable rebuilds.
- Need a Windows build environment/CI and a small demo test corpus.
- Linux dev can use a Linux parser build for parser tests; Windows target still needs the win32 addon.

## See also

- [`../demoparser.md`](../demoparser.md)
