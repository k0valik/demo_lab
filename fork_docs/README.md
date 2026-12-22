# fork_docs — k0valik/demo_lab fork documentation

This folder records the fork plan, decisions and working notes. It is intentionally lightweight: short docs, short ADRs, no corporate process.

## Start here

- [`TODO.md`](TODO.md) — ordered, checkable work list.
- [`product-direction.md`](product-direction.md) — the new focus: demo review and highlight generation for friendlies, with DaVinci Resolve as the external editor.
- [`highlight-pipeline.md`](highlight-pipeline.md) — raw facts → derived signals → moment/sequence candidates → clip segments, scoring/roster/feedback design.
- [`review-workflow.md`](review-workflow.md) — end-to-end friend workflow: local ingestion/archive, review UI, clip queue, DaVinci handoff.
- [`replay-and-maps.md`](replay-and-maps.md) — 2D radar replay/map coverage, 3D viewer decision, geometry/visibility caveats.
- [`architecture.md`](architecture.md) — brief map of the current codebase and runtime architecture.
- [`rebranding.md`](rebranding.md) — detaching from upstream and k0valik naming.
- [`dependencies.md`](dependencies.md) — scanner findings, versions to bump, Dependabot/Renovate policy.
- [`remove-list.md`](remove-list.md) — confirmed removals and candidates for stripping.
- [`development-policy.md`](development-policy.md) — rapid iteration, breaking changes accepted, no compatibility burden.
- [`tooling.md`](tooling.md) — pnpm, Dependabot, oxlint/oxfmt, lint-staged hooks, CI workflow.
- **Version pinning:** exact versions everywhere, no ranges; HLAE pinned by exact release + SHA-256 (ADR-0009).
- [`demoparser.md`](demoparser.md) — parser integration strategy, pinning and rebuild plan.
- [`ci-validation.md`](ci-validation.md) — Windows validation, GitHub Actions, Docker/CI options.
- [`web-exposure.md`](web-exposure.md) — investigation: can the app become an HTTPS page hosted in Docker? (deferred)

## ADRs

- [`adr/0001-fork-detachment-and-rebranding.md`](adr/0001-fork-detachment-and-rebranding.md) — accepted
- [`adr/0002-development-posture.md`](adr/0002-development-posture.md) — accepted: no backwards compatibility; derived data is disposable
- [`adr/0003-dependency-updates.md`](adr/0003-dependency-updates.md) — accepted: Dependabot
- [`adr/0004-strip-upstream-features.md`](adr/0004-strip-upstream-features.md) — proposed, needs final confirmation
- [`adr/0005-product-direction.md`](adr/0005-product-direction.md) — accepted direction
- [`adr/0006-demoparser-rebuild.md`](adr/0006-demoparser-rebuild.md) — accepted: keep Rust NAPI + adapter seam; rebuild plan proposed
- [`adr/0007-ci-windows-validation.md`](adr/0007-ci-windows-validation.md) — accepted: pnpm/oxlint CI baseline implemented
- [`adr/0008-web-exposure.md`](adr/0008-web-exposure.md) — investigation only, deferred
- [`adr/0009-version-pinning.md`](adr/0009-version-pinning.md) — accepted: exact pins everywhere, including HLAE
- [`adr/0010-analysis-pipeline-and-data-model.md`](adr/0010-analysis-pipeline-and-data-model.md) — accepted direction: recomputation-first pipeline
- [`adr/0011-highlight-candidates-and-ranking.md`](adr/0011-highlight-candidates-and-ranking.md) — accepted direction; scoring details open
- [`adr/0012-2d-replay-and-map-strategy.md`](adr/0012-2d-replay-and-map-strategy.md) — proposed: keep 2D radar replay, defer/remove 3D viewer
- [`adr/0013-local-demo-ingestion-and-archive.md`](adr/0013-local-demo-ingestion-and-archive.md) — proposed: local-first ingestion/archive; Steam download/login removal to confirm
- [`adr/0014-davinci-handoff-and-export.md`](adr/0014-davinci-handoff-and-export.md) — accepted direction: clips + metadata for DaVinci

## Status snapshot (2026-12-22)

- Upstream baseline: `0e860b4` (Ze-Chr0ME/demo_lab WIP commit).
- Static vetting: no malware or credential exfiltration found in repo source. The two repo-vet `SIG-*` findings are false positives. Dependency CVEs and the upstream auto-updater are the real follow-ups.
- Version policy: exact pins only; no ranges, no `latest`. HLAE gets an exact version + SHA-256.
- Bootstrap baseline: pnpm lockfile + 7-day release-age policy, Dependabot, oxlint/oxfmt, lint-staged pre-commit hook, Windows/Linux CI, CodeQL, Dependency Review, clean `pnpm audit`. See [`tooling.md`](tooling.md).
- Scope/design baseline: highlight pipeline, review workflow and 2D replay/map docs plus ADR-0010–0014 are written. No product/app features have been stripped or implemented yet; dependency overrides remain until feature removal.
