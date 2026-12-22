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
- Rust `cargo fmt --check`, `cargo clippy`, `cargo audit` only if we start touching `replay/`; the 3D viewer is inherited/frozen and not an active development target.
- Installer build artifact/upload once packaging is stabilized.

## Windows Docker container?

- Linux cannot run Windows containers. A Windows Docker container requires a Windows host/runner with Windows containers enabled.
- GitHub-hosted `windows-latest` runners can run Windows processes directly; Docker Windows containers are usually unnecessary unless we need a clean reproducible Windows build environment.
- Start with `windows-latest`; revisit Windows containers only if builds need isolation/reproducibility beyond a clean runner.

## Validation scope for the fork

- Core parser/analysis tests (pure JS + native addon).
- Electron smoke/start test if feasible.
- Installer packaging once release/rebranding is ready.
- Keep CI fast; this is a small friend tool, not a production matrix.
- **Static-first phase (ADR-0017):** real Steam login/storage, real friendly-demo parsing/analysis, HLAE/CS2 recording and DaVinci handoff validation are deferred. Until then, rely on source study/references, unit tests/fixtures and CI; label runtime assumptions as unverified.

## Open questions

- Do we build the Windows installer in CI or locally on a Windows machine?
- How do we validate HLAE/CS2 recording in CI? (Probably not automatable; manual smoke test on Windows, deferred per ADR-0017.)
- Do we keep Rust `replay/` and add `cargo check/build` to CI? It stays as an inherited feature; no Cargo CI by default unless we touch it.
