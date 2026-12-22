# Pinned HLAE release

HLAE (AdvancedFX) is pinned to **v2.193.2**; the portable archive used by the app is downloaded from the exact GitHub release URL and verified against its size and SHA-256 during `pnpm run dist`:

- Release: `https://github.com/advancedfx/advancedfx/releases/tag/v2.193.2`
- Archive: `https://github.com/advancedfx/advancedfx/releases/download/v2.193.2/hlae_2_193_2.zip`
- Size: 9,137,061 bytes
- SHA-256: `44eec643c4abbe2965b17a0b5e0a9afce5cb77f437b1907a5dd359c021e0dd86`
- License: MIT (`LICENSE`, copied from `advancedfx/advancedfx`)

The Windows installer bundles the verified portable archive under `resources/hlae/`. The app
installs it into its user-data HLAE folder on request and keeps the current pinned behavior for
source runs; it never follows upstream `releases/latest` automatically.

To update: bump `PINNED_RELEASE` in `src/lib/hlae.js` (version, URL, published date, size, SHA-256),
update `tests/hlae-pin.test.js`, and do a new app release.
