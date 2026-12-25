# ADR-0012: Keep 2D radar replay; leave 3D viewer out of active development

- **Status:** accepted direction — 2D replay stays; 3D viewer not an active target
- **Date:** 2026-12-22
- **Updated:** 2026-12-25 — 3D replay viewer unfrozen/first-party intended work: `origin/feat/linux-3d-replay` merged into the long-standing feature branch (branch retained); intended primitive base for first-party 3D replay/preview, with Linux+Windows Cargo CI and packaging validation to follow.
- **Updated:** 2026-12-22 — inherited 3D viewer retained but not iterated (ADR-0015)

## Context

The app has two replay systems:

1. **Standard 2D radar replay** in the Electron renderer. It uses bundled radar images and `src/renderer/radar/maps.json` (currently 18 map entries, including lower-floor and Rush room images). `scripts/extract-radars.js` regenerates radar textures and overview coordinates/scales from the local CS2 VPK via Source2Viewer-CLI. Adding a map is mostly asset/metadata work, not new replay code.
2. **Standalone 3D Rust viewer** under `replay/`, currently Dust II-specific, WIP/noncompiling per upstream commit message, with a separate `Start 3D Replay.bat` and packaging hook.

The friend's review workflow needs reliable match review and clip selection; 2D replay plus aim/visibility context is enough to inspect moments. The 3D viewer is a large separate maintenance surface and is not part of the active demo-intelligence work.

## Decision

- **Keep the standard 2D radar replay** as the review replay and treat it as map-independent. Extend map coverage by running `scripts/extract-radars.js` on a CS2 install and verifying metadata/alignment against real demos; do not build per-map replay logic.
- **3D replay is now unfrozen/first-party intended work (2026-12-25).** Keep the vendored `replay/` viewer (merged from `origin/feat/linux-3d-replay`, branch retained), `replay3d.js`, launchers and packaging hook; maintain and extend it as the primitive base for first-party 3D replay/preview integration. Make it buildable and tested in Linux and Windows Cargo CI; multi-map/data-extraction work follows. Do not remove it.
- **Visibility and aim estimates stay caveated.** `geometry.js`/`sight.js` use static map collision meshes from awpy-data; they do not model smokes, moving doors or bullet penetration. Without a mesh, radar spotting is a fallback. Reaction, time-to-damage and flick metrics are estimates with confidence, not ground truth.
- **Geometry downloads stay explicit and cached.** The app downloads a geometry archive on demand (checksum verified when the manifest provides one). Future hardening should pin/record the exact geometry release/hash; offline review should fall back gracefully.

## Consequences

- 2D replay remains useful across the friend group's map pool with low marginal effort per map.
- 3D replay becomes active first-party work: keep its Cargo dependencies pinned/audited and validate builds/tests on Linux and Windows CI; runtime GPU/CS2 asset replay validation remains environment-dependent.
- Visibility-based metrics remain estimates and should be labeled as such in the review UI.
- Map coverage still needs validation against the actual friendly demo corpus (especially any map missing from `maps.json`).

## See also

- [`../replay-and-maps.md`](../replay-and-maps.md)
- [`0015-active-development-focus.md`](0015-active-development-focus.md)
