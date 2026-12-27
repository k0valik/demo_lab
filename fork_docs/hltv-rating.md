# HLTV-style match rating (Rating 2.0 reconstruction)

DemoLab computes a local, read-time **approximately HLTV Rating 2.0** per player-match from the cached demo facts (`core`/`events` in `src/lib/stats.js`). It is not an official HLTV rating and current HLTV pages use Rating 2.1/3.0, so the UI deliberately says **`Rating ≈ HLTV 2.0`**.

## Provenance

- **Formula article:** “Reverse Engineering the HLTV 2.0 Rating”, flashed.gg, Dave, 2021-01-09. Snapshot fetched 2026-12-25 from the Wayback Machine capture `https://web.archive.org/web/20241218023441/https://flashed.gg/posts/reverse-engineering-hltv-rating/`; a user-provided local copy is `~/Downloads/Reverse Engineering the HLTV 2.0 Rating __ flashed.gg.html` (with `_files` assets). The article notes an earlier version of its own formula was less accurate.
- **Local HLTV match-page archives 2026-12-25 (not committed):**
  - `~/Downloads/Vitality vs. MOUZ at ESL Pro League Season 24 _ HLTV.org.html` (overall + Cache/Inferno/Dust2 CT/T tables; current page shows Rating 3.0).
  - `~/Downloads/HLTV.org - mouz-vitality-detailedresults.html` and `~/Downloads/HLTV.org - Furia-Navi-detailedresults.html` (player performance charts; current page shows Rating 3.0 components plus KPR/DPR/KAST/ADR).
  - Local demos from the two matches in gitignored `demos/`: Vitality–MOUZ (`de_cache`/`de_inferno`/`de_dust2`) and NAVI–FURIA at PGL Major Singapore 2026 (`de_dust2`/`de_ancient`/`de_inferno`/`de_cache`). Never commit demos or local HTML/eval artifacts.
- **No dedicated live HLTV network call was added.** Existing `src/lib/hltv.js` scraping is the retained inherited Compare feature and is separate from rating computation; its stored pro ratings depend on whatever rating version HLTV published when scraped.

## Article formula (Rating 2.0, 1.00 = average)

```
Rating 2.0 = 0.0073*KAST + 0.3591*KPR - 0.5329*DPR + 0.2372*Impact + 0.0032*ADR + 0.1587
Impact     = 2.13*KPR + 0.42*APR - 0.41          (article's "dirty" approximation)
```

- `KAST`: percentage (0–100) of rounds with a kill, assist, survival or traded death.
- `KPR`: kills per round; `DPR`: deaths per round; `APR`: assists per round (regular assists; see KAST calibration below).
- `ADR`: average damage per round.
- The article fit is linear regression on HLTV 2.0 player profiles: coefficients 0.00738764/0.35912389/−0.5329508/0.2372603/0.0032397, intercept 0.15872723; reported holdout R² 0.9951, RMSE 0.00456, MAE 0.00208, with its printed sample test cases off by 0 or 0.01. The rounded coefficients above are what DemoLab implements (`RATING2` in `src/lib/stats.js`).
- The article explicitly **ignores HLTV's CT/T-side-specific calculation** (“that complicates things”); DemoLab does the same and only filters the raw inputs per side for the side view. It also notes HLTV's real Impact uses more granular multi-kill/opening/clutch data; `2.13*KPR + 0.42*APR − 0.41` is only a feature-selected approximation. Multi-kills, opening kills and clutches are still displayed elsewhere but do not directly enter `rating2`.

## Implementation and display

- `src/lib/stats.js`: `rating2(s)` uses the article coefficients; `impact2(kpr, apr)` exposes the Impact approximation; constants are exported (`RATING2`, `TRADE_SECONDS`). Full precision is stored; the UI formats to 2 decimals (`toFixed(2)`). Zero-round players return `null`/`—`.
- `KPR`/`DPR` use enemy kills/deaths per round; deaths include all recorded deaths (enemy, team or world) while kills only count enemy kills. Side-filtered stats (`opts.side`, `opts.sides`) limit every input to the rounds played on that side.
- **KAST calibration to archived HLTV match pages:**
  - Kills, survival and regular assists work as the article defines. **Flash assists are tracked separately** (`flashAssists`, shown as FA) and do not count as KAST assists or APR; this matches HLTV's published `Assists` and `KAST` columns on the archived pages.
  - **Trade rule:** effective trade window `5.8 s` (`TRADE_SECONDS`). HLTV's public wording says five seconds, but its published match pages accept trades at ~5.78 s and reject ~5.95 s, so 5.8 s fits the observed boundary. At most **one traded victim** is credited per avenging kill: the killer's earliest victim still inside the window, not every victim of a multi-kill. `tradeKills` is likewise one per avenging kill and `tradedDeaths` goes only to the credited victim. Post-round kills/damage use the same round attribution as K/D.
- **ADR / damage:** `demo.js` sums `player_hurt` health damage for enemy attackers, capping each hit at the victim's tracked remaining health (including non-enemy/team/world health loss before the hit). ADR is `damage / rounds`. This matched HLTV's archived one-decimal ADR on 97/100 player-map/side/overall rows; remaining outliers are ZywOo on Cache (overall/CT, +0.7–1.6 ADR) and b1t overall (+1.3 ADR), likely post-round/damage-capping accounting differences in HLTV's own stats.
- **UI/rendering:** all match-list/overview/compare/scoreboard places format rating to two decimals and sort by the unrounded computed rating (teams rank players descending). Overview rating levels and colour thresholds share the same bands: Excellent ≥1.20, Good ≥1.08, Average ≥0.95, Below average ≥0.85, Below typical <0.85; green `.rtg.good` starts at Good (≥1.08), red `.rtg.bad` at Below average (<0.95). EN/HU tooltips were updated to say “Community reconstruction of HLTV Rating 2.0 (flashed.gg formula; 1.00 = average; current HLTV uses Rating 3.0)” and the KAST tooltip notes flash assists count separately. The overview panel still shows “Rating ≈ HLTV 2.0”.
- **Derived-cache versions:** raw demo extraction (`DATA_VERSION`) is unchanged; derived profile summaries (`PROFILE_VERSION` 3) and lobby rows (`LOBBY_VERSION` 3) are bumped so existing cached stats recompute from stored facts without re-parsing demos. `aggregate()` in the renderer round-weights match ratings; because the 2.0 formula is linear in per-round rates, that equals `rating2` on pooled components (locked by test).

## Local validation vs archived HLTV pages

- 7 real demos, 2 matches, 100 published comparison rows (Vitality–MOUZ: 30 player-map rows × overall/CT/T from the main page; NAVI–FURIA: 10 player overall rows from the detailed performance chart).
- **K/D:** 100/100 rows matched exact HLTV kills–deaths.
- **KAST:** 100/100 rows matched HLTV's published KAST to its one-decimal display after the calibration above (before calibration, flash assists, multi-victim trades and the short trade window caused mismatches on the archived rows).
- **ADR:** 97/100 rows matched HLTV's one-decimal ADR; the three differing rows are two player-match outliers noted above.
- **Rating value/ranking:** current archived HLTV pages publish **Rating 3.0** (with Multi-Kill rating and Round Swing), not Rating 2.0, so the computed 2.0 number and its ordering are **not** expected to equal current HLTV rating/ranking. The article's 2.0 regression numbers above are the only published accuracy reference; no live HLTV calls were made.

## Known approximations / limits

- Community 2.0 reconstruction, not HLTV's real unpublished 2.0 or published 2.1/3.0 formulas; side-specific HLTV weighting and granular Impact are not modeled. Treat ratings as relative/local and labelled ≈ 2.0, not as current HLTV ratings.
- KAST trade quirks (5.8 s effective window, earliest victim only, flash assists excluded) were calibrated on two archived pro matches; future HLTV definition changes or edge-case demo events can still differ by a round or two.
- ADR damage capping/post-round attribution has the two small outliers above; demo extraction remains the single source of raw facts.
- No external HLTV dependency, no new network calls, and no demo/eval artifacts are committed.
