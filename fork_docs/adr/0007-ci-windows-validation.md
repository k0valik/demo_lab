# ADR-0007: CI and Windows validation

- **Status:** accepted — baseline implemented
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — reflect pnpm/oxlint CI baseline

## Context

Development happens on Linux; the friend runs Windows 10/11 and this machine has CS2 installed under Windows. The app uses a Windows native parser addon, Windows paths, and HLAE/CS2/ffmpeg for recording. Real-life validation must run under Windows (the actual build is Windows-oriented for the friend); static-first work is default until then (ADR-0017). We need reliable validation without overbuilding CI.

## Decision

- GitHub Actions CI (`.github/workflows/ci.yml`) runs on `ubuntu-latest` and `windows-latest` with exact-pinned Node `22.12.0`, `pnpm install --frozen-lockfile`, then `pnpm run check` (oxlint + oxfmt check + 182 `node:test` tests).
- Separate blocking `pnpm audit --audit-level high` job; Dependabot manages updates; CodeQL and Dependency Review are configured for the public repo.
- Pin actions by full commit SHA and toolchain versions (ADR-0009).
- Windows validation path: user supplies real CS2 demos in gitignored `/demos/`; a Windows Docker image/container (or Windows host) can parse them and inspect normalized output. Linux cannot run Windows containers; a Windows host/runner with Windows containers enabled is required.
- Full app/Steam/HLAE/recording validation uses the Windows host with CS2/Steam installed; a minimal Windows container may not cover Steam/HLAE/GPU. Keep parse/analysis container checks separate from host recording smoke tests.
- Recording via HLAE/CS2 remains a manual Windows smoke test, not CI-automatable for now. Real Steam login, real-demo and HLAE/CS2 validation are deferred during the static-first phase (ADR-0017), but the Windows Docker/demo-corpus path is the planned first runtime validation step.
- Updated 2026-12-25: the Rust 3D replay viewer (`replay/`) is unfrozen/first-party intended work; add Linux and Windows Cargo CI (fmt/check/test/build) while runtime GPU/CS2-asset checks remain opt-in.
- When the parser rebuild lands, validate the pinned parser build on Windows CI or a documented Windows build step.
- Tagged release builds, GitHub OIDC verified-build attestations and release artifacts are covered by ADR-0018.

## Consequences

- Windows and Linux test signal is available from the first push; installer build is planned in tagged release CI (ADR-0018), while HLAE/Steam/recording smoke tests remain manual on the Windows host.
- CI stays small and fast.
- First CI/CodeQL/Dependabot runs after pushing still need checking and any CI-only fixes.
- Demo corpus files stay gitignored and uncommitted; Windows Docker/host validation consumes them locally.

## See also

- [`../ci-validation.md`](../ci-validation.md)
- [`../tooling.md`](../tooling.md)
- [`../references.md`](../references.md)
- [`0009-version-pinning.md`](0009-version-pinning.md)
- [`0017-static-first-validation.md`](0017-static-first-validation.md)
- [`0018-windows-build-release-oidc.md`](0018-windows-build-release-oidc.md)
