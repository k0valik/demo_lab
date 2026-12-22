# ADR-0004: Strip upstream features out of scope

- **Status:** proposed (confirmed removals + candidates)
- **Date:** 2026-12-22

## Context

The fork's direction is demo review + highlight generation for friendly games. Upstream carries inventory/investments, marketplaces, FACEIT, training/scenarios, gallery/sharing, HLTV comparison, a WIP 3D replay and auto-update machinery. Keeping them adds UI, IPC, dependencies, attack surface and maintenance cost.

## Decision

Confirmed to remove:

- CS.Money integration.
- FACEIT integration.
- Upstream auto-updater (remove or repoint to k0valik).

Candidates to confirm and remove where not needed:

- Inventory/investments/marketplaces and Steam storage-unit login (also removes vulnerable transitive deps).
- Training/scenarios/utility lineups and GSI/bot-brain writes into CS2.
- Public gallery/sharing/hosting and short links.
- HLTV/pro comparison.
- Rust 3D replay (upstream WIP, noncompiling).
- Themes/theme art if not worth the code.

Keep for now: demo parsing/analysis, match review views, highlight detection, HLAE/recorder/ffmpeg clip generation, basic settings/library/output.

Every removal must prune module + tests + main IPC + preload + renderer + settings + dependencies together.

## Consequences

- Smaller app, fewer deps, less credential/session handling.
- Some UI/docs/tests will be deleted; no compatibility shims.
- Exact removal scope will be finalized in [`../remove-list.md`](../remove-list.md).

## See also

- [`../remove-list.md`](../remove-list.md)
- [`../product-direction.md`](../product-direction.md)
