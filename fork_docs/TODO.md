# TODO

Ordered working list. Check items off as they land; keep it short.

## Phase 0 — planning baseline

- [x] Unzip and review the repo-vet bundle.
- [x] Record architecture, vetting outcome, dependency findings and fork plan in `fork_docs/`.
- [ ] Confirm final product/display name and whether the app keeps the `DemoLab` name or becomes a k0valik-branded name.
- [ ] Confirm the removal list in [`remove-list.md`](remove-list.md) (especially inventory/investments, Steam storage login, training, gallery/sharing, Rust viewer).

## Phase 1 — detach and rebrand

- [ ] Add a short fork note to `README.md` (fork of `Ze-Chr0ME/demo_lab`, maintained by `k0valik`, detached, no upstream compatibility/support).
- [ ] Point the auto-updater at `k0valik/demo_lab` **or disable it entirely** before any packaged build. Never leave it pointing at upstream.
- [ ] Update `package.json` / `package-lock.json` identity: `name`, `author`, `repository`, `build.appId`, `productName`, shortcut/artifact names (final naming TBD).
- [ ] Update `scripts/release.js` (uses updater `REPO`/title) and `src/main.js` `shell:github` link.
- [ ] Decide whether to rename userData (`%APPDATA%\cs2-demolab`) and output folder names. No migration code unless explicitly wanted; few users, no backwards compatibility.
- [ ] Update functional upstream URLs only where needed (gallery/GitHub Pages if kept, docs links). Docs can retain upstream naming; do not mass-replace history/README prose.
- [ ] Remove or repoint `docs/share` / gallery URLs if the gallery feature is kept or stripped.

## Phase 2 — dependencies and automation

- [x] Choose Dependabot (native GitHub, supports pnpm lockfile); config for npm, Cargo (`/replay`) and GitHub Actions in `.github/dependabot.yml`.
- [x] Convert direct dependencies to exact pins (npm exact; lockfile committed). See ADR-0009.
- [x] Switch repo from npm to pnpm (`packageManager`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` with 7-day `minimumReleaseAge`).
- [x] Add oxlint/oxfmt configs + scripts, simple-git-hooks + lint-staged pre-commit hook, and Windows/Linux CI workflow.
- [x] Pin `electron` to `44.9.1` and add exact overrides `adm-zip 0.6.1`, `steam-appticket 2.0.1`, `protobufjs 7.6.6`; `pnpm audit --audit-level high` is clean.
- [x] Add blocking `pnpm audit --audit-level high` CI job.
- [x] Push to GitHub so Dependabot/CI/CodeQL/dependency-review run (remote `main` at `0b7ee8a`; pushing works via user `GH_TOKEN`, never print credentials).
- [ ] Check the first CI/CodeQL/Dependabot runs after push and resolve any failures.
- [ ] Pin HLAE to an exact release version + archive SHA-256; remove `releases/latest` / size-only update behavior.
- [ ] Remove Steam storage-unit login if not wanted, which lets us drop `steam-user`, `globaloffensive`, `steam-session` and the `adm-zip` / `protobufjs` overrides.
- [ ] If Steam storage login stays: manually smoke-test real Steam login/storage flow with `steam-appticket 2.0.1` override.
- [ ] Let Dependabot handle future bumps; verify its PRs pass `pnpm check` + audit.

## Phase 3 — strip upstream features

- [ ] Remove CS.Money integration (`csmoneyHistory.js`, CS.Money site capture path, UI/IPC/settings/tests).
- [ ] Remove FACEIT integration (`faceit.js`, main/preload/settings/renderer references, downloader source, notifications).
- [ ] Disable/remove upstream auto-updater and HLAE auto-update unless explicitly kept with hash verification.
- [ ] Remove other confirmed out-of-scope features from [`remove-list.md`](remove-list.md), including their tests, IPC handlers, preload methods and dependencies.
- [ ] Clean dead code and unused dependencies immediately after removals (no compatibility shims).

## Phase 4 — new product direction

- [ ] Write ADRs for the core review flow and data model (demo ingestion, match library, review view, highlight selection, clip queue, export).
- [ ] Split the monolithic `src/main.js` and renderer `app.js` into domain modules around demo parsing/review/highlights.
- [ ] Decide whether downloads stay (Steam GC/Community) or whether local demo folders are the only ingestion path initially.
- [ ] Define the friendly-game highlight workflow end to end and remove UI that does not serve it.

## Phase 5 — demoparser, CI, web investigation

- [ ] Pick a later `LaihoE/demoparser` checkout, rebuild the native parser reproducibly, and remove/replace the vendored prebuilt binary. See [`demoparser.md`](demoparser.md).
- [ ] Add Windows GitHub Actions validation (tests + build) and decide whether Windows Docker containers add value. See [`ci-validation.md`](ci-validation.md).
- [ ] Spike the headless-core + browser-UI split to see whether Linux/Docker HTTPS review is worth it. See [`web-exposure.md`](web-exposure.md).

## Later / keep in mind

- [ ] Rust `replay/` is WIP and does not compile per upstream commit message. Either defer, fix, or remove; if kept, revisit unmaintained crate advisories.
- [ ] Add license/security policy only if the fork is made public and it actually matters.
- [ ] Re-scan after major changes; the original repo-vet assessment expires 2026-12-29.
