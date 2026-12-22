# ADR-0005: Product direction — friendly demo review and highlights

- **Status:** accepted direction
- **Date:** 2026-12-22

## Context

The app should become a small central utility for our friend group: review our friendly CS2 demos and make highlights easily. Upstream's broad feature set (investments, marketplaces, training, social gallery, etc.) distracts from that.

## Decision

Focus the fork on:

1. Getting our demos in (local folders first; downloads optional).
2. Parsing each demo once into useful facts.
3. A clear match-review workflow (match list, scoreboard/stats, rounds/timeline, kills/deaths, highlight candidates; 2D replay/aim/integrity only if useful).
4. Selecting/queueing highlights and recording clips (HLAE/CS2 + ffmpeg on Windows).
5. Simple clip library/export so the friend can use the highlights.

Explicit non-goals for now: trading/inventory/investments, marketplaces, FACEIT, training/scenarios/lineups, public gallery hosting, HLTV pro stats, 3D Rust replay, backwards compatibility.

This direction will generate several follow-up ADRs (data model, ingestion, highlight scoring/UX, recording queue/export, review UI, possible headless/web split).

## Consequences

- Feature removals in ADR-0004 are justified by this direction.
- `main.js` and `renderer/app.js` need decomposition around the new domains.
- Core parsing/analysis should stay headless-capable to keep the Linux/Docker review option open.

## See also

- [`../product-direction.md`](../product-direction.md)
