# ADR-0004: Removal scope — CS.Money, FACEIT and upstream updater

- **Status:** accepted — scope clarified by ADR-0015
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — limited removal scope; inherited features remain

## Context

The fork keeps the app in a centralized "my Counter-Strike 2" shape. Steam storage-unit login, inventory/investments, user comparison, match downloads, training/scenarios, gallery/sharing, HLTV comparison, the 3D viewer and other upstream features are useful or harmless and should remain.

The user does not use CS.Money or FACEIT. The upstream auto-updater must still not target `Ze-Chr0ME/demo_lab` for security/fork-detachment reasons.

## Decision

Confirmed removals:

- **CS.Money integration** — `src/lib/csmoneyHistory.js`, CS.Money path in `siteCapture.js`/investments UI, main/preload IPC, settings, tests.
- **FACEIT integration** — `src/lib/faceit.js`, FACEIT downloader source/notifications/room opening, main/preload/settings/renderer references.
- **Upstream auto-updater** — disable/remove it (preferred), or repoint only to `k0valik/demo_lab` with exact-pinned/hashed releases. Never leave `Ze-Chr0ME/demo_lab` in packaged builds.

Retained inherited features (freeze; see ADR-0015):

- Steam storage-unit login and Steam GC/Community match discovery/downloading.
- Inventory/investments/marketplaces other than CS.Money, and user comparison/profile features.
- Training/scenarios/utility lineups/GSI/bot brains.
- Gallery/sharing/short links.
- HLTV/pro comparison.
- Standalone Rust 3D viewer and themes/theme art.
- Standard 2D radar replay, parser/analysis pipeline, HLAE/recorder/ffmpeg, clip library, settings.

Removal rules: prune module + tests + main IPC + preload + renderer + settings + download/capture paths together; do not strip unrelated inherited features. Keep Steam dependencies/overrides since Steam login/inventory/download remain.

## Consequences

- Much smaller removal diff than a demo-only strip; useful features remain.
- CS.Money/FACEIT code paths and their network/capture references disappear.
- Inherited features are not active development targets; fix only breakage caused by core work or security issues.
- Auto-updater no longer couples friend builds to upstream.

## See also

- [`../remove-list.md`](../remove-list.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
- [`0013-local-demo-ingestion-and-archive.md`](0013-local-demo-ingestion-and-archive.md)
