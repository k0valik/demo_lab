# Dependency, release and recording-asset maintenance (authoritative)

Status: **authoritative operational model** as of 2026-12-24. Read this first when doing a DemoLab release, bumping FragLight/demoparser/HLAE/FFmpeg pins, changing packaging, or touching the asset update flow. If code and this document disagree, fix them together; do not silently continue with two update paths.

Related docs: [`packaging-release.md`](packaging-release.md) (release CI/OIDC details), [`dependencies.md`](dependencies.md) (npm/Rust pin + security policy), [`demoparser.md`](demoparser.md) (parser rebuild), [`recording-engine.md`](recording-engine.md) (sidecar contract), [`adr/0020-recording-engine-handoff.md`](adr/0020-recording-engine-handoff.md), [`windows-runtime-validation.md`](windows-runtime-validation.md).

## Product constraint and mental model

- The friend (end user) is **non-technical**. They install/update DemoLab through the normal DemoLab Windows release updater and click obvious in-app **Install/Update** buttons. They do not manage HLAE/FFmpeg/demoparser paths, download archives, or run git commands. Normal Settings UI must not require path overrides; any developer override is hidden/dev-only and must never shadow a managed update silently.
- **DemoLab is the single vetting/approval authority.** We inspect upstream releases, choose exact pins, and publish a DemoLab release that carries the new pins. The friend gets the update via the DemoLab updater/asset UI, not by chasing upstream repos.
- **What we ship in the DemoLab release** is app code plus small, app-coupled/engine build artifacts: Electron/renderer/main JS, FragLight sidecar binary, patched POV hook, helper script (`hud.cjs`), vendored demoparser binaries, helper runtime (Node + parser shim currently), and the **vetted asset manifest** for external binaries.
- **What we download at runtime** is limited to large, independently versioned external recording tools — **HLAE** and **FFmpeg** — and only after an explicit user action (`assets.update` from the Settings/Recording UI / explicit setup prompt). The sidecar owns download/verification/extraction/atomic install; DemoLab owns pins, approval, status UI and effective-path resolution.
- **No hidden network or runtime self-update for engine artifacts**: the sidecar binary, POV hook, helper script/Node, and demoparser never auto-download or update themselves. A new FragLight build/demoparser/hook ships through a new DemoLab release. No git submodule; FragLight stays an exact pinned build input (`vendor/fraglight/PIN.json`) built by CI.
- **No duplicated external pins**: HLAE/FFmpeg vetted target versions/URLs/sizes/SHA-256 live in one DemoLab-owned manifest (`vendor/recording-assets/PIN.json`). The sidecar must not independently query/install floating upstream latest for normal updates; it receives the vetted target from DemoLab and only performs verified mechanics. A maintainer helper script may check upstream for newer candidates, but nothing auto-bumps pins.
- **Reduce installer size**: HLAE and FFmpeg archives are not bundled in the installer in the target state. On first use/Settings, if managed assets are missing or outdated, DemoLab shows a clear pinned install/update action; after install, the next recording run uses those managed paths immediately. Offline behavior is explicit (no silent fallback to stale bundled copies); local dev may use dev caches/PATH but packaged installs use managed assets.

## Dependency layers (authoritative matrix)

| Artifact | Where it lives / who owns it | Pin location | Update channel | Runtime location | Notes |
| --- | --- | --- | --- | --- | --- |
| DemoLab app (Electron, renderer/main/lib/tests) | `demo_lab` repo | `package.json`/lockfile, `vendor/demoparser2/SHA256SUMS`, etc. | Dependabot/pnpm audit, normal release | Installed app | Friend updates via existing DemoLab updater; GitHub OIDC attested installer. |
| FragLight sidecar (`fraglight-engine`) | `k0vaclanker/FragLight` fork (MIT), built in CI from exact commit | `vendor/fraglight/PIN.json` (repo, commit, version, protocol, features, Rust toolchain, target) | FragLight main commit → DemoLab pin bump → Windows CI build/stage/verify → DemoLab release | Bundled `resources/recording-engine/fraglight-engine.exe` | Never runtime self-updated. Sidecar speaks protocol v1 over stdio and owns recording/HLAE/FFmpeg orchestration. `scripts/check-fraglight-contract.js` compares contract basics with the pinned checkout. |
| Patched POV hook (`res/pov/AfxHookSource2.dll` + LICENSE/README/patch) | FragLight repo; staged into DemoLab package | FragLight commit + `assets/PINS.json` POV SHA-256 + DemoLab manifest/staging verify | Same as FragLight sidecar (app release) | Bundled `resources/recording-engine/pov/` | Engine artifact, never downloaded from third parties. Runtime sidecar verifies SHA-256; mismatch warns and falls back `hud:"game"` → `full`. |
| `hud.cjs` helper script | FragLight `scripts/hud.cjs` | `vendor/recording-helper/PIN.json` (`fraglightCommit` + `hudSha256`) | Same as FragLight sidecar / app release | Bundled `resources/recording-helper/scripts/hud.cjs` | LF-normalized hash; bump helper hash explicitly when file changes. Hardcodes 64-tick/1:55 assumptions (documented limitation). |
| Recording helper runtime (Node + parser shim) | DemoLab staging from `vendor/node/PIN.json` + `vendor/demoparser2/SHA256SUMS` | `vendor/node/PIN.json`, `vendor/demoparser2/SHA256SUMS` | DemoLab release | Bundled `resources/recording-helper/` | Optional for `hud:"match"`/`keys`; missing helper warns/falls back. Node is a bundle-size optimization candidate later (e.g. Electron-as-Node/managed download), not an external user-managed asset. |
| Demoparser NAPI binaries | `LaihoE/demoparser` pinned commit + patch, rebuilt in `.github/workflows/parser.yml` | `vendor/demoparser2/SHA256SUMS` + parser pin docs/tests | DemoLab release (parser/data-version compatibility is app-coupled; do not independently runtime-update) | Vendored in app and staged into helper | A CS2 break that requires a new parser is fixed by rebuilding/bumping demoparser + releasing DemoLab. `parseHealth`/`DATA_VERSION` must be checked with the new parser. |
| HLAE (Windows recording injector) | Official `advancedfx/advancedfx` release, vetted by maintainer; **not bundled in target state** | One DemoLab manifest `vendor/recording-assets/PIN.json` (version, official URL, size, SHA-256) | Maintainer checks upstream → bumps manifest pin → DemoLab release; friend clicks Install/Update in DemoLab; sidecar downloads exact pinned URL, verifies size/SHA-256, extracts/validates files, atomically installs | Managed `<userData>/hlae/` | CS2 compatibility updates are frequent; surface pinned update in UI immediately when the release bumps the pin. Sidecar must reject non-official URLs/checksum mismatches and never install an unverified build. |
| FFmpeg (mux/concat/post-process) | Official `FFmpeg-Builds/FFmpeg-Builds` exact release, vetted; **not bundled in target state** | Same DemoLab manifest `vendor/recording-assets/PIN.json` (per-platform URL, size, SHA-256, files/layout metadata) | Rarely bumped by maintainer → DemoLab release; friend clicks Install/Update; sidecar downloads exact pinned archive and installs | Managed `<userData>/ffmpeg/bin/ffmpeg(.exe)` (FFmpeg-Builds layout; legacy flat path detection only as status fallback) | FFmpeg is stable; keep exact pin. No floating latest URL. Sidecar/helper still embed structural layout expectations (required files, `ffmpeg -version` validation, `clipforge_version.txt`). |
| Other pinned assets (map geometry awpy-data, Node, radars, etc.) | DemoLab vendor pins | e.g. `vendor/geometry` / `vendor/node/PIN.json`; see `dependencies.md` | DemoLab release/build-time verified as today | App resources/build caches | Not part of HLAE/FFmpeg runtime asset flow. |

### Curated asset manifest contract (target)

- **Single source of truth:** `vendor/recording-assets/PIN.json` (exact schema documented there and tested). Contains the vetted HLAE and FFmpeg targets: exact `version`, official HTTPS `url`, exact `size`, exact `sha256`, and FFmpeg platform layout/required file metadata as needed. `vendor/ffmpeg/PIN.json` (and HLAE duplicate pin in code) are removed/merged so external asset pins do not live in two repos.
- **Request contract:** DemoLab main resolves/validates the manifest entry and passes the target to sidecar `assets.check` / `assets.update` (for one asset, or `all` via explicit combined target payloads). Sidecar returns status/check/update responses as today plus the target version/hash metadata; no upstream latest network check in normal `assets.check`/`assets.update`. Explicit `assets.status` stays local-only.
- **Sidecar responsibilities:** validate supplied target fields/origin allowlist, check installed version against target, download to temporary sibling, verify exact size/SHA-256 before extraction, validate required files/executable/version, preserve HLAE `ffmpeg/bin` + `ffmpeg.ini`, atomically swap with rollback (`.old`), write `clipforge_version.txt`, emit progress/log events, refuse update while recording/CS2 active (`busy`), keep stdin responsive/abortable, and never touch files outside managed root. Sidecar `assets/PINS.json` keeps only engine-owned pins/layout metadata (notably `pov.sha256` + required-file/layout expectations), not floating external version URLs.
- **DemoLab responsibilities:** manifest validation/tests, UI status (installed vs pinned target; Install/Update/Update all buttons; progress/errors; localized EN/HU), one-time/first-use install prompt when assets are missing, clear record-preflight error if assets missing, re-resolve paths after update, and pass explicit resolved paths in the next `record:start`. Managed paths win; no normal-user override UI. Refuse updates during active recording/CS2 and `busy` errors surface clearly.
- **Maintainer helper:** `scripts/check-recording-assets.js` (or equivalent) queries upstream releases and reports newer HLAE/FFmpeg candidates relative to the manifest, and demoparser/FragLight status if observable; it only reports/prints suggested changes and never writes pins or downloads/installs assets.

## Release / pin-bump workflow (maintainer)

1. **Detect:** run the maintainer upstream check script; review upstream release notes/breaking changes for HLAE, FFmpeg, demoparser, FragLight. For CS2-breaking HLAE updates, prioritize checking official `advancedfx/advancedfx` release + SHA/digest.
2. **Vet and bump the right layer:**
   - **HLAE/FFmpeg:** update only `vendor/recording-assets/PIN.json` (version/URL/size/SHA-256/platform layout as applicable). No FragLight rebuild needed for an asset pin bump.
   - **FragLight engine/POV/`hud.cjs`:** change/test on FragLight `main` first (Windows CI green; Ubuntu pure lib/hud CI green), then bump `vendor/fraglight/PIN.json`; if `hud.cjs` changed, update `vendor/recording-helper/PIN.json` `hudSha256`; if POV changed, update sidecar POV pin/staging checks. Run DemoLab cross-repo contract check.
   - **Demoparser:** bump upstream commit in the parser pin workflow/build, rebuild both NAPI binaries in `parser.yml`, update `vendor/demoparser2/SHA256SUMS`, bump `DATA_VERSION`/parse health expectations if extraction changes, and run the opt-in real-demo harness against the local corpus.
   - **Helper Node:** bump `vendor/node/PIN.json` (exact size/SHA-256), update notices/tests.
   - **Electron/npm/Rust deps:** Dependabot/pnpm audit/Cargo lock as documented in `dependencies.md`/`tooling.md`.
3. **Verify locally:** `node scripts/test.js`; `node scripts/check-fraglight-contract.js`; optional `node scripts/validate-recording-demo.js --local-demos`; synthetic FFmpeg tests; relevant packaging tests. No demos or build caches committed.
4. **CI:** normal CI (Ubuntu + Windows), recording-engine workflow (Windows sidecar build/stage/verify + helper stage/verify/smoke; Ubuntu pure sidecar + helper tests). Do not publish releases unless explicitly intended.
5. **Release DemoLab:** bump `package.json` version, commit/push, tag via `scripts/release.js`/`workflow_dispatch` as documented in `packaging-release.md`; release workflow builds pinned FragLight/helper, bundles small engine/helper/demoparser artifacts + manifest (not HLAE/FFmpeg archives), attests installer with OIDC, publishes on `k0valik/demo_lab`.
6. **Friend flow:** DemoLab app updater installs the new release (least friction, same GitHub updater). On launch/Settings/Recording, the new manifest shows pinned HLAE/FFmpeg Install/Update buttons if changed/missing; friend clicks once; sidecar downloads/verifies/installs into managed userData; next recording run uses those paths immediately. No manual paths, no reinstall for asset bumps, no hidden downloads.

## Release bundle contents (target)

Bundle in the DemoLab installer / `extraResources`:

- `resources/recording-engine/` — `fraglight-engine.exe`, `LICENSE`, `manifest.json`, `pov/AfxHookSource2.dll` + `pov/LICENSE-HLAE.txt` + provenance/patch.
- `resources/recording-helper/` — Node runtime (currently), `scripts/hud.cjs`, `@laihoe/demoparser2` shim + parser binary, licenses, manifest.
- `vendor/demoparser2` inside app files (app parser binary).
- `vendor/recording-assets/PIN.json` inside app files (vetted manifest; not a binary).
- Inherited assets as currently decided (3D replay remains optional/frozen; do not expand).

Do **not** bundle in the target state:

- HLAE archive/`resources/hlae/`
- FFmpeg archive/binaries/`resources/ffmpeg/`
- Build-time FFmpeg/HLAE caches/archives in git/installer; no archive committed.

This cuts the largest installer payloads (FFmpeg extracted binary, HLAE archive) and removes the duplicate storage of bundled baseline + managed update. The Node helper is the remaining large optional bundle component; later reduce by using Electron-as-Node (requires sidecar/fork change) or managed verified download — do not block the current model on that.

## What must never happen

- Sidecar binary/POV hook/helper/demoparser/`hud.cjs` self-updating or downloading at runtime; runtime sidecar updater bypassing DemoLab release.
- A second recording engine/duplicate HLAE recording implementation in DemoLab JS.
- Normal update button installing unvetted upstream latest; upstream pins in two unsynchronized files; floating `latest` URLs in code.
- Normal-user path overrides silently beating managed updates; managed asset update writing outside `<userData>/hlae` / `<userData>/ffmpeg`.
- Hidden network during launch/status/recording; background asset checks/downloads; updating while recording/CS2 is active.
- Committing real demos (`/demos/`), caches, archives, staged binaries, `.pi/`, or build artifacts.
- Re-investing in dropped Watch/Practice/training/scenario sidecar `session.*` migration (out of scope; see ADR-0020 addendum).

## Current implementation status / transition (update as work lands)

- **2026-12-24 baseline before this model's implementation:** FragLight sidecar owns HLAE/FFmpeg checks/updates via its own `assets/PINS.json`; HLAE check queries upstream latest; FFmpeg is pinned to FragLight manifest. DemoLab bundles pinned FFmpeg/HLAE offline baselines (`vendor/ffmpeg/PIN.json`, HLAE pin in `src/lib/hlae.js`), has legacy bundled fallback paths/scripts, and duplicates pins across repos. Model A audit fixes (busy guard, worker update, partial failures, POV warning, etc.) are implemented.
- **Implementation in progress:** migrate to the single DemoLab `vendor/recording-assets/PIN.json` curated manifest + sidecar explicit target requests (strict vetted update, no upstream latest in normal check/update), remove bundled FFmpeg/HLAE from the installer/build pipeline and legacy bundled fallback update paths, surface a simple Install/Update recording-components flow in Settings/Record preflight (EN/HU), add maintainer upstream check script, update tests/contract checker/CI/docs, and bump the FragLight pin after fork contract changes. Update this section and `packaging-release.md`/`dependencies.md`/`recording-engine.md` when landed.
