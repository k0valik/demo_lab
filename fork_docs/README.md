# fork_docs — k0valik/demo_lab fork documentation

This folder records the fork plan, decisions and working notes. It is intentionally lightweight: short docs, short ADRs, no corporate process.

## Start here

- [`TODO.md`](TODO.md) — ordered, checkable work list.
- [`architecture.md`](architecture.md) — brief map of the current codebase and runtime architecture.
- [`rebranding.md`](rebranding.md) — detaching from upstream and k0valik naming.
- [`dependencies.md`](dependencies.md) — scanner findings, versions to bump, Dependabot/Renovate policy.
- [`remove-list.md`](remove-list.md) — confirmed removals and candidates for stripping.
- [`product-direction.md`](product-direction.md) — the new focus: demo review and highlight generation for friendlies.
- [`development-policy.md`](development-policy.md) — rapid iteration, breaking changes accepted, no compatibility burden.
- [`tooling.md`](tooling.md) — pnpm, Dependabot, oxlint/oxfmt, lint-staged hooks, CI workflow.
- **Version pinning:** exact versions everywhere, no ranges; HLAE pinned by exact release + SHA-256 (ADR-0009).
- [`demoparser.md`](demoparser.md) — replacing/recompiling the vendored parser.
- [`ci-validation.md`](ci-validation.md) — Windows validation, GitHub Actions, Docker/CI options.
- [`web-exposure.md`](web-exposure.md) — investigation: can the app become an HTTPS page hosted in Docker?

## ADRs

- [`adr/0001-fork-detachment-and-rebranding.md`](adr/0001-fork-detachment-and-rebranding.md) — accepted
- [`adr/0002-development-posture.md`](adr/0002-development-posture.md) — accepted
- [`adr/0003-dependency-updates.md`](adr/0003-dependency-updates.md) — accepted: Dependabot
- [`adr/0004-strip-upstream-features.md`](adr/0004-strip-upstream-features.md) — proposed, needs confirmation
- [`adr/0005-product-direction.md`](adr/0005-product-direction.md) — accepted direction
- [`adr/0006-demoparser-rebuild.md`](adr/0006-demoparser-rebuild.md) — proposed
- [`adr/0007-ci-windows-validation.md`](adr/0007-ci-windows-validation.md) — proposed
- [`adr/0008-web-exposure.md`](adr/0008-web-exposure.md) — investigation only
- [`adr/0009-version-pinning.md`](adr/0009-version-pinning.md) — accepted: exact pins everywhere, including HLAE

## Status snapshot (2026-12-22)

- Upstream baseline: `0e860b4` (Ze-Chr0ME/demo_lab WIP commit).
- Static vetting: no malware or credential exfiltration found in repo source. The two repo-vet `SIG-*` findings are false positives. Dependency CVEs and the upstream auto-updater are the real follow-ups.
- Version policy: exact pins only; no ranges, no `latest`. HLAE gets an exact version + SHA-256.
- Bootstrap baseline: pnpm lockfile + 7-day release-age policy, Dependabot, oxlint/oxfmt, lint-staged pre-commit hook, and a Windows/Linux CI workflow are in place. See [`tooling.md`](tooling.md).
- No product/app features have been changed yet; dependency CVEs remain for Dependabot/feature removal.
