# ADR-0009: Exact version pinning everywhere

- **Status:** accepted
- **Date:** 2026-12-22

## Context

We do not want to maintain version ranges or chase floating updates. Floating ranges (`^`, `~`, `latest`) make builds non-reproducible and let unexpected minor/patch changes enter between installs. This applies to app dependencies, toolchain pieces, external tools like HLAE, and CI.

## Decision

Pin exact versions for everything:

- **pnpm/npm:** exact versions in `package.json` (no `^`, `~`, `*`, `>=`, `latest`); `pnpm-lock.yaml` committed with integrity hashes; `pnpm-workspace.yaml` enforces a 7-day `minimumReleaseAge`; exact `overrides` where needed. `electron`, `@laihoe/demoparser2`, `koffi`, `unbzip2-stream`, etc. are exact pins.
- **Rust:** exact `=x.y.z` for direct crates in `Cargo.toml`; `Cargo.lock` committed; build with `--locked`; pin toolchain version.
- **HLAE:** pin an exact HLAE release version and archive SHA-256. Do **not** follow `releases/latest`, auto-install newer HLAE, or size-check-only downloads. Updating HLAE is an explicit version bump + checksum update.
- **Demoparser:** exact upstream commit + patch; record built binary SHA-256; keep the existing Rust NAPI parser behind a normalized adapter for now (ADR-0006).
- **GitHub Actions:** pin actions by full commit SHA; pin Node/tool versions explicitly in workflows.
- **Docker images:** pin by digest if/when used.
- **ffmpeg/other external binaries:** record exact version/checksum in release metadata where feasible; bundled ffmpeg should be reproducible.
- **Build/release tooling:** exact-pin `electron-builder`, Node/pnpm and SHA-pin release/attestation actions; build release artifacts from the tagged repo checkout on GitHub Windows runners; use GitHub OIDC build provenance/attestations (ADR-0018).
- **Map geometry assets:** record the awpy-data release/hash when downloaded; do not silently accept unverified archives.

Automated update tools (Dependabot, ADR-0003) may open PRs, but they must update the exact pin and pass CI. No ranges are reintroduced by update automation. Dependabot's `cooldown.default-days: 7` matches the lockfile release-age policy.

## Consequences

- Reproducible builds; upgrades are explicit, reviewable diffs.
- Slightly more frequent pin-bump commits, handled by automation.
- HLAE updates become manual/explicit; app cannot silently pick up a new release.
- Some transitive dependencies still resolve via lockfile ranges from upstream packages; the lockfile is the exact pin and must be committed/refreshed intentionally.

## See also

- [`../dependencies.md`](../dependencies.md)
- [`0003-dependency-updates.md`](0003-dependency-updates.md)
