# CI and Windows validation

Status: implemented baseline (ADR-0007). Current dev machine is Linux; target friend machine is Windows 10/11.

## Constraints

- The app is Electron + native Windows addon (`demoparser2.win32-x64-msvc.node`), `koffi`/Steam GC (retained), HLAE/CS2/ffmpeg and Windows-specific paths (`%APPDATA%`, `tasklist/taskkill`, PowerShell). Linux cannot run the full recording path.
- Tests are `node:test` files in `tests/`; run with `pnpm test` (182 tests currently).
- Dependencies are installed with pnpm; the app itself is not built/run in CI yet.

## Implemented baseline

- `.github/workflows/ci.yml`: matrix `ubuntu-latest` + `windows-latest`, Node `22.12.0`, `ELECTRON_SKIP_BINARY_DOWNLOAD=1`.
- Actions pinned by commit SHA: `actions/checkout@v7.0.1`, `pnpm/action-setup@v6.1.1`, `actions/setup-node@v7.2.0`.
- Steps: `pnpm install --frozen-lockfile` (verifies lockfile against the 7-day release-age policy), then `pnpm run check` (oxlint, oxfmt check, 182 `node:test` tests).
- Installer build is not in CI yet; `pnpm run dist` needs ffmpeg + electron-builder.
- Separate `audit` job runs `pnpm audit --audit-level high` (currently clean); Dependabot handles update/security PRs.
- `CodeQL` workflow (JavaScript/TypeScript, public repo) and `Dependency review` workflow (blocks high-severity dependency changes on PRs) are also configured.

## Added public-repo workflows

- `CodeQL` (JavaScript/TypeScript, `build-mode: none`, push/PR/weekly).
- `Dependency review` (PRs, fails on high severity).

## Possible later additions

- `actionlint` / workflow security linting if workflows grow.
- Rust `replay/` is now active first-party intended work (unfrozen 2026-12-25): add Linux + Windows Cargo CI for fmt/check/test/build (`replay/`); full asset/GPU replay validation can remain opt-in, while compile/test/build checks gate changes.
- Windows build CI + tagged GitHub Release with GitHub OIDC verified build/attestation once packaging is stabilized (ADR-0018).

## Windows build CI and tagged releases (implemented, ADR-0018; `v1.0.0` released)

- `.github/workflows/release.yml` on `v*` tags (and build-only `workflow_dispatch`) on `windows-latest`: verify tag/version, run `pnpm check` + audit, build NSIS installer with exact-pinned `electron-builder`, generate `SHA256SUMS`, publish GitHub Release on `k0valik/demo_lab`.
- FFmpeg is fetched at build time from its exact pinned FFmpeg-Builds release and SHA-256 verified; HLAE `v2.193.2` archive is staged and bundled; demoparser `.node` hashes are checked against `vendor/demoparser2/SHA256SUMS`; 3D viewer packaging remains open.
- Artifacts are attested with GitHub OIDC build provenance (`id-token: write`, `attestations: write`, `contents: write` scoped to release job) tying them to repo/workflow/commit/tag on GitHub runners; verification uses `gh attestation verify`. The updater requires GitHub's SHA-256 asset digest.
- No Authenticode requirement for the initial goal (optional/deferred; OIDC provenance does not remove SmartScreen warnings).
- `scripts/release.js` tags/pushes `v<version>`; no local build/publish. Version `1.0.0` was released as [v1.0.0](https://github.com/k0valik/demo_lab/releases/tag/v1.0.0) on 2026-12-22 (after a successful dry run); release asset checksum and `gh attestation verify` passed.
- See [`packaging-release.md`](packaging-release.md).

## Windows Docker / Windows host validation

- Linux cannot run Windows containers. A Windows Docker container requires a Windows host/runner with Windows containers enabled.
- GitHub-hosted `windows-latest` runners can run Windows processes directly; the friend/target app is Windows-oriented, and this machine has CS2 installed under Windows.
- **Demo corpus validation path:** user provides real CS2 demos in gitignored `/demos/`; a Windows Docker image/container (or Windows host) can parse the corpus and inspect normalized `demo-data`/analysis output. This validates parser/analysis without committing real demos.
- **Full real-life validation:** Electron app, Steam login/storage, HLAE/CS2 recording and DaVinci handoff need the Windows host with CS2/Steam installed; a minimal Windows container may not cover GPU/Steam/HLAE. Keep these separate from deterministic parse/analysis container checks.
- Start with `windows-latest` CI; add the Windows Docker/demo-corpus harness when real demos are available and static-first work needs runtime confirmation (ADR-0017).

## Validation scope for the fork

- Core parser/analysis tests (pure JS + native addon).
- Electron smoke/start test if feasible.
- Installer packaging once release/rebranding is ready.
- Keep CI fast; this is a small friend tool, not a production matrix.
- **Static-first phase (ADR-0017):** real Steam login/storage, real friendly-demo parsing/analysis, HLAE/CS2 recording and DaVinci handoff validation are deferred. Until then, rely on source study/references, unit tests/fixtures and CI; label runtime assumptions as unverified.
- **Local demo corpus:** `/demos/` is gitignored (`*.dem`/`*.dem.info` also ignored); user supplies real demos for Windows/host or Windows-container parse/analysis inspection. Never commit real demos.
- **Windows real-life validation:** depends on running under Windows with CS2 installed (this machine has it; friend's build is Windows-oriented). Parse/analysis inspection can use a Windows Docker image; full app/Steam/HLAE validation uses the Windows host.

## Open questions

- Windows installer build is planned in GitHub Actions on tagged releases (ADR-0018); exact signing/attestation/artifact details are open (GitHub OIDC provenance is the baseline).
- How do we validate HLAE/CS2 recording in CI? (Probably not automatable; manual smoke test on Windows host, deferred per ADR-0017.)
- What Windows Docker image/harness should parse `/demos/` and output inspectable normalized facts? (Needs Windows host/runner with Windows containers enabled.)
- Do we keep Rust `replay/` and add `cargo check/build` to CI? It stays as an inherited feature; no Cargo CI by default unless we touch it.
