# Packaging, tagged Windows releases and GitHub OIDC verified builds

> Authoritative dependency/asset-ownership and pin-bump workflow: [`dependency-maintenance.md`](dependency-maintenance.md). Release/packaging details below must stay consistent with it.

Status: implemented in `.github/workflows/release.yml` (tag-driven + build-only dry run); first release **v1.0.0** was published on 2026-12-22 from run [51031800366](https://github.com/k0valik/demo_lab/actions/runs/51031800366). Goal: the friend can download a tagged GitHub Release installer (and companion artifacts) built on GitHub's Windows runners from the repo checkout/commit/tag, with GitHub OIDC build provenance/attestation.

## What "GitHub OIDC verified build" means here

- GitHub Actions runs the release build on a GitHub-hosted `windows-latest` runner from the repo checkout at a commit/tag.
- The job obtains a short-lived GitHub OIDC token (`id-token: write`) and creates an artifact attestation (`attestations: write`, e.g. `actions/attest-build-provenance`) tying each artifact's digest to the repository, workflow, commit and tag/ref.
- Anyone can verify an artifact with GitHub CLI, e.g. `gh attestation verify <artifact> --repo k0valik/demo_lab`.
- This proves the artifact came from that repo/workflow/commit/tag built on GitHub's runner. It is **not** a Windows Authenticode signature and does not by itself remove SmartScreen warnings; Authenticode is optional/deferred.

## Current packaging state

- `package.json` version `1.0.0`; `build` config uses electron-builder:
  - `appId`: `com.demolab.cs2`, `productName`: `CS2 DemoLab` (final rebranding TBD).
  - `asar: false`; `files`: `src/**/*`, `vendor/demoparser2/**`, `THIRD-PARTY-NOTICES.md`, `package.json`; `extraResources`: `build/ffmpeg/` → `resources/ffmpeg/` (Windows `ffmpeg.exe` + DLLs + `LICENSE.txt`, Linux `ffmpeg` + `LICENSE.txt`), `build/hlae/` → `resources/hlae/` (Windows pinned `hlae_2_193_2.zip` + `LICENSE`), `build/recording-engine/` → `resources/recording-engine/` (pinned `fraglight-engine.exe` + `manifest.json` + `LICENSE` + `pov/**` patched HLAE hook; Linux optional `fraglight-engine`), `build/recording-helper/` → `resources/recording-helper/` (pinned Node.js `node.exe`/`node`, `scripts/hud.cjs`, demoparser2 shim + parser, `LICENSE*`, `manifest.json`), plus inherited `replay/target/release/dust-replay.exe` → `resources/replay/` (still WIP/noncompiling).
  - `win.target`: `nsis` x64; `nsis`: per-user, changeable install dir, desktop shortcut, `artifactName: CS2-DemoLab-Setup-${version}.${ext}`.
- `scripts/dist.js`: runs `ensureStagedRecordingEngine` from `scripts/recording-engine.js` and `ensureStagedRecordingHelper` from `scripts/recording-helper.js` (verify/reuse a staged sidecar/helper or stage from the pinned fork build/checkout; Windows packaging fails clearly if either is missing, Linux stays optional), downloads/size+SHA-256 verifies/extracts the pinned FFmpeg archive into `build/ffmpeg`, stages the pinned HLAE archive into `build/hlae` on Windows, then runs electron-builder `win: ['nsis']`/Linux target with `publish: 'never'`. Local caches live under gitignored `build/ffmpeg-cache/`, `build/hlae-cache/`, `build/node/`, `build/recording-engine/` and `build/recording-helper/`; archives/binaries are not committed.
- `scripts/release.js`: creates and pushes tag `v<version>` after checking clean/up-to-date `main`; the GitHub Actions Release workflow builds and publishes. No local build/upload.
- `src/lib/updater.js`: points at `k0valik/demo_lab` releases; requires GitHub asset `sha256:` digest, verifies size + SHA-256 before install, and installs on quit/restart. Updater stays enabled.
- Runtime prerequisites: Windows 10/11 x64, Steam, CS2, Visual C++ Redistributable x64. `ffmpeg.exe` + DLLs bundled (no `ffprobe.exe`); HLAE `v2.193.2` archive + license bundled in installer and installed into user data on request (pinned fallback download for source runs only); demoparser `.node` rebuilt from pinned upstream in `.github/workflows/parser.yml` and hash-verified by `pnpm check`; FragLight sidecar `fraglight-engine.exe` built from pinned fork commit and bundled; optional recording helper (pinned Node.js `22.12.0` + `scripts/hud.cjs` + demoparser2) bundled under `resources/recording-helper/` (3D Rust viewer inherited/frozen and WIP/noncompiling upstream).

### Sidecar (FragLight fork)

- Pinned in `vendor/fraglight/PIN.json`: repository `k0vaclanker/FragLight`, exact commit `89134c28a2c0fca91499dcdccf16b8c464cb6a85` (v0.28.0), crate/binary `fraglight-engine` (workspace member `sidecar`, protocol 1), Rust toolchain `1.100.1`, MIT license (`vendor/fraglight/LICENSE` → `resources/recording-engine/LICENSE`). Windows x64 target `target/release/fraglight-engine.exe`; optional Linux target `target/release/fraglight-engine`.
- No committed sidecar binary and no runtime download. `scripts/recording-engine.js` resolves the fork checkout (`FRAGLIGHT_DIR`/`DEMOLAB_FRAGLIGHT_DIR` or sibling `../FragLight`), verifies `HEAD` matches the pinned commit, copies the built binary + `LICENSE` + pinned `res/pov/` (`AfxHookSource2.dll`, `LICENSE-HLAE.txt`, optional `README.md`/`clipforge-parts.patch`) into `build/recording-engine/` (and `pov/`), verifies the hook SHA-256 against FragLight `assets/PINS.json` (`3f4bbbef...`), and writes `manifest.json` (commit/version/toolchain/platform/size/SHA-256 plus per-file pov hashes/hook digest/pinned SHA-256) into `build/recording-engine/`. `--verify` checks binary/license/manifest and the staged pov presence/checksums/pin against the pin; `--ensure` reuses valid staged output or stages when available. Both release and recording-engine workflows also run an explicit `Verify staged pov hook` presence check, and the sidecar workflow smoke test asserts `hello.features` includes `assets`.
- `.github/workflows/recording-engine.yml` builds/verifies/stages the pinned sidecar on `windows-latest` for relevant path changes and `workflow_dispatch` (pinned Rust, `Swatinem/rust-cache@e9d7b9f1e587218970671bac74e5511ed9506e6a`, `hello`/`shutdown` stdio smoke test, staged artifact; no publishing). `.github/workflows/release.yml` checks out the fork at the PIN commit into `_fraglight`, builds `cargo build --release -p fraglight-engine` with the same toolchain/cache, stages/verifies into `build/recording-engine`, then runs `pnpm run dist`.
- Packaged layout: `resources/recording-engine/fraglight-engine.exe`, `manifest.json`, `LICENSE`, `pov/AfxHookSource2.dll`, `pov/LICENSE-HLAE.txt` (+ `pov/README.md`, `pov/clipforge-parts.patch` when present), matching `resolveEnginePathInfo` in `src/lib/recordingEngine.js` (`resources/recording-engine/fraglight-engine.exe`) and the sidecar's `pov/` lookup next to its exe.
- **Explicit asset update architecture (model A):** FragLight sidecar owns pulling/updating HLAE/FFmpeg binaries (legitimate upstream `advancedfx/advancedfx` HLAE and `FFmpeg-Builds/FFmpeg-Builds` builds, digest-verified via `assets/PINS.json`/GitHub digest), because it owns recording and needs a clean update path when CS2 updates break HLAE. DemoLab keeps its pinned bundled HLAE archive/FFmpeg vendor build as the offline/repair baseline and shows status/explicit check/update UI via IPC `assets:status`/`assets:check`/`assets:update` + event `assets:update` (legacy `hlae:check`/`hlae:update` delegate to this chain with bundled fallback). DemoLab passes `assetsDir: <userData>` so sidecar-managed folders align with `<userData>/hlae` and `<userData>/ffmpeg/bin/ffmpeg.exe` (FFmpeg-Builds layout; legacy flattened path still detected); updates write only under the managed root, settings path overrides remain inspection overrides and still win at runtime, and bundled `resources/hlae`/`resources/ffmpeg` remain fallbacks. No automatic asset downloads/startup checks are performed.
- Pinned patched HLAE hook (`res/pov/AfxHookSource2.dll` with `mirv_pov`, built from HLAE `v2.193.2` + `advancedfx#1174` + `clipforge-parts.patch`, provenance in copied `README.md`/`clipforge-parts.patch`, MIT/`LICENSE-HLAE.txt`) is staged and packaged under `resources/recording-engine/pov/` for `hud: "game"`; missing/mismatched hooks warn/fall back to `full` HUD. Windows runtime validation remains deferred.
- Remaining packaging prerequisites: recording helper Windows/CS2 runtime validation for `hud: "match"`/`keys` remains deferred (the bundled `scripts/hud.cjs` assumes 64-tick demos and a 1:55 round timer). HLAE/CS2 `-insecure` injection is expected, not a blocker. DemoLab's pinned HLAE/FFmpeg vendor/build logic (`src/lib/hlae.js`, `vendor/ffmpeg/PIN.json`, `scripts/ffmpeg-vendor.js`, `scripts/hlae-vendor.js`, `scripts/dist.js`) stays as the bundled offline baseline; FragLight sidecar itself owns explicit asset pulls/updates (model A).

### Recording helper (optional Node/parser helper for `hud: "match"` + `keys`)

- **Pin/vendor:** `vendor/node/PIN.json` pins official Node.js `22.12.0` win-x64 `node.exe` (`https://nodejs.org/dist/v22.12.0/win-x64/node.exe`, size `82818704`, SHA-256 `b3b117a08ee61efee09e6fd523ab33c0c018da1b570bde08e4fd914dc1170ed6`); `vendor/node/LICENSE` carries Node's MIT + bundled third-party notices. `vendor/recording-helper/PIN.json` pins the FragLight commit (`89134c2…`, matching `vendor/fraglight/PIN.json`) and the exact `scripts/hud.cjs` hash (`6061cf46…`) so fork bumps require an explicit helper hash update. `vendor/demoparser2/SHA256SUMS` pins the win/linux parser binaries.
- **Build-time fetch:** `scripts/node-vendor.js` mirrors `scripts/ffmpeg-vendor.js`: cache under gitignored `build/node/`, download only when missing, verify exact size + SHA-256 against the pin, clear errors, no runtime download; supports `NODE_EXE`/cache overrides for tests. `scripts/recording-helper.js` (`--stage`/`--verify`/`--ensure`) resolves the pinned FragLight checkout, verifies `HEAD` and `hud.cjs` hash, copies the vendored parser binary, writes the `@laihoe/demoparser2` shim + platform package metadata, copies pinned `node.exe` and license files (`LICENSE-NODE.txt`, `LICENSE-DEMOPARSER2.txt`, `LICENSE-FRAGLIGHT.txt`), and writes `manifest.json` with platform/commit/node/parser/hud hashes and full file list. Linux optional staging uses `demoparser2.linux-x64-gnu.node` + `NODE_EXE`/`process.execPath`.
- **Packaged layout:** `resources/recording-helper/` = `node.exe`, `scripts/hud.cjs`, `node_modules/@laihoe/demoparser2/{index.js,package.json}`, `node_modules/@laihoe/demoparser2-win32-x64-msvc/{package.json,demoparser2.win32-x64-msvc.node}`, `LICENSE-*.txt`, `manifest.json`. Matches the sidecar's `node.path` + `parserDir` expectations (`parserDir/scripts/hud.cjs`, `parserDir/node.exe`).
- **Runtime resolution/fallback:** `src/lib/recordingHelper.js` (pure, injectable `exists`) searches `settings.recordingHelperPath`/`DEMOLAB_RECORDING_HELPER_DIR`, then packaged `resources/recording-helper`, then dev `build/recording-helper`, validating node executable + `scripts/hud.cjs` + parser module; no downloads/PATH probing. `main.js` `record:start` passes `node: { path, parserDir }` when found or logs `recording helper not found; hud:"match"/keys will warn and fall back`; POV-only recordings never fail and `fixDemo:false` stays unchanged. `env:get` includes a small readiness summary for diagnostics.
- **Limitation:** bundled FragLight `scripts/hud.cjs` hardcodes 64-tick timing (`TICKRATE=64`, speed `*64`) and a `1:55` round/bomb timer (`ROUND_SECS=115`, `BOMB_SECS=40`); 128-tick demos or custom round times are not accurately modelled, and Windows/CS2 runtime validation remains pending.

## Release workflow (implemented)

Workflow: `.github/workflows/release.yml`. Trigger: pushing a tag `v<version>` (e.g. `v1.0.0`); `workflow_dispatch` builds a dry-run artifact without publishing. Release only publishes from the fork `k0valik/demo_lab`.

1. **Validate**
   - Check out the tagged commit; verify tag matches `package.json` version and note non-fork repositories build only.
   - Run `pnpm install --frozen-lockfile`, `pnpm run check` (includes demoparser/FFmpeg/HLAE pin tests), and `pnpm audit --audit-level high`.
2. **Build on `windows-latest`**
   - Use exact-pinned Node `22.12.0`/pnpm and full-SHA-pinned latest actions (`actions/checkout@v7.0.1`, `pnpm/action-setup@v6.1.1`, `actions/setup-node@v7.2.0`, `actions/attest-build-provenance@v4.2.2`, `actions/upload-artifact@v7.0.2`, plus `Swatinem/rust-cache@e9d7b9f1e587218970671bac74e5511ed9506e6a` for the sidecar).
   - Build the pinned FragLight sidecar before packaging: read `repository`/`commit`/`rustToolchain` from `vendor/fraglight/PIN.json`, check out `k0vaclanker/FragLight` at that exact commit into `_fraglight`, install Rust `1.100.1`, cache with `Swatinem/rust-cache`, run `cargo build --release -p fraglight-engine`, then stage and verify `build/recording-engine/fraglight-engine.exe` (+ `LICENSE`, `manifest.json` with SHA-256) using `node scripts/recording-engine.js --stage/--verify --platform win32`. After the sidecar, stage + verify `build/recording-helper` (`node scripts/recording-helper.js --stage/--verify --platform win32`) using pinned Node `22.12.0` (node-vendor downloads/verifies `node.exe` at build time) and smoke-check `node.exe --version`, `node --check scripts/hud.cjs`, and the parser shim load. `pnpm run dist` verifies the staged sidecar/helper before electron-builder.
   - `pnpm run dist` downloads and SHA-256-verifies the pinned FFmpeg archive and stages the pinned HLAE archive, then builds the NSIS installer with pinned `electron-builder@26.18.0` (including `resources/recording-engine/`).
   - The demoparser `.node` hashes are verified against `vendor/demoparser2/SHA256SUMS` by `pnpm run check` (built from pinned upstream in `.github/workflows/parser.yml`).
   - Decide optional inherited 3D replay artifact: build it if viable, otherwise omit/adjust `extraResources` rather than failing the installer build or shipping a missing/broken file.
3. **Attest with GitHub OIDC**
   - Release job permissions: `contents: write` (publish release), `id-token: write` (OIDC token), `attestations: write` (store attestation); top-level stays `contents: read`.
   - `actions/attest-build-provenance` (pinned by full commit SHA) attests the installer; the `.intoto.jsonl` bundle is staged as a companion artifact and verified with `gh attestation verify`.
   - No long-lived signing secrets needed. Authenticode code signing is optional/deferred; if later added (e.g. Azure Trusted Signing via OIDC or HSM/SignPath), verify signatures in CI and document signer identity.
4. **Generate companion artifacts**
   - `SHA256SUMS` for the installer.
   - Attestation bundle (`CS2-DemoLab-Setup-<version>.intoto.jsonl`).
   - Release notes generated by `gh release create --generate-notes`.
   - SBOM and portable zip remain optional/deferred; no `latest.yml` (custom updater uses the release API asset digest, now required).
5. **Publish GitHub Release**
   - On `v*` tag pushes from `k0valik/demo_lab`, `gh release create` uploads installer + `SHA256SUMS` + attestation bundle, title `CS2 DemoLab <version>`.
   - Tag/environment protection still recommended before the first release; scope write permissions to the release job only.

## Artifact list (initial)

| Artifact                                           | Required?            | Notes                                                                                                                                     |
| -------------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `CS2-DemoLab-Setup-<version>.exe` (final name TBD) | Yes                  | NSIS x64 per-user installer; primary friend download                                                                                      |
| `SHA256SUMS`                                       | Yes                  | Installer checksum for manual verification                                                                                                |
| `CS2-DemoLab-Setup-<version>.intoto.jsonl`         | Yes                  | Attestation bundle; GitHub OIDC keyless build provenance tying installer to repo/commit/tag/workflow; verify with `gh attestation verify` |
| SBOM                                               | Planned/optional     | CycloneDX/SPDX; tool choice open                                                                                                          |
| Release notes                                      | Yes                  | Generated by `gh release create --generate-notes`                                                                                         |
| Portable zip                                       | Optional             | Only if useful; electron-builder target/config change                                                                                     |
| `latest.yml` / updater metadata                    | No                   | Custom updater uses the GitHub release asset digest; no electron-updater metadata                                                         |
| 3D replay executable (`dust-replay.exe`)           | Inherited/frozen     | Currently WIP/noncompiling; decide omit/build before release                                                                              |
| HLAE                                               | Bundled in installer | Pinned `v2.193.2` archive + SHA-256 + license under `resources/hlae/`; installed on request from Settings (no `releases/latest`)          |
| ffmpeg                                             | Bundled in installer | Fetched at build time from exact-pinned FFmpeg-Builds release + SHA-256; no ffprobe bundled                                               |
| FragLight sidecar (`fraglight-engine.exe`)         | Bundled in installer | Built in CI from pinned fork commit `89134c2` (`vendor/fraglight/PIN.json`, Rust `1.100.1`), staged with SHA-256 manifest + patched `pov/` hook under `resources/recording-engine/`; no runtime download |
| Recording helper (Node.js + `hud.cjs` + parser)    | Bundled in installer | Optional for `hud: "match"`/`keys`: pinned Node.js `22.12.0` `node.exe` + FragLight `scripts/hud.cjs` hash pin (`vendor/recording-helper/PIN.json`) + vendored demoparser2 shim under `resources/recording-helper/` with SHA-256 manifest; no runtime download; Windows runtime validation deferred |
| Demoparser `.node`                                 | Bundled              | Built from pinned upstream commit; hash checked against `vendor/demoparser2/SHA256SUMS`                                                   |
| Source archives                                    | Automatic            | GitHub-generated source zip/tar.gz                                                                                                        |

## OIDC / signing notes

- **GitHub OIDC provenance** is the required verified-build mechanism: it proves the artifact was built by the workflow from the repo checkout at the commit/tag on GitHub's runner. Attestation files/digests are stored by GitHub; release consumers can verify with `gh attestation verify`.
- **Authenticode** is a separate Windows publisher signature. It is not required for the initial OIDC verified build; add it later only if SmartScreen/trusted-publisher UX becomes a problem. Without Authenticode, Windows may show an unknown-publisher/SmartScreen warning even for an attested build.
- Never expose `id-token`/`attestations`/`contents: write` to pull-request or untrusted workflows; scope them to the tag/release job and protected environment.
- Pin attestation/upload actions by full commit SHA; do not use floating action tags.

## Release checklist

- [ ] Finalize app name/package identity (`appId`, `productName`, shortcut/artifact names, userData path) before first public release.
- [x] Pin exact `electron-builder` devDependency (`26.18.0`); lockfile/release-age policy verified.
- [x] Pin ffmpeg version/URL/checksum; CI downloads and verifies it at build time (not committed).
- [x] Pin demoparser binary source commit and SHA-256; verified in `pnpm run check`.
- [x] Bundle pinned HLAE archive + license in the installer; 3D viewer packaging decision remains open.
- [x] Pin FragLight fork commit/toolchain (`vendor/fraglight/PIN.json`) and build/stage `fraglight-engine.exe` + `LICENSE` + SHA-256 manifest + patched `pov/` hook into `resources/recording-engine/` in sidecar/release CI (no runtime download); optional recording helper (pinned Node.js `22.12.0` + `hud.cjs` + vendored demoparser2) pinned/staged/packaged into `resources/recording-helper/` with runtime fallback and tests; Windows runtime validation tracked in `recording-engine.md`.
- [x] Explicit asset status/update architecture (model A): sidecar owns explicit HLAE/FFmpeg pulls/updates; DemoLab bundles pinned baseline, verifies/shows status and update UI/IPC (`assets:status`/`assets:check`/`assets:update` + `assets:update` event), resolves managed `<userData>` paths (`hlae/`, `ffmpeg/bin/ffmpeg.exe`) with bundled/settings fallback. `vendor/fraglight/PIN.json` bumped to `89134c28a2c0fca91499dcdccf16b8c464cb6a85` (sidecar `assets` + Slice 4C + patched `res/pov` hash pinned in `assets/PINS.json`); later audited pin `727a0b1` adds the H1/M1–M5/L1–L11 audit fixes.
- [x] Keep updater pointed at `k0valik/demo_lab`; require GitHub SHA-256 digest; rework `scripts/release.js`; update README docs/copy.
- [x] Add Windows build/release workflow on `v*` tags with GitHub OIDC attestation, checksum, attestation bundle and GitHub Release publishing.
- [ ] Protect tags/environment; least-privilege permissions (dry-run build without publishing works: run [51031094578](https://github.com/k0valik/demo_lab/actions/runs/51031094578)).
- [x] Run `gh attestation verify` on the built/released artifact; optionally add Authenticode later if desired.
- [ ] Download/install/run the release installer on Windows (real validation deferred per ADR-0017).
- [x] Publish the first release (`v1.0.0`) and verified its assets: https://github.com/k0valik/demo_lab/releases/tag/v1.0.0. Still to do: give the friend the link after Windows validation.

## Open questions

- Final product/display name and artifact naming; keep `CS2 DemoLab` or rebrand?
- 3D replay: build and include, omit from installer, or leave packaging config until fixed? (Current config still lists `dust-replay.exe`; upstream WIP/noncompiling.)
- Which optional artifacts are actually useful (portable zip, SBOM format)?
- Do we need Windows Docker/host validation before tagging, and should release build also run parser/analysis smoke tests against `/demos/`?
- Do we want Authenticode signing later for SmartScreen/publisher identity, or stay with GitHub OIDC verified builds only?
- First release `v1.0.0` is published; Windows install/runtime validation is still pending.
