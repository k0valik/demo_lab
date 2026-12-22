# Packaging, tagged Windows releases and GitHub OIDC verified builds

Status: implemented in `.github/workflows/release.yml` (tag-driven + build-only dry run); first release **v1.0.0** was published on 2026-12-22 from run [51031800366](https://github.com/k0valik/demo_lab/actions/runs/51031800366). Goal: the friend can download a tagged GitHub Release installer (and companion artifacts) built on GitHub's Windows runners from the repo checkout/commit/tag, with GitHub OIDC build provenance/attestation.

## What "GitHub OIDC verified build" means here

- GitHub Actions runs the release build on a GitHub-hosted `windows-latest` runner from the repo checkout at a commit/tag.
- The job obtains a short-lived GitHub OIDC token (`id-token: write`) and creates an artifact attestation (`attestations: write`, e.g. `actions/attest-build-provenance`) tying each artifact's digest to the repository, workflow, commit and tag/ref.
- Anyone can verify an artifact with GitHub CLI, e.g. `gh attestation verify <artifact> --repo k0valik/demo_lab`.
- This proves the artifact came from that repo/workflow/commit/tag built on GitHub's runner. It is **not** a Windows Authenticode signature and does not by itself remove SmartScreen warnings; Authenticode is optional/deferred.

## Current packaging state

- `package.json` version `1.0.0`; `build` config uses electron-builder:
  - `appId`: `com.demolab.cs2`, `productName`: `CS2 DemoLab` (final rebranding TBD).
  - `asar: false`; `files`: `src/**/*`, `vendor/demoparser2/**`, `THIRD-PARTY-NOTICES.md`, `package.json`; `extraResources`: `build/ffmpeg/` → `resources/ffmpeg/` (Windows `ffmpeg.exe` + DLLs + `LICENSE.txt`, Linux `ffmpeg` + `LICENSE.txt`), `build/hlae/` → `resources/hlae/` (Windows pinned `hlae_2_193_2.zip` + `LICENSE`), plus inherited `replay/target/release/dust-replay.exe` → `resources/replay/` (still WIP/noncompiling).
  - `win.target`: `nsis` x64; `nsis`: per-user, changeable install dir, desktop shortcut, `artifactName: CS2-DemoLab-Setup-${version}.${ext}`.
- `scripts/dist.js`: downloads/size+SHA-256 verifies/extracts the pinned FFmpeg archive into `build/ffmpeg`, stages the pinned HLAE archive into `build/hlae` on Windows, then runs electron-builder `win: ['nsis']`/Linux target with `publish: 'never'`. Local caches live under gitignored `build/ffmpeg-cache/` and `build/hlae-cache/`; archives are not committed.
- `scripts/release.js`: creates and pushes tag `v<version>` after checking clean/up-to-date `main`; the GitHub Actions Release workflow builds and publishes. No local build/upload.
- `src/lib/updater.js`: points at `k0valik/demo_lab` releases; requires GitHub asset `sha256:` digest, verifies size + SHA-256 before install, and installs on quit/restart. Updater stays enabled.
- Runtime prerequisites: Windows 10/11 x64, Steam, CS2, Visual C++ Redistributable x64. `ffmpeg.exe` + DLLs bundled (no `ffprobe.exe`); HLAE `v2.193.2` archive + license bundled in installer and installed into user data on request (pinned fallback download for source runs only); demoparser `.node` rebuilt from pinned upstream in `.github/workflows/parser.yml` and hash-verified by `pnpm check`; 3D Rust viewer inherited/frozen and WIP/noncompiling upstream.

## Release workflow (implemented)

Workflow: `.github/workflows/release.yml`. Trigger: pushing a tag `v<version>` (e.g. `v1.0.0`); `workflow_dispatch` builds a dry-run artifact without publishing. Release only publishes from the fork `k0valik/demo_lab`.

1. **Validate**
   - Check out the tagged commit; verify tag matches `package.json` version and note non-fork repositories build only.
   - Run `pnpm install --frozen-lockfile`, `pnpm run check` (includes demoparser/FFmpeg/HLAE pin tests), and `pnpm audit --audit-level high`.
2. **Build on `windows-latest`**
   - Use exact-pinned Node `22.12.0`/pnpm and full-SHA-pinned latest actions (`actions/checkout@v7.0.1`, `pnpm/action-setup@v6.1.1`, `actions/setup-node@v7.2.0`, `actions/attest-build-provenance@v4.2.2`, `actions/upload-artifact@v7.0.2`).
   - `pnpm run dist` downloads and SHA-256-verifies the pinned FFmpeg archive and stages the pinned HLAE archive, then builds the NSIS installer with pinned `electron-builder@26.18.0`.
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
