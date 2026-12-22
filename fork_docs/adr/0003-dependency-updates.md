# ADR-0003: Automated dependency updates

- **Status:** accepted — Dependabot chosen
- **Date:** 2026-12-22

## Context

The repo-vet scan found known vulnerabilities in transitive npm dependencies (`adm-zip`, nested `protobufjs 6.11.6`, `electron`, `undici`, `semver`) and unmaintained Rust crates (info only). The user has both Dependabot and Renovate available. Manual tracking will rot; automated update PRs plus CI validation are the intended workflow.

## Decision

- Use **Dependabot** (native GitHub, no token/app, supports pnpm lockfiles). Do not also run Renovate on the same repo.
- `.github/dependabot.yml` covers npm, Cargo (`/replay`) and GitHub Actions; weekly schedule, `versioning-strategy: increase`, `cooldown.default-days: 7` to match the 7-day release-age policy.
- Dependabot PRs update **exact pins** only (see ADR-0009), and CI must validate before merge.
- CI includes a blocking `pnpm audit --audit-level high` job; current baseline is clean after `electron 44.9.1` and exact overrides in `pnpm-workspace.yaml`.
- Immediate fixes from the scan:
  - Pin `electron` >= 44.9.1 and refresh lockfile for `undici` >= 7.30.1, `semver` >= 7.8.6.
  - Keep Steam storage-unit login, inventory/investments, user comparison and Steam GC/Community match downloading (ADR-0013/0015), so keep the Steam stack (`steam-session`, `steam-user`, `globaloffensive`, `koffi`, `unbzip2-stream`) and the exact overrides (`adm-zip 0.6.1`, `protobufjs 7.6.6`, `steam-appticket 2.0.1`). Real Steam login/storage flow still needs a manual smoke test with the `steam-appticket` override.
- Re-scan after major changes.

## Consequences

- Update PR noise is accepted as long as CI is fast and useful.
- Exact pinning means every bump is an explicit version change, not a floating range.
- Removal scope is CS.Money/FACEIT plus upstream auto-updater detachment (ADR-0004/0015); the Steam dependency stack and overrides stay while Steam login/inventory/download remain.

## See also

- [`../dependencies.md`](../dependencies.md)
- [`0009-version-pinning.md`](0009-version-pinning.md)
