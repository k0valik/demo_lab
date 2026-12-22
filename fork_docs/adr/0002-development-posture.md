# ADR-0002: Development posture — no backwards compatibility

- **Status:** accepted
- **Date:** 2026-12-22

## Context

The fork serves a small friend group and will change quickly. Maintaining upstream compatibility, settings migrations, schema versions and deprecation paths would slow every iteration for almost no benefit.

## Decision

- No backwards compatibility with upstream or with older fork versions.
- No schema versioning or data migration code. If stored data changes, reset/delete it.
- No upstream lockstep.
- Breaking changes are accepted; no deprecation notices, compatibility shims or feature flags.
- Few users, rapid iteration, delete dead code and unused dependencies immediately.
- Tests protect current behavior and the core pipeline, not old formats.
- Raw demo facts stay separate from derived signals/candidates; derived values and scores must be recomputable from cached facts. Version stamps are allowed for cache invalidation; migration code is not.

## Consequences

- Old demo caches, settings, clip libraries and share codes may stop working at any time.
- Scoring/heuristic changes can invalidate derived/candidate caches freely; demos can be re-analyzed without re-parsing when raw facts are still valid.
- Developers can simplify aggressively and remove legacy code without migration work.
- Docs/ADRs record current intent, not a compatibility promise.

## See also

- [`../development-policy.md`](../development-policy.md)
