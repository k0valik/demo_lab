# fork_docs — k0valik/demo_lab fork documentation

This folder records the fork plan, decisions and working notes. It is intentionally lightweight: short docs, short ADRs, no corporate process.

## Start here

- [`TODO.md`](TODO.md) — ordered, checkable work list.
- [`product-direction.md`](product-direction.md) — centralized "my CS2" app with active development focused on demo review/highlight intelligence for friendlies; DaVinci Resolve is the external editor.
- [`localization.md`](localization.md) — English/Hungarian UI, editable bilingual word file (`src/locales/en-hu.json`), system-language start, Hunglish glossary and screenshot checks.
- [`ui_improvements_check.md`](ui_improvements_check.md) — screenshot-based UI/UX review backlog for Overview, Matches, Highlights, Maps and Downloads.
- [`highlight-pipeline.md`](highlight-pipeline.md) — raw facts → derived signals → moment/sequence candidates → clip segments, team-wide roster generation, scoring/feedback design.
- [`aim-metrics.md`](aim-metrics.md) — aim/TTD/reaction/crosshair metric definitions, audited fixes (kill-tick on-target, FOV freshness, target-specific reactions, gun-only strict TTD, real velocity, radar fallback suppression, cache invalidation), validation on 7 local demos and signals ready for future cross-demo comparison.
- [`ggsc-transplant-plan.md`](ggsc-transplant-plan.md) — clean-room inventory/triage of old `k0valik/GGSC_MVP` (economy/GSI/vision primitives) and validated CS2 rules/evidence on 12 local demos; revised for the live-first Rust-sidecar direction (no implementation yet).
- [`ggsc-live-architecture.md`](ggsc-live-architecture.md) — implementation handover for the live-first Gegenschlag Rust sidecar + DemoLab integration: `cs2-gsi` reuse decision, repo/module layout, GSI/cfg coexistence, raw session/replay format, economy/suggestions/provenance seams, vision stubs, NDJSON protocol, top-level Economy tab + pop-out window, CI/tests, slices/acceptance and reviewer checkpoints.
- [`economy-live-integration.md`](economy-live-integration.md) — implemented DemoLab Live Economy integration: Gegenschlag NDJSON client/service/pop-out/IPC/preload, top-level Economy live page + manual overrides/provenance, round ledger/history/replay/suggestions/enemy priors/loadout, OBS display-capture UI/guards, generic economy foundation (estimate/forecast/observe/strategy/adaptive/vision stub) and iteration 3/4 calibrated forecasts/6-class outcomes/player-aware post-match smoothing; contract mirror/sync/fake tests, real-engine + Electron/Linux smoke evidence and committed artifacts under [`artifacts/live-economy-slice2/`](artifacts/live-economy-slice2/), [`artifacts/live-economy-capture/`](artifacts/live-economy-capture/) and [`artifacts/live-economy-foundation/`](artifacts/live-economy-foundation/).
- [`community-baseline.md`](community-baseline.md) — local-corpus baseline (pooled local demos, geometry-only), robust percentiles/MAD, snap/aim-lock kinematics (AIM v3), player comparison cards, multi-signal review flags integrated into highlights/queue/recording/export, 7-vs-12-demo validation and future pro-aggregator/visibility seams.
- [`highlight-recommendation-design.md`](highlight-recommendation-design.md) — agreed design for moments, event-indexed state, evidence/confidence, ranking, soft coverage and the 25-moment evaluation set.
- [`clip-camera-presets.md`](clip-camera-presets.md) — per-clip camera/death-cam/slow-motion presets: Slice 4A/4B/4C implementation notes, Slice 4D Windows/HLAE validation checklist and the HLAE/mirv-script constraints learned during POV targeting (`post-zoom` deferred).
- [`clip-preview-3d.md`](clip-preview-3d.md) — local animated 3D blockout look-ahead for queued clip/preset selection: preview plan/camera timeline, deterministic SVG frame renderer, Preview modal UI, validation results and deferred real-map/sidecar-planner/Windows work.
- [`clip-preview-map-export.md`](clip-preview-map-export.md) — local-only cached `map.bin` S3D2 format/provider notes and manual CS2 → Source 2 Viewer → FragLight `slim-map.cjs` export workflow; remaining real-asset validation steps (no bundled/downloaded assets).
- [`mirv-transplant-plan.md`](mirv-transplant-plan.md) — `mirv_*`/HLAE capability inventory (sidecar-used, FragLight GUI-only, SourceMVM/prior-art custom-hook), porting architecture/passes/tests/pin workflow, declarative DemoLab preset/UI mapping, phased roadmap (Slice 5 first) and Windows/HLAE validation checklist.
- [`prior-art-moviemaking-features.md`](prior-art-moviemaking-features.md) — clean-room matrix of moviemaking/highlight ideas from SourceMVM (MIT concepts only), CS2-insight-agent (reference-only), takesense (AGPL reference-only) and FragLight: feature evidence, semantic value, feasibility (preset-only / clean-room pinned HLAE / custom-hook / never), risk and phase.
- [`windows-runtime-validation.md`](windows-runtime-validation.md) — pending manual Windows/CS2/HLAE validation checklist for packed/unpacked launch, recording queue, POV/spec lock, effects/camera presets (4D), keepRaw/failure preservation, cancel/shutdown, explicit asset updates and helper staging.
- [`review-workflow.md`](review-workflow.md) — end-to-end friend workflow: local demo ingestion, review UI, clip queue, editor-oriented handoff.
- [`editor-handoff.md`](editor-handoff.md) — implemented local editor-oriented handoff bundle: edit sheet (Markdown/self-contained HTML), JSON schema/CSV, acts/roles/groups/edit notes, duplicate/overlap flags, Clips UI + CLI export.
- [`replay-and-maps.md`](replay-and-maps.md) — 2D radar replay/map coverage, inherited 3D viewer status, geometry/visibility caveats.
- [`architecture.md`](architecture.md) — brief map of the current codebase and runtime architecture.
- [`rebranding.md`](rebranding.md) — detaching from upstream and k0valik naming.
- [`dependencies.md`](dependencies.md) — scanner findings, versions to bump, Dependabot/Renovate policy.
- [`remove-list.md`](remove-list.md) — confirmed removals (CS.Money, FACEIT, upstream updater) and retained inherited features.
- [`development-policy.md`](development-policy.md) — rapid iteration, breaking changes accepted, inherited-feature freeze.
- [`tooling.md`](tooling.md) — pnpm, Dependabot, oxlint/oxfmt, lint-staged hooks, CI workflow.
- **Version pinning:** exact versions everywhere, no ranges; HLAE pinned by exact release + SHA-256 (ADR-0009).
- [`demoparser.md`](demoparser.md) — parser integration strategy, pinning and rebuild plan.
- [`ci-validation.md`](ci-validation.md) — Windows validation, GitHub Actions, Docker/CI options.
- [`web-exposure.md`](web-exposure.md) — investigation: can the app become an HTTPS page hosted in Docker? (deferred)
- [`hltv-rating.md`](hltv-rating.md) — HLTV-style Rating 2.0 reconstruction: flashed.gg formula provenance, KAST/ADR calibration against archived HLTV pages, UI labels/thresholds and known approximations.
- [`references.md`](references.md) — static-first research log: CS2/Half-Life wikis, known CS2 repos, local demoparser upstream clone, prior-art repos.
- [`ocr-inference-validation.md`](ocr-inference-validation.md) — pointer to the canonical PP-OCRv6 small/medium OCR validation runbook/tree now living in the Gegenschlag sidecar repo (`docs/ocr-inference-validation.md`, `scripts/ocr/`); summarizes the validated `ocr-rs` fork + pinned prebuilt MNN 3.6.1 baseline.
- [`monolith-decomposition-plan.md`](monolith-decomposition-plan.md) — staged, behavior-identical decomposition plan for `src/main.js` and `src/renderer/app.js`: section/state/IPC maps, hidden global/DOM/perf/screenshot contracts, source-slicing test migration table, renderer R0–R8/main M0–M7/perf-UI P1–P3 sequence, perf gates, rollback/stop conditions, review checklist and next-agent handoff (R0 `142987f`, M0 `adbdad3` landed).
- [`runtime-performance.md`](runtime-performance.md) — runtime UI/UX performance audit: instrumentation/harness, hot paths fixed (renderer i18n/DOM/reflow, Highlight studio, main demo-list/candidate-pool reads, radar loop, idle polling), before/after measurements and Electron-as-Node helper evaluation (rejected on runtime metrics).
- [`dependency-maintenance.md`](dependency-maintenance.md) — **authoritative** dependency/release/recording-asset model: what ships in a DemoLab release, what the sidecar downloads (HLAE/FFmpeg), pin locations, maintainer bump workflow, update UI and bundle contents. Read before any release/pin bump; maintainer upstream check: `node scripts/check-recording-assets.js`.
- [`runtime-dependencies.md`](runtime-dependencies.md) — unified runtime dependency architecture/status: manifest/probes/store, verified `builtin-download`, Dependency Center/chips, onboarding/post-update/geometry consent UX, generic feature preflight, centralized `runtimePaths.js` resolution and staged remaining work (component release-artifact delivery, sub-pin retirement, Windows validation); companion inventory/validation artifacts in [`artifacts/runtime-dependencies/`](artifacts/runtime-dependencies/).
- [`cross-repo-ci.md`](cross-repo-ci.md) — cross-repo CI hardening/collaboration architecture (2026-12-25): dependency/collaboration graph (`artifacts/cross-repo/dependency-graph.json`), hidden coupling/duplicate pins/silent-skip findings, unified manifest drift validation, pinned FragLight/Gegenschlag checkout contract checks in DemoLab CI, owning-repo exported contracts (`contracts/demolab-contract.json` + checks in both component repos), tag-gated release workflow scaffolds with OIDC attestation/release-pin candidates, upstream-watch reporting, automated vs manual/approval-gated release flow and open decisions.
- [`packaging-release.md`](packaging-release.md) — planned Windows build CI, tagged GitHub releases, GitHub OIDC verified build provenance/attestations and release artifacts.
- [`linux-support.md`](linux-support.md) — dual-OS design: Linux validation target, path discovery, capability gating and Linux build plan (design only; execute after compaction).

## Audit reports

- [`reviews/2026-12-24-local-ci-validation-feasibility.md`](reviews/2026-12-24-local-ci-validation-feasibility.md) — what was validated locally with the three real ESL Pro League demos (cache/inferno/dust2) and what CI can/cannot cover without Windows/CS2/HLAE.
- [`reviews/2026-12-24-fork-audit.md`](reviews/2026-12-24-fork-audit.md) — FragLight fork (`b2541b2..1252634`) handoff audit: verified claims, divergences/risks, test gaps (findings addressed in `ca9544f..727a0b1`).
- [`reviews/2026-12-24-feature-audit.md`](reviews/2026-12-24-feature-audit.md) — DemoLab feature branch (`12ae248..7c29652`) handoff audit: verified claims, divergences/risks, test gaps (findings addressed in `63690c6`/`9264b70` + `727a0b1` pin reconciliation).

## ADRs

- [`adr/0001-fork-detachment-and-rebranding.md`](adr/0001-fork-detachment-and-rebranding.md) — accepted
- [`adr/0002-development-posture.md`](adr/0002-development-posture.md) — accepted: no backwards compatibility; derived data is disposable
- [`adr/0003-dependency-updates.md`](adr/0003-dependency-updates.md) — accepted: Dependabot; keep Steam stack/overrides
- [`adr/0004-strip-upstream-features.md`](adr/0004-strip-upstream-features.md) — accepted: CS.Money, FACEIT, upstream updater only
- [`adr/0005-product-direction.md`](adr/0005-product-direction.md) — accepted: centralized CS2 app focused on demo intelligence
- [`adr/0006-demoparser-rebuild.md`](adr/0006-demoparser-rebuild.md) — accepted: keep Rust NAPI + adapter seam; rebuild plan proposed
- [`adr/0007-ci-windows-validation.md`](adr/0007-ci-windows-validation.md) — accepted: pnpm/oxlint CI baseline implemented
- [`adr/0008-web-exposure.md`](adr/0008-web-exposure.md) — investigation only, deferred
- [`adr/0009-version-pinning.md`](adr/0009-version-pinning.md) — accepted: exact pins everywhere, including HLAE
- [`adr/0010-analysis-pipeline-and-data-model.md`](adr/0010-analysis-pipeline-and-data-model.md) — accepted direction: recomputation-first pipeline
- [`adr/0011-highlight-candidates-and-ranking.md`](adr/0011-highlight-candidates-and-ranking.md) — accepted direction; scoring details open
- [`adr/0012-2d-replay-and-map-strategy.md`](adr/0012-2d-replay-and-map-strategy.md) — accepted: keep 2D radar replay; 3D replay viewer unfrozen/first-party intended work (updated 2026-12-25)
- [`adr/0013-local-demo-ingestion-and-archive.md`](adr/0013-local-demo-ingestion-and-archive.md) — accepted: local folder scanning + Steam download/login retained; app-managed archive workflow dropped (2026-12-24)
- [`adr/0014-davinci-handoff-and-export.md`](adr/0014-davinci-handoff-and-export.md) — accepted: clips + metadata for DaVinci; inherited sharing stays
- [`adr/0015-active-development-focus.md`](adr/0015-active-development-focus.md) — accepted: centralized app, demo-intelligence focus, inherited-feature freeze
- [`adr/0016-team-wide-highlight-generation.md`](adr/0016-team-wide-highlight-generation.md) — accepted direction: generate/review/record highlights for all tracked team players, not only logged-in user
- [`adr/0017-static-first-validation.md`](adr/0017-static-first-validation.md) — accepted: static-first development/reference-driven validation; real-life Steam/app validation delayed
- [`adr/0018-windows-build-release-oidc.md`](adr/0018-windows-build-release-oidc.md) — accepted direction: Windows build CI on tags, GitHub OIDC verified build/attestation, tagged releases on `k0valik/demo_lab`
- [`adr/0019-localization-and-system-language.md`](adr/0019-localization-and-system-language.md) — implemented: EN/HU dual language with i18next and one editable bilingual catalog, Settings + top-bar switch, system-language start (Hungarian OS → Hungarian)
- [`adr/0020-recording-engine-handoff.md`](adr/0020-recording-engine-handoff.md) — accepted: recording delegated to FragLight sidecar
- [`adr/0021-economy-intelligence-plan.md`](adr/0021-economy-intelligence-plan.md) — **accepted direction (revised 2026-12-25)**: live-first clean-room Rust `Gegenschlag` sidecar feeding a new top-level DemoLab Economy live tab + pop-out window; manual-only/vision-stub boundaries; rules/suggestions in scope

## Status snapshot (2026-12-22)

- Upstream baseline: `0e860b4` (Ze-Chr0ME/demo_lab WIP commit).
- Static vetting: no malware or credential exfiltration found in repo source. The two repo-vet `SIG-*` findings are false positives. Dependency CVEs and the upstream auto-updater are the real follow-ups.
- Version policy: exact pins only; no ranges, no `latest`. HLAE gets an exact version + SHA-256.
- Bootstrap baseline: pnpm lockfile + 7-day release-age policy, Dependabot, oxlint/oxfmt, lint-staged pre-commit hook, Windows/Linux CI, CodeQL, Dependency Review, clean `pnpm audit`. See [`tooling.md`](tooling.md).
- Scope/design baseline: centralized "my CS2" app; active development on demo parsing/intelligence/highlights; highlights generated for all tracked roster players (3–5 team), not only the logged-in user (ADR-0016); only CS.Money + FACEIT (+ upstream updater detachment) removed; Steam login/inventory/comparison and other inherited features retained/frozen (ADR-0015). No product/app features have been stripped or implemented yet.
- Validation mode: static-first (ADR-0017). Real Steam login/app/CS2/HLAE validation is delayed and must run under Windows (CS2 installed on the Windows host; Windows Docker image can parse `/demos/` for inspection); real CS2 demos go in gitignored `/demos/` and are never committed. Research is tracked in [`references.md`](references.md).
- Release (ADR-0018): `.github/workflows/release.yml` on `v*` tags builds the NSIS installer on `windows-latest` (FFmpeg fetched + verified, HLAE bundled, demoparser hashes checked), attests it with GitHub OIDC build provenance, uploads `SHA256SUMS` + attestation bundle, and publishes a GitHub Release on `k0valik/demo_lab`; `workflow_dispatch` is build-only. **First release `v1.0.0` published on 2026-12-22** (dry-run + tagged run succeeded; release asset SHA-256 matched `SHA256SUMS`, `gh attestation verify` passed). Windows install/runtime validation still deferred. Authenticode optional/deferred.

- [`run-summary-2026-12-26.md`](run-summary-2026-12-26.md) — reconciled overnight multi-agent run summary (economy/vision/dependencies/decomposition/QA, endpoint pins, verification, remaining blockers).
