# ADR-0021: Clean-room economy intelligence in DemoLab (proposed)

- **Status:** Proposed — pending user decision; no implementation started (design/exploration only).
- **Related:** [`../ggsc-transplant-plan.md`](../ggsc-transplant-plan.md), [`../architecture.md`](../architecture.md), ADR-0010 (recomputation-first analysis), ADR-0017 (static-first validation), ADR-0020 (FragLight sidecar).

## Context

The abandoned `k0valik/GGSC_MVP` C# experiment ("Gegenschlag") proposed an economy/strategy assistant built from GSI, OCR/vision, Monte Carlo buy forecasting, Bayesian feedback and drop suggestions. Its actual repository contains some useful primitives/ideas but is unvalidated in key places (empty templates/prices in default config, stubbed scoreboard OCR, 202/359 tests skipped, broken force-first buy classifier/OT/CT-bonus code, unused Bayesian updater, no UI/persistence project). It is the user's own project; its default GPLv3 file is not a blocker, but the new work is a clean-room rewrite of ideas/semantics only, not a code/asset/model port.

DemoLab already has parse-once demo facts (`demo.js`/`store.js`/`parseWorker.js`), identity by SteamID64, an existing match **Economy** tab (`economy.js`/`insights.js`), a local GSI server in `training.js`, and established derived-cache, EN/HU, validation and sidecar patterns. On the 12 local demos (249 rounds, 1,647 kills) a clean-room round-income rule model reproduces 2,365/2,370 next-round player cash transitions (99.8%) and 1,222/1,222 loss-bonus observations; affordability-based buy prediction topped out around 65% 4-class accuracy because teams intentionally save/force-buy even when they can afford more.

## Decision (recommended)

1. **Product shape**: add grounding-first economy intelligence to the existing DemoLab Electron app, starting with a **post-match/demo-driven economy ledger and buy analysis** in the existing match Economy view (no standalone replacement product/overlay).
2. **MVP architecture**: pure, deterministic **Node modules** under `src/lib/economy/` (rules, ledger, loadout/template classification; optional seeded forecast later), fed by a lazy versioned raw-facts worker pass and derived at read time/cached in `store.derived`; thin IPC + a focused renderer module; all new UI strings in `src/locales/en-hu.json`. No new npm/native dependencies, models, assets, network calls or parser.
3. **No Rust sidecar now**: do not couple this to FragLight or the replay viewer; evaluate a separate sidecar only if a later live-vision/capture or heavy-simulation need justifies its packaging/protocol cost. Keep the pure DTO contracts JSON-serialisable so they can move behind an NDJSON sidecar later without changing the app model.
4. **Honest scope**: live enemy economy/buy forecasting from GSI alone is not supportable (GSI lacks enemy money/equipment/killfeed; teammates are limited). Live local/team-economy companion and vision-assisted reconciliation are optional later phases, requiring real Windows GSI capture and evidence-backed local frame/OCR evaluation against demo ground truth. No memory reading, process hooks, input simulation, hidden network or copied old models/assets.
5. **Rules/validation**: rules and prices are versioned data verified against real demos; unit tests cover synthetic fixtures; an opt-in real-demo validation script (like existing validate scripts) checks reconstruction on gitignored demos/eval artifacts. Behavioral buy-intent priors/calibration and drop/strategy suggestions are deferred until needed and validated.

## Consequences

- Immediate value is a transparent, explainable, validated economy breakdown for every parsed demo inside the existing app, reusable by future live/vision features without a rewrite.
- `main.js`/renderer growth stays controlled through a focused domain module/IPC seam; raw facts remain separate from derived thresholds/views so scoring changes never re-parse `.dem` files.
- No new installer size, toolchain, pin or security surface for the MVP.
- Open user decisions: MVP-first vs live/vision priority, Node vs Rust-sidecar preference, real GSI capture availability, UI placement (existing Economy tab vs new dashboard), rule/price ownership and drop/strategy scope (see plan section 7).
