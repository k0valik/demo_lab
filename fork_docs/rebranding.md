# Rebranding and upstream detachment

Goal: make this clearly `k0valik`'s fork and remove the ability for upstream releases to replace or drive it. Do **not** blindly rename upstream docs/history; rename functional identity and links.

## Decisions / direction

- Namespace/owner: **k0valik**.
- Repo remains `k0valik/demo_lab` (fork of `Ze-Chr0ME/demo_lab`).
- Add a short fork note to `README.md`: fork of `Ze-Chr0ME/demo_lab`, maintained by `k0valik`, detached from upstream, no upstream support/compatibility; upstream feature docs remain as historical reference until rewritten.
- **Must fix:** auto-updater currently targets upstream `Ze-Chr0ME/demo_lab`. Point at `k0valik/demo_lab` or disable before any packaged build.
- Final app display name is **TBD** (keep `CS2 DemoLab`/`DemoLab` or use a k0valik-branded name; decide before touching package/build identity).

## Functional targets

### Package / build identity (`package.json`, `pnpm-lock.yaml`)

- `name`: `cs2-demolab` → proposed `k0valik-demolab` (or final name)
- `author`: `Ze-Chr0ME` → `k0valik`
- `repository`: `github:Ze-Chr0ME/demo_lab` → `github:k0valik/demo_lab`
- `build.appId`: `com.demolab.cs2` → proposed `com.k0valik.demolab`
- `build.productName`, `nsis.shortcutName`, `nsis.artifactName`, `scripts/release.js` title: follow final display name
- `pnpm-lock.yaml` root name/version should follow.

### Auto-update / release (mandatory)

- `src/lib/updater.js`: comment, `REPO = 'Ze-Chr0ME/demo_lab'`, User-Agent `cs2-demolab`.
- `scripts/release.js`: comment, `REPO` import from updater, release title; retire/rework for CI/tag-driven releases (ADR-0018) instead of local working-tree publishes.
- `src/main.js`: update IPC handlers, `will-quit` auto-install, `shell:github` URL.
- Decide whether to keep self-update at all. Given few users, disabling it is simpler and avoids supply-chain/upstream coupling; if kept, verify release asset digest and point only at `k0valik/demo_lab`. Current preference: disable/remove.
- Planned release path: Windows GitHub Actions workflow on `v*` tags builds the installer on GitHub runners and attests artifacts with GitHub OIDC build provenance; publish GitHub Release on `k0valik/demo_lab` (ADR-0018, [`packaging-release.md`](packaging-release.md)). Final display name/appId/artifact names must be settled before the first release.

### Runtime naming / paths

- `src/main.js`: `userData` path `cs2-demolab`, old `cs2-clipmaker` migration block, `demolab.log`, window title, app user model ID `com.demolab.cs2`, temp folder prefixes (`demolab-*`), `TRAINING_DEMO` regex.
- `src/renderer/index.html` title; renderer theme id `demolab` (can stay if harmless).
- `src/lib/library.js`: `demolab-library.json` / legacy `clipmaker-library.json` rename check.
- `src/lib/settings.js`: theme id/default; no need to migrate old settings (no backwards compatibility).
- `src/lib/hltv.js`, `src/lib/hlae.js`, `src/lib/geometry.js`, `src/lib/updater.js`: `User-Agent` strings.
- `Start DemoLab.bat` / `Start 3D Replay.bat`: optional rename to match final product name.
- `%APPDATA%\cs2-demolab` → optionally new folder name. Because no backwards compatibility, old data can be abandoned; do not add migration code unless the user wants to preserve their own test data.

### URLs / docs

- `docs/share/index.html`, `docs/index.html`, `src/lib/gallery.js`: GitHub Pages and raw radar URLs currently point at `ze-chr0me.github.io/demo_lab` and `raw.githubusercontent.com/Ze-Chr0ME/demo_lab`. Gallery/sharing remains as an inherited feature; update functional links/URLs when rebranding, without redesigning it.
- `README.md` release/download links point upstream; replace with fork links or remove until a fork release exists.
- `README.md` mention of `%APPDATA%\cs2-demoLab` etc. can be updated when paths change.
- `docs/` screenshots/feature docs can stay upstream-named for now (per user), except where they would mislead about downloads/updates/support.

## Non-goals

- Do not rename every historical comment, test string or docs mention of upstream.
- Do not keep old userData/output path compatibility.
- Do not keep upstream auto-update “just in case”.
