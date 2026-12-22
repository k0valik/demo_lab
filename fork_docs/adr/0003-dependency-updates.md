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
  - Remove Steam storage-unit login and Steam GC/Community match downloading (ADR-0013) to drop `steam-user`/`globaloffensive`/`steam-session`/`koffi`/`unbzip2-stream` and the `adm-zip` + nested `protobufjs 6.11.6` findings; keep the exact overrides only while those dependencies remain.
- Re-scan after major changes.

## Consequences

- Update PR noise is accepted as long as CI is fast and useful.
- Exact pinning means every bump is an explicit version change, not a floating range.
- Removing the Steam stack should let the `adm-zip`/`protobufjs`/`steam-appticket` overrides disappear; verify shared usage before deleting.

## See also

- [`../dependencies.md`](../dependencies.md)
- [`0009-version-pinning.md`](0009-version-pinning.md)
