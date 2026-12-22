# ADR-0007: CI and Windows validation

- **Status:** accepted — baseline implemented
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — reflect pnpm/oxlint CI baseline

## Context

Development happens on Linux; the friend runs Windows 10/11. The app uses a Windows native parser addon, Windows paths, and HLAE/CS2/ffmpeg for recording. We need reliable validation without overbuilding CI.

## Decision

- GitHub Actions CI (`.github/workflows/ci.yml`) runs on `ubuntu-latest` and `windows-latest` with exact-pinned Node `22.12.0`, `pnpm install --frozen-lockfile`, then `pnpm run check` (oxlint + oxfmt check + 182 `node:test` tests).
- Separate blocking `pnpm audit --audit-level high` job; Dependabot manages updates; CodeQL and Dependency Review are configured for the public repo.
- Pin actions by full commit SHA and toolchain versions (ADR-0009).
- Treat Windows Docker containers as optional: Linux cannot run Windows containers; only revisit if a clean Windows container build is actually needed.
- Recording via HLAE/CS2 remains a manual Windows smoke test, not CI-automatable for now. Real Steam login, real-demo and HLAE/CS2 validation are deferred during the static-first phase (ADR-0017).
- The Rust 3D viewer is inherited/frozen (ADR-0015); do not add Cargo CI by default unless we start touching it.
- When the parser rebuild lands, validate the pinned parser build on Windows CI or a documented Windows build step.

## Consequences

- Windows and Linux test signal is available from the first push; installer build/signing/HLAE smoke tests remain manual.
- CI stays small and fast.
- First CI/CodeQL/Dependabot runs after pushing still need checking and any CI-only fixes.

## See also

- [`../ci-validation.md`](../ci-validation.md)
- [`../tooling.md`](../tooling.md)
- [`../references.md`](../references.md)
- [`0009-version-pinning.md`](0009-version-pinning.md)
- [`0017-static-first-validation.md`](0017-static-first-validation.md)
