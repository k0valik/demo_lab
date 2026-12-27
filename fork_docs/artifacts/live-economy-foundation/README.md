# Live Economy foundation artifacts (slice 5 + iteration 3/4)

Deterministic headless Electron/Xvfb screenshots and compact pop-out evidence generated from checked-in protocol/iteration4 fixtures, not from a live CS2/GSI session.

- `1100x680/` and `1920x1080/`: Economy page, detail, replay, OBS capture, generic foundation, calibrated forecast (`economy-foundation-forecast`), player-aware smoothing (`economy-foundation-smooth`) and adaptive/observations.
- `1100x680/*-hu.png`: Hungarian (EN/HU) screenshots for foundation, calibrated forecast, player smoothing and adaptive cards.
- `popout/`: real compact always-on-top `EconomyPopout` smoke (`popout.png`, `popout-foundation.png`, `popout-evidence.json`, `popout-smoke.log`) showing calibrated forecast metadata/6-class probabilities in the compact card.
- `smoke-summary.json`: test/check/smoke summary, commands and limitations.
- `real-engine-pre-iteration4-smoke.log`: local sibling debug binary run (predates iteration 2/4; strict default checks are skipped via `DEMOLAB_SMOKE_ALLOW_PRE_ITER2=1`). `real-engine-pre-iteration2-smoke.log` is the earlier historical run.

Reproduce: `node scripts/smoke-economy-electron.js --out <dir>` (runs `scripts/screenshots.js --direct ...` and `scripts/economy-popout-smoke.js` under Xvfb). Strict real-engine Linux smoke: `DEMOLAB_GEGENSCHLAG_ENGINE=<pinned 02a9b51 binary> node scripts/smoke-gegenschlag.js`.
