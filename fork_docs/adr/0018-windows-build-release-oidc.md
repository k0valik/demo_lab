# ADR-0018: Windows build CI, tagged releases and GitHub OIDC verified builds

- **Status:** accepted direction; artifact details still open
- **Date:** 2026-12-22

## Context

When the fork is ready, the user wants to give the friend a download link to a Windows installer so they can execute the app directly. Releases should be built by GitHub Actions on Windows runners from the repository checkout at a commit/tag, not from a local developer machine.

"OIDC / signed all the jazz" means **GitHub OIDC verified build provenance**: the release artifact is built on GitHub runners from the repo checkout/commit/tag and has a GitHub artifact attestation tying it to that source/workflow/commit/tag. It does **not** require a Windows Authenticode code-signing certificate (that can be added later if SmartScreen reputation becomes a problem).

Current state:

- `package.json` has an electron-builder NSIS x64 config (`CS2-DemoLab-Setup-<version>.exe`, per-user install) with ffmpeg and the inherited 3D replay executable as `extraResources`; `electron-builder` is not yet a pinned devDependency.
- `scripts/dist.js` builds the installer locally and expects a local `ffmpeg`; `scripts/release.js` builds locally and publishes via `gh` to the upstream updater `REPO` (`Ze-Chr0ME/demo_lab`). That must not be the fork's release path.
- `src/lib/updater.js` currently targets upstream releases; ADR-0001 requires disabling or repointing it to `k0valik/demo_lab`.
- CI currently runs checks/audit only; there is no Windows build/release workflow, attestation/checksums or tagged release automation.
- The friend needs Windows 10/11 x64, Steam, CS2 and the Visual C++ Redistributable; HLAE is currently downloaded at runtime from `releases/latest` (must be pinned by exact release + SHA-256 per ADR-0009).

## Decision

- **Build tagged releases in GitHub Actions on `windows-latest`.** Add a Windows build/release workflow triggered by `v*` tags (and optionally a non-publishing manual/dry-run mode). Checkout the tagged commit from `k0valik/demo_lab`, verify the tag matches `package.json` version, run `pnpm check` and audit, build with an exact-pinned `electron-builder`, and publish a GitHub Release on `k0valik/demo_lab`. Never publish to upstream.
- **Use GitHub OIDC for verified build provenance/attestation.** The release job gets `id-token: write` and `attestations: write` (scoped to the release job, with `contents: write` for the release), and uses GitHub's artifact attestation action (pinned by commit SHA) to attest the installer/artifacts. The attestation binds each artifact to the repo, workflow, commit and tag/ref built on GitHub's runner; verify with `gh attestation verify <file> --repo k0valik/demo_lab`. No long-lived signing secrets are needed for this.
- **Publish clear artifacts.** Primary artifact: the NSIS x64 installer (final name/artifact pattern after rebranding). Also publish `SHA256SUMS` and release notes; add an SBOM where feasible and optional portable zip/other artifacts only if useful. Updater metadata (`latest.yml`) is only needed if the self-updater is kept (then target `k0valik/demo_lab` and verify hashes); disabling the updater remains preferred.
- **Authenticode code signing is optional/deferred.** GitHub OIDC provenance does not replace a Windows code-signing certificate and does not remove SmartScreen warnings by itself. Add Authenticode later only if desired/available (e.g. Azure Trusted Signing with GitHub OIDC, SignPath/HSM); do not block the friend download link on it. If added, sign our shipped executables and verify signatures.
- **Pin all build inputs:** exact `electron-builder` devDependency, exact Node/pnpm, SHA-pinned actions, exact ffmpeg build + checksum (bundled in installer), verified demoparser `.node` hash, and exact HLAE release + SHA-256 (bundled or verified first-run download; no `releases/latest`/size-only installs).
- **Account for 3D replay (updated 2026-12-25):** the 3D replay viewer is now unfrozen/first-party intended work; build `replay/target/release/dust-replay(.exe)` via Linux+Windows Cargo CI and package it via extraResources (`dust-replay`/`dust-replay.exe`), rather than omitting a frozen WIP artifact. Decide HLAE bundling vs pinned download and document VC++ redistributable/Steam/CS2 prerequisites for the friend.
- **Replace the local publish path:** retire/rework `scripts/release.js` so releases are CI/tag-driven; keep `scripts/dist.js` usable locally if desired; update README/rebranding instructions and `src/lib/updater.js` target/behavior before the first tagged release.
- **Manual verification:** once a release exists, test downloading/installing/running the installer on Windows; real Steam/HLAE/recording validation remains on the Windows host (ADR-0017).

## Consequences

- The friend gets a stable tagged GitHub Release link to an installer built and attested on GitHub runners from the repo checkout/commit/tag.
- No long-lived signing secrets or certificate setup are required for the initial verified-build goal; SmartScreen may still warn until a trusted Authenticode certificate/reputation exists.
- Release workflow must handle ffmpeg, demoparser hash, optional 3D viewer, HLAE pinning and updater metadata decisions before the first release.
- Tag pushes become release triggers; protect tags/environments and limit write/OIDC/attestation permissions to the release job.
- `scripts/release.js` and updater behavior change; no local working-tree releases.

## See also

- [`../packaging-release.md`](../packaging-release.md)
- [`../ci-validation.md`](../ci-validation.md)
- [`../rebranding.md`](../rebranding.md)
- [`0001-fork-detachment-and-rebranding.md`](0001-fork-detachment-and-rebranding.md)
- [`0007-ci-windows-validation.md`](0007-ci-windows-validation.md)
- [`0009-version-pinning.md`](0009-version-pinning.md)
- [`0017-static-first-validation.md`](0017-static-first-validation.md)
