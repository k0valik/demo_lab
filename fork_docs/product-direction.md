# Product direction — demo review + highlights for friendlies

Status: accepted direction (ADR-0005). This will expand into several follow-up ADRs.

## Goal

A central app for our friend group to review our friendly CS2 demos and make highlights without fighting the upstream tool's unrelated features.

The core job:

1. Get our demos in (local folder first; Steam/Community downloads optional).
2. Parse each demo once and keep useful facts.
3. Let the friend review matches easily: match list, scoreboard/stats, rounds/timeline, kills/deaths, 2D replay and highlight candidates.
4. Pick moments and generate clips reliably (HLAE/CS2 recording + ffmpeg on Windows).
5. Keep a simple clip library / export path so he can actually use the highlights.

## Likely scope (initial)

- Demo library / ingestion from local folders and CS2 replays folder.
- Match review UI focused on friendly games (who played, result, notable moments).
- Highlight detection + ranking + manual selection/queue.
- Recording/clipping pipeline (existing HLAE/recorder/ffmpeg code is the base).
- Simple clip library and export.
- Optional: friend group / player comparison, aim/integrity/2D replay views if they help review.

## Non-goals (initial)

- Skins/trading/investments/inventory/storage units.
- CS.Money / CSFloat / Skinport / FACEIT / marketplace scraping.
- Training drills, scenarios, lineup library, bot brains, GSI training server.
- Public gallery hosting / share codes / catbox/qu.ax publishing.
- HLTV pro stats / broad pro analytics.
- 3D Rust replay unless it becomes central to review.
- Backwards compatibility with upstream data/settings/share codes.

## Architecture implications

- `src/main.js` and `src/renderer/app.js` are monoliths with a huge IPC surface; split around domain modules (demos/library, review, highlights, recording, settings).
- Keep the parser/analysis core headless so it can later run under a Linux dev server/Docker for review (see [`web-exposure.md`](web-exposure.md)).
- Recording remains Windows-specific (HLAE/CS2/ffmpeg); review/parsing can be cross-platform.
- Data model can be reset freely; no schema versioning/migration burden.

## Open questions

- Does the friend use this as a Windows desktop app only, or should he open a browser page against a local/LAN server?
- Which ingestion sources are needed: local `.dem` folders only, or Steam match downloads too?
- Does recording happen on the friend's PC, or does the developer pre-generate clips?
- What is the minimal review screen? Match list → match summary → highlights → clip queue?
- Do we keep any of the 2D replay / aim / integrity views, or start with a lean scoreboard + highlight list?
- How are clips shared with the group? Local files/folder sync, or a small hosted page later?

## Follow-up ADR backlog

- Data model and storage layout for demo library + derived facts.
- Ingestion (local folders vs Steam GC/Community).
- Highlight scoring/selection UX and config.
- Recording queue and clip export.
- Review UI information architecture.
- Headless core / web UI split (if pursued).
- Packaging/release and exact-pinned HLAE/ffmpeg toolchain.
