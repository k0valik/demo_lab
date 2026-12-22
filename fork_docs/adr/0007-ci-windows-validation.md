# ADR-0007: CI and Windows validation

- **Status:** proposed
- **Date:** 2026-12-22

## Context

Development happens on Linux; the friend runs Windows 10/11. The app uses a Windows native parser addon, `koffi`, Windows paths and HLAE/CS2/ffmpeg. We need reliable validation without overbuilding CI.

## Decision

- Start with a GitHub Actions `windows-latest` job: exact-pinned Node, `npm ci`, unit tests, dependency/security check; optionally build the Windows installer later.
- Add an `npm test` script for the existing `node:test` suite.
- Pin actions by commit SHA and toolchain versions (ADR-0009).
- Treat Windows Docker containers as optional: Linux cannot run Windows containers; only revisit if a clean Windows container build is actually needed.
- Recording via HLAE/CS2 remains a manual Windows smoke test, not CI-automatable for now.
- Add Rust checks only if `replay/` is kept.

## Consequences

- We get Windows signal early without needing Windows dev machines.
- CI stays small and fast.
- Installer build/signing/HLAE smoke tests are separate manual steps.

## See also

- [`../ci-validation.md`](../ci-validation.md)
