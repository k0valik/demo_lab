# ADR-0001: Fork detachment and k0valik rebranding

- **Status:** accepted
- **Date:** 2026-12-22

## Context

`demo_lab` is a fork of `Ze-Chr0ME/demo_lab` (baseline `0e860b4`). Upstream is not maintained for our purposes, and the fork will diverge heavily. The current app still points its auto-updater, release script and some GitHub/Pages links at upstream. Leaving the updater pointed at `Ze-Chr0ME/demo_lab` would let upstream releases replace the fork or pull unwanted code.

## Decision

- Detach from upstream; namespace/brand is **k0valik** (`k0valik/demo_lab`).
- Add a short fork note to `README.md`: fork of `Ze-Chr0ME/demo_lab`, maintained by k0valik, detached, no upstream compatibility/support.
- Do not blindly rename historical docs/comments; update functional identity and links.
- The auto-updater must **not** target upstream. Either remove it or point it at `k0valik/demo_lab`; disabling it is preferred for a few friends.
- Update package/build identity, release script, GitHub links and userData/output naming as needed. Final display name is still TBD; `DemoLab` remains the working name.
- No migration/backwards-compatibility work for old upstream data or paths.

## Consequences

- Friend builds can never silently update from upstream.
- Some upstream docs/screenshots may still mention upstream names until rewritten; that is acceptable.
- Rebranding touches `package.json`, `pnpm-lock.yaml`, `src/main.js`, `src/lib/updater.js`, `scripts/release.js`, `README.md`, and gallery/docs URLs only if that feature remains.

## See also

- [`../rebranding.md`](../rebranding.md)
- [`../review-workflow.md`](../review-workflow.md)
- [`../packaging-release.md`](../packaging-release.md)
- [`0018-windows-build-release-oidc.md`](0018-windows-build-release-oidc.md)
