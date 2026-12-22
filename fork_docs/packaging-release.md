# Packaging, tagged Windows releases and GitHub OIDC verified builds

Status: design baseline for ADR-0018. Goal: when ready, the user can give the friend a tagged GitHub Release link to an installer (and any companion artifacts) built on GitHub's Windows runners from the repo checkout/commit/tag, with GitHub OIDC build provenance/attestation. This is planned; no release workflow exists yet.

## What "GitHub OIDC verified build" means here

- GitHub Actions runs the release build on a GitHub-hosted `windows-latest` runner from the repo checkout at a commit/tag.
- The job obtains a short-lived GitHub OIDC token (`id-token: write`) and creates an artifact attestation (`attestations: write`, e.g. `actions/attest-build-provenance`) tying each artifact's digest to the repository, workflow, commit and tag/ref.
- Anyone can verify an artifact with GitHub CLI, e.g. `gh attestation verify <artifact> --repo k0valik/demo_lab`.
- This proves the artifact came from that repo/workflow/commit/tag built on GitHub's runner. It is **not** a Windows Authenticode signature and does not by itself remove SmartScreen warnings; Authenticode is optional/deferred.

## Current packaging state (baseline)

- `package.json` `build` config uses electron-builder:
  - `appId`: `com.demolab.cs2`, `productName`: `CS2 DemoLab` (final rebranding TBD).
  - `asar: false`; `files`: `src/**/*`, `vendor/**/*`, `package.json`; `extraResources`: `build/ffmpeg/ffmpeg.exe` → `resources/ffmpeg/`, and `replay/target/release/dust-replay.exe` → `resources/replay/`.
  - `win.target`: `nsis` x64; `nsis`: per-user, changeable install dir, desktop shortcut, `artifactName: CS2-DemoLab-Setup-${version}.${ext}`.
- `scripts/dist.js`: copies a locally found `ffmpeg.exe` into `build/ffmpeg`, then runs electron-builder `win: ['nsis']`, `publish: 'never'`. `electron-builder` is **not** currently in devDependencies (script suggests `pnpm add -D electron-builder@26`).
- `scripts/release.js`: local build + `gh release create` using updater `REPO` (currently upstream `Ze-Chr0ME/demo_lab`). Needs replacing for CI/tag-driven releases on `k0valik/demo_lab`.
- `src/lib/updater.js`: targets upstream GitHub releases; ADR-0001 requires disable or repoint to `k0valik/demo_lab`. If kept, it consumes GitHub release assets/digests; if disabled, release does not need updater metadata.
- Runtime prerequisites: Windows 10/11 x64, Steam, CS2, Visual C++ Redistributable x64. `ffmpeg.exe` is bundled (no `ffprobe.exe`); HLAE is currently downloaded at runtime from `releases/latest` (pinning TODO); demoparser `.node` is vendored; the 3D Rust viewer is inherited/frozen and WIP/noncompiling upstream.

## Planned release workflow

Trigger: pushing a tag `v<version>` (for example `v1.2.0`); optionally a `workflow_dispatch` dry-run that builds without publishing. Release only from the fork `k0valik/demo_lab`.

1. **Validate**
   - Check out the tagged commit; verify tag matches `package.json` version and intended fork repo.
   - Run `pnpm install --frozen-lockfile`, `pnpm run check`, and `pnpm audit --audit-level high`.
2. **Build on `windows-latest`**
   - Use exact-pinned Node/pnpm and SHA-pinned actions.
   - Provide exact-pinned `ffmpeg.exe` (download from a pinned official release + verify SHA-256, or a committed/locked artifact), copy it into `build/ffmpeg` like `scripts/dist.js`.
   - Verify the demoparser `.node` hash matches the pinned source/build (ADR-0006).
   - Build the NSIS installer with an exact-pinned `electron-builder` (same config/script as local `pnpm run dist`).
   - Decide optional inherited 3D replay artifact: build it if viable, otherwise omit/adjust `extraResources` rather than failing the installer build or shipping a missing/broken file.
3. **Attest with GitHub OIDC**
   - Release job permissions: `contents: write` (publish release), `id-token: write` (OIDC token), `attestations: write` (store attestation); keep all other jobs `contents: read`.
   - Use GitHub's artifact attestation action (e.g. `actions/attest-build-provenance`, pinned by full commit SHA) on the installer and companion artifacts so provenance binds them to repo/workflow/commit/tag built on the GitHub runner.
   - No long-lived signing secrets needed. Authenticode code signing is optional/deferred; if later added (e.g. Azure Trusted Signing via OIDC or HSM/SignPath), verify signatures in CI and document signer identity.
4. **Generate companion artifacts**
   - `SHA256SUMS` for all release files.
   - SBOM (CycloneDX/SPDX) where feasible.
   - Release notes (generated or a `notes.md`).
   - Optional: portable zip/other artifacts if useful; `latest.yml` only if updater stays enabled.
5. **Publish GitHub Release**
   - Create the GitHub Release for the tag on `k0valik/demo_lab`, upload installer + companion artifacts, mark latest as appropriate.
   - Use a protected environment/tag policy; scope `contents: write`, `id-token: write`, `attestations: write` to the release job only.
   - Release download link is then ready to send to the friend.

## Artifact list (initial)

| Artifact                                           | Required?            | Notes                                                                                                                          |
| -------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `CS2-DemoLab-Setup-<version>.exe` (final name TBD) | Yes                  | NSIS x64 per-user installer; primary friend download                                                                           |
| `SHA256SUMS` / checksums                           | Yes                  | For manual verification and release consumers                                                                                  |
| GitHub artifact attestation/provenance             | Yes                  | OIDC keyless build provenance tying artifact to repo/commit/tag/workflow on GitHub runner; verify with `gh attestation verify` |
| SBOM                                               | Planned/optional     | CycloneDX/SPDX; tool choice open                                                                                               |
| Release notes                                      | Yes                  | From commits/notes                                                                                                             |
| Portable zip                                       | Optional             | Only if useful; electron-builder target/config change                                                                          |
| `latest.yml` / updater metadata                    | Only if updater kept | If updater disabled (preferred), omit                                                                                          |
| 3D replay executable (`dust-replay.exe`)           | Inherited/frozen     | Currently WIP/noncompiling; decide omit/build before release                                                                   |
| HLAE                                               | External/pinned      | Currently runtime download `releases/latest`; must pin exact release + SHA-256 (bundle or verified download)                   |
| ffmpeg                                             | Bundled in installer | Exact-pinned build + checksum; no ffprobe bundled                                                                              |
| Demoparser `.node`                                 | Bundled              | Vendored hash verified against pinned rebuild                                                                                  |
| Source archives                                    | Automatic            | GitHub-generated source zip/tar.gz                                                                                             |

## OIDC / signing notes

- **GitHub OIDC provenance** is the required verified-build mechanism: it proves the artifact was built by the workflow from the repo checkout at the commit/tag on GitHub's runner. Attestation files/digests are stored by GitHub; release consumers can verify with `gh attestation verify`.
- **Authenticode** is a separate Windows publisher signature. It is not required for the initial OIDC verified build; add it later only if SmartScreen/trusted-publisher UX becomes a problem. Without Authenticode, Windows may show an unknown-publisher/SmartScreen warning even for an attested build.
- Never expose `id-token`/`attestations`/`contents: write` to pull-request or untrusted workflows; scope them to the tag/release job and protected environment.
- Pin attestation/upload actions by full commit SHA; do not use floating action tags.

## Release checklist (once implemented)

- [ ] Finalize app name/package identity (`appId`, `productName`, shortcut/artifact names, userData path) before first public release.
- [ ] Pin exact `electron-builder` devDependency; verify lockfile/release-age policy.
- [ ] Pin ffmpeg binary/version/checksum for CI; decide how CI obtains it.
- [ ] Rebuild/pin demoparser binary and record SHA-256; verify hash in build.
- [ ] Decide HLAE pinning/bundling and 3D viewer packaging entry.
- [ ] Decide updater disable vs repoint to `k0valik/demo_lab`; update/retire `scripts/release.js` and updater docs.
- [ ] Add Windows build/release workflow on `v*` tags with GitHub OIDC attestation, checksums and GitHub Release publishing.
- [ ] Protect tags/environment; least-privilege permissions; dry-run build without publishing.
- [ ] Verify artifacts with `gh attestation verify`; optionally add Authenticode later if desired.
- [ ] Download/install/run the release installer on Windows (real validation deferred per ADR-0017).
- [ ] Update README install/release instructions for the fork release link.

## Open questions

- Final product/display name and artifact naming; keep `CS2 DemoLab` or rebrand?
- Keep/disable auto-updater? If kept, release must publish compatible metadata and target `k0valik/demo_lab` with verified hashes.
- HLAE: bundle a pinned copy or verified first-run download? What exact release + SHA-256?
- 3D replay: build and include, omit from installer, or leave packaging config until fixed?
- Which extra artifacts are actually useful (portable zip, SBOM format, checksums)?
- Do we need Windows Docker/host validation before tagging, and should release build also run parser/analysis smoke tests against `/demos/`?
- Do we want Authenticode signing later for SmartScreen/publisher identity, or stay with GitHub OIDC verified builds only?
