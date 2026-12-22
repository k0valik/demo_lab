# TODO

Live status and router for the fork. Check items off as they land; keep it short. ADRs/design docs are point-in-time records and are only updated for substantial decision changes.

## Phase 0 — planning baseline

- [x] Unzip and review the repo-vet bundle.
- [x] Record architecture, vetting outcome, dependency findings and fork plan in `fork_docs/`.
- [x] Document intended product scope, highlight pipeline/candidate model, team-wide roster generation, review workflow, replay/map strategy and clip handoff (ADRs 0010–0016 + design docs).
- [x] Confirm product name stays `DemoLab` / `CS2 DemoLab` (no k0valik-branded rename).
- [x] Confirm removal scope: CS.Money, FACEIT, and upstream auto-updater detachment only; keep Steam login/inventory/user comparison and other inherited features (ADR-0004/0015).

## Phase 1 — detach and rebrand

- [x] Add a short fork note to `README.md` (fork of `Ze-Chr0ME/demo_lab`, maintained by `k0valik`, detached, no upstream compatibility/support).
- [x] Point the auto-updater at `k0valik/demo_lab` (repointed; never upstream. Decide whether to disable it before the first release).
- [x] Update `package.json` / `pnpm-lock.yaml` ownership identity: `author`/`repository` set to `k0valik`; `name`, `appId`, `productName`, shortcut/artifact names kept as DemoLab.
- [x] Update `scripts/release.js` (uses updater `REPO`/title) and `src/main.js` `shell:github` link.
- [x] Keep `%APPDATA%\cs2-demolab` and existing output folder names; no migration code.
- [x] Update functional upstream URLs only where needed (gallery/GitHub Pages, docs pages and main GitHub link); historical attribution remains in README/AGENTS/fork_docs.

## Phase 2 — dependencies and automation

- [x] Choose Dependabot (native GitHub, supports pnpm lockfile); config for npm, Cargo (`/replay`) and GitHub Actions in `.github/dependabot.yml`.
- [x] Convert direct dependencies to exact pins (npm exact; lockfile committed). See ADR-0009.
- [x] Switch repo from npm to pnpm (`packageManager`, `pnpm-lock.yaml`, `pnpm-workspace.yaml` with 7-day `minimumReleaseAge`).
- [x] Add oxlint/oxfmt configs + scripts, simple-git-hooks + lint-staged pre-commit hook, and Windows/Linux CI workflow.
- [x] Pin `electron` to `44.9.1` and add exact overrides `adm-zip 0.6.1`, `steam-appticket 2.0.1`, `protobufjs 7.6.6`; `pnpm audit --audit-level high` is clean.
- [x] Add blocking `pnpm audit --audit-level high` CI job.
- [x] Push to GitHub so Dependabot/CI/CodeQL/dependency-review run (remote `main` at `0b7ee8a`; pushing works via user `GH_TOKEN`, never print credentials).
- [ ] Check the first CI/CodeQL/Dependabot runs after push and resolve any failures.
- [x] Pin HLAE to `v2.193.2` + archive SHA-256 (`44eec643…e0dd86`); removed `releases/latest` and size-only acceptance.
- [ ] Deferred until real-life validation (ADR-0017): manually smoke-test real Steam login/storage flow with the `steam-appticket 2.0.1` override (Steam login/inventory/download remain per ADR-0015). Until then, study upstream source/tests statically and keep tests/mocks green.
- [ ] Let Dependabot handle future bumps; verify its PRs pass `pnpm check` + audit.

## Phase 3 — narrow removal scope

- [x] Remove CS.Money integration (`csmoneyHistory.js`, CS.Money site capture path, investments UI/IPC/settings/tests, screenshot/docs).
- [x] Remove FACEIT integration (`faceit.js`, main/preload/settings/renderer references, downloader source, notifications, profile row/modal, Compare FACEIT benchmarks, UI cards/tabs, styles, tests).
- [x] Ensure auto-updater never targets upstream (`k0valik/demo_lab` only; disable decision remains in Phase 6).
- [ ] Keep retained inherited features working: Steam storage login, inventory/investments/marketplaces, user comparison, Steam GC/Community download, training/scenarios, gallery/sharing, HLTV, 3D viewer, themes. Do not iterate/redesign them unless they block core work or have a security issue (ADR-0015).
- [x] Clean dead code/deps specific to CS.Money/FACEIT only; keep Steam dependency stack and overrides.

## Phase 4 — intended review/highlight product (active focus)

- [x] Write ADRs/design docs for the analysis pipeline/candidate model, local ingestion/archive, review workflow, 2D replay/maps and clip handoff (no specific NLE required).
- [ ] Add local demo archive workflow (configurable archive folder/copy-on-import, metadata; keep local replays folder scanning + Steam download). See ADR-0013.
- [ ] Add normalized parser adapter seam around `parser.js`; keep Rust NAPI initially; fix stale `45ca85a` comment. See ADR-0006.
- [ ] Implement candidate layer (moment + sequence candidates, multiple per round, clip suggestions) alongside/evolving `highlights.js`; tests for multiple moments in one round. See ADR-0011.
- [ ] **Rework highlights from single-player/logged-in-user to team-wide tracked roster:** separate roster config from `settings.steamId`; generate candidates for all tracked players present in each demo from shared facts; update `analysis`/`buildHighlights` orchestration, `highlights:all`, `demos:list`, auto-processing summaries, renderer player filters, recording jobs/library metadata and tests for multiple tracked players/queueing. See ADR-0016.
- [ ] Add SteamID64 tracked-roster config and configurable scoring weights/thresholds; preserve existing signals and add high-value missing ones (fast multikills, first-bullet, low-health, entry, teammate/utility context).
- [ ] Add local feedback (good / not interesting / missed) and calibrate defaults on real friendly demos.
- [ ] Evolve review UI: team-wide candidate queue across all tracked players with tags/metrics/evidence/confidence/timestamps, player/team filters, jump to 2D replay/CS2, manual selection; preserve match review/aim/integrity context.
- [ ] Update recording jobs/library to consume candidate segments + metadata; keep recorded clips in the local clip library and add an optional local editor handoff manifest (JSON/CSV; no specific NLE requirement).
- [ ] Validate 2D radar map coverage against the friend group's demo corpus; add missing maps via `scripts/extract-radars.js`; confirm Rush support. See [`replay-and-maps.md`](replay-and-maps.md).
- [ ] Split monolithic `src/main.js` and renderer `app.js` into domain modules around demos/library, analysis/candidates, review, recording and settings without stripping retained features.

## Phase 5 — parser, CI, web investigation

- [ ] Clone `LaihoE/demoparser` upstream locally at an exact commit for static source study/patch work; log findings in [`references.md`](references.md).
- [ ] Pick a later `LaihoE/demoparser` checkout, rebuild the native parser reproducibly, and remove/replace the vendored prebuilt binary. See [`demoparser.md`](demoparser.md).
- [ ] Add parser rebuild validation / friendly demo corpus tests; keep Windows CI validation and decide installer build in CI. See [`ci-validation.md`](ci-validation.md). Real-demo/Steam/HLAE validation is deferred (ADR-0017).
- [x] Pin/record map geometry to awpy-data release `2000955` with `geometry.zip` SHA-256 verification; cached-mesh/offline behavior preserved and tested.
- [ ] Deferred: spike headless-core + browser-UI split only if Linux/Docker/LAN review is still worth it. See [`web-exposure.md`](web-exposure.md).

## Phase 6 — Windows build CI, tagged release and GitHub OIDC verified build (ADR-0018)

- [ ] Finalize package/build identity and rebranding (`appId`, `productName`, shortcut/artifact names, userData) before the first release.
- [ ] Add exact-pinned `electron-builder` devDependency and make `pnpm run dist`/CI use the same config; ensure ffmpeg is provided from an exact-pinned build + SHA-256 in CI.
- [ ] Decide inherited 3D replay packaging (`dust-replay.exe` extraResources; WIP/noncompiling) and whether to bundle pinned HLAE (runtime download now pinned to `2.193.2` + SHA-256; no `releases/latest`).
- [ ] Add Windows GitHub Actions release workflow on `v*` tags: verify tag matches `package.json`, run `pnpm check` + audit, build NSIS installer on `windows-latest`, generate `SHA256SUMS`/SBOM/release notes, publish GitHub Release on `k0valik/demo_lab`.
- [ ] Add GitHub OIDC artifact attestation/provenance for release artifacts (`id-token: write`, `attestations: write`, `contents: write` scoped to release job; actions pinned by SHA); verify with `gh attestation verify`; no long-lived secrets. Authenticode signing is optional/deferred.
- [ ] Rework/retire local `scripts/release.js` and updater target/behavior (disable preferred or repoint to `k0valik/demo_lab` with verified hashes); update README install/release instructions.
- [ ] Decide companion artifacts (checksums required; SBOM/attestation/portable zip/other optional; `latest.yml` only if updater kept).
- [ ] Once available, download/install/run the tagged release installer on Windows (real validation deferred per ADR-0017) and give the friend the GitHub Release link.

## Research / prior art (static-first, ADR-0017)

- [ ] Maintain [`references.md`](references.md) with CS2/Half-Life wiki pages, known CS2 repos, local `LaihoE/demoparser` (`https://github.com/LaihoE/demoparser`) clone commit and findings, and prior-art repos brought by the user (URL/commit/license/borrowed ideas).
- [ ] Cross-check parser event/property names and game semantics against references; add unit tests/fixtures where possible; mark inferred/runtime-unverified behavior.
- [ ] Keep real CS2 demos in gitignored `/demos/` (`*.dem`/`*.dem.info` also ignored); never commit real demos.
- [ ] Plan/implement Windows validation harness: Windows Docker image/container (or Windows host) parses `/demos/` and outputs inspectable normalized `demo-data`/analysis facts; Linux cannot run Windows containers.
- [ ] Real-life validation under Windows host with CS2 installed: Electron app, real Steam login/storage, HLAE/CS2 + ffmpeg recording, clip library/optional metadata export workflow.
- [ ] Deferred runtime validation backlog: real Steam login/storage, real friendly demo corpus parsing/analysis, HLAE/CS2 + ffmpeg recording, clip library/optional metadata export workflow.

## Later / keep in mind

- [ ] Rust `replay/` 3D viewer is inherited/frozen (WIP/noncompiling upstream); do not remove or add Cargo CI unless we start touching it (ADR-0015).
- [ ] Add license/security policy only if the fork is made public and it actually matters.
- [ ] Re-scan after major changes; the original repo-vet assessment expires 2026-12-29.
