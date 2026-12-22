# ADR-0004: Strip upstream features out of scope

- **Status:** proposed (confirmed removals + recommended candidates)
- **Date:** 2026-12-22
- **Updated:** 2026-12-22 — scope expanded from the friend workflow conversation

## Context

The fork's direction is demo review + highlight generation for a 3–5 friend stack, with final editing in DaVinci Resolve. Upstream carries inventory/investments, marketplaces, FACEIT, Steam download/storage login, training/scenarios, gallery/sharing, HLTV comparison, a WIP 3D replay and auto-update machinery. Keeping them adds UI, IPC, dependencies, credential/session surfaces and maintenance cost.

The friend manually downloads demos in CS2 after games; local folders + an archive are enough. The standard 2D radar replay is already map-independent and worth keeping; the Dust II-only 3D Rust viewer is not.

## Decision

Confirmed to remove:

- CS.Money integration.
- FACEIT integration.
- Upstream auto-updater (remove or repoint to k0valik; removal preferred).

Recommended removals from the intended workflow (confirm during stripping):

- Inventory/investments/marketplaces and Steam storage-unit login (also removes vulnerable transitive deps).
- Steam GC/Community match discovery/downloading and persistent Steam cookie partitions; local CS2 replays folder + configured folders are the ingestion path (ADR-0013).
- Training/scenarios/utility lineups and GSI/bot-brain writes into CS2.
- Public gallery/sharing/hosting, short links and cloud uploads; keep local clip export only if useful.
- HLTV/pro comparison; keep friend-lobby comparison if useful.
- Rust 3D replay (`replay/`, `replay3d.js`, `Start 3D Replay.bat`, packaging hook); defer/remove per ADR-0012.
- Themes/theme art if not worth the code.

Keep for now:

- Demo parsing/analysis pipeline, normalized parser adapter and parse-once cache.
- Match review views, aim/integrity context, **standard 2D radar replay** and map extraction tooling.
- Highlight detection/candidate model, HLAE/recorder/ffmpeg clip generation, local clip library and DaVinci handoff manifest.
- Basic settings, local folder scanning/archive and output folder handling.

Every removal must prune module + tests + main IPC + preload + renderer + settings + dependencies together.

## Consequences

- Smaller app, fewer deps, less credential/session handling and network surface.
- Some UI/docs/tests will be deleted; no compatibility shims.
- Removing the Steam stack drops `steam-session`, `steam-user`, `globaloffensive`, `koffi`, `unbzip2-stream` and related overrides once shared use is verified.
- Exact removal scope will be finalized in [`../remove-list.md`](../remove-list.md).

## See also

- [`../remove-list.md`](../remove-list.md)
- [`../product-direction.md`](../product-direction.md)
- [`0012-2d-replay-and-map-strategy.md`](0012-2d-replay-and-map-strategy.md)
- [`0013-local-demo-ingestion-and-archive.md`](0013-local-demo-ingestion-and-archive.md)
