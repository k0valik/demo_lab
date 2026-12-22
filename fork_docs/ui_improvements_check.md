# UI improvements check

Review date: 2026-12-22. Status: **backlog / observations, not an approved redesign**.

This is an independent UI/UX review of the actual screenshots in:

- `screenshots/2026-12-22_08-32-44/`: `overview.png`, `matches.png` (English, 1920×1080).
- `screenshots/2026-12-22_07-21-40/`: `matches.png`, `highlights.png`, `maps.png`, `downloads.png` (Hungarian, 1920×1080).
- `screenshots/2026-12-22_09-02-03/`: `highlights.png`, `highlights-match.png`, `highlights-stack.png` (English, 1920×1080; follow-up review below).
- `screenshots/2026-12-22_09-06-02/`: 19 current-state screenshots covering Overview, Matches, Stats/Aim, Maps, Compare, Clips, Training/Utility, Downloads, Settings, Themes, match detail tabs, Overview editing, Inventory and Investments (English, Linux, 1920×1080).

Scope: visual hierarchy, information architecture, flow, density, clarity and interaction affordances visible in static images. Click behavior, keyboard access, responsive behavior and actual rendering at smaller sizes were **not** tested. Recommendations below are review findings, not implementation requirements or a decision to redesign retained inherited features.

## Executive summary

The app has a cohesive dark CS2 visual identity and a strong, focused Matches screen. The additional pages show real product ambition, but their composition is inconsistent:

| Screen     | Assessment             | Main problem                                                                  |
| ---------- | ---------------------- | ----------------------------------------------------------------------------- |
| Overview   | Useful but unfocused   | No clear primary story; too many competing focal points                       |
| Matches    | Strong foundation      | Navigation density and scoreboard/table legibility; no major restyling needed |
| Highlights | Much improved layout   | Count consistency and stack/queue semantics                                   |
| Maps       | Best atmosphere        | Sparse, unbalanced grid and misleading one-match percentages                  |
| Downloads  | Clear empty-state copy | Primary action detached from the message; excessive empty space               |

Suggested priority: **Highlights → Downloads → Maps → Overview → Matches polish**.

## Preserve these strengths

- The dark theme, restrained green accents, map imagery, ranks and CS terminology feel purpose-built rather than templated.
- Matches has a good reading flow: match selection → scoreboard summary → analysis tabs → player table.
- The player table is information-rich and scannable, with rating as a useful focus/sort column.
- Map radar treatments give Maps a strong visual identity.
- Highlights has a useful content model: filters, collection, summary counts, clip evidence and selected-clip detail.
- Small product touches add credibility: crosshair copy action, utility breakdown, party win rates and chart comparison legend.
- English and Hungarian versions preserve the core hierarchy without obvious layout breakage at 1920×1080.

## Overview

### OVR-1 — Establish one primary focal point

**Priority: P1. Confidence: high.**

The utility ring, rating, crosshair and party-size chart compete for attention. The large `0.58` is prominent but sits below several cards, while utility `62` is visually stronger. The eye jumps around instead of following a hierarchy.

Decide what the overview headline represents: recent performance, improvement, or a suggested next action. Make one item primary and everything else supporting. Avoid simply enlarging the existing rating card without deciding the page's story.

### OVR-2 — Rebalance the top card layout

**Priority: P2. Confidence: high.**

The ranks, utility, crosshair and party cards do not share balanced proportions. Ranks is wide, utility is widest, and the remaining cards feel compressed. Party size in particular has excessive horizontal space, making its three percentages feel disconnected.

Define a deliberate grid and consistent card padding/alignment. Treat party size as a compact summary unless it is intentionally promoted to a primary widget.

### OVR-3 — Replace the judgmental `POOR` label

**Priority: P2. Confidence: medium.**

Red `POOR` attracts attention but feels more judgmental than analytical, especially with only six matches. Prefer comparative/contextual language such as “Below typical,” ideally with sample-size context. This is a tone and interpretation issue, not a request to hide weak results.

### OVR-4 — Make charts more interpretable

**Priority: P2. Confidence: high.**

Most charts use the same basic mini-bar treatment. Several dashed average/reference lines are easy to miss, so the charts look attractive but do not strongly explain whether a stat is good, bad or changing.

Improve reference-line visibility and labels. Provide meaningful hover detail. Vary emphasis based on the story rather than giving every chart identical visual weight.

## Matches

### MAT-1 — Reduce layered navigation

**Priority: P2. Confidence: medium.**

Global navigation, the Highlights/Matches/Review deaths switch, and Scoreboard/Duels/Economy/etc. create three levels of choice. This is manageable but may cause orientation friction when moving between application-level and match-level actions.

Keep the current structure unless usability testing shows a problem, but make the active scope unmistakable and avoid adding more parallel tab rows.

### MAT-2 — Make match filtering more discoverable

**Priority: P2. Confidence: medium.**

The match-list filter button is visually understated even though searching/filtering is likely important with a growing archive. Strengthen its affordance and make active filter state visible.

### MAT-3 — Clarify the round scoreboard legend

**Priority: P1. Confidence: high.**

The compact round circles are attractive, but the letters inside are difficult to decode without a clear legend. That legend is essential to reading the scoreboard, not optional helper text.

### MAT-4 — Check table and toolbar density

**Priority: P2. Confidence: medium.**

At 1080p the table works, but `+/-`, `HS%`, `KAST` and small secondary text may become tiring over longer sessions. The long Hungarian instruction under the scoreboard tabs adds visual weight to the toolbar.

Shorten or progressively disclose the instruction. Validate table readability at 1100×680 and with longer player names.

### MAT-5 — Keep match context available while scrolling

**Priority: P3. Confidence: medium.**

With this much table content, a sticky match header or compact scoreboard summary would preserve context when scrolling deeper. Validate before adding stickiness so it does not consume too much vertical space.

### MAT-6 — Audit the role of green

**Priority: P3. Confidence: medium.**

Green currently represents selection, positive stats, active controls and highlights. The system mostly works, but the repeated meaning can reduce clarity. Reserve the strongest green treatment for the most important active/positive state and distinguish selection where necessary.

### MAT-7 — Review literal Hungarian labels

**Priority: P3. Confidence: medium.**

The Hungarian layout is intact, but some labels feel translated rather than natural, notably “Rendezési sorrend” and “Nézöpont.” Review with the localization glossary and prefer concise, established Hungarian CS2 terminology. The round-circle issue is not a translation problem.

## Highlights

### HIG-1 — Reduce the four-column composition

**Priority: P1. Confidence: high.**

At 1920px the page effectively contains filters, clip collection, summary strip and selected-clip detail. The clips are squeezed while the detail panel receives considerable width.

Prefer filters + a wider clip grid, with detail opening as a larger drawer/overlay or dedicated view. Preserve the existing content model rather than adding more compact controls.

### HIG-2 — Give selected-clip detail enough room

**Priority: P1. Confidence: high.**

Avatars, player names, weapon, metadata and actions compete in a narrow panel. The detail should be comfortable to read without truncating the evidence that justifies the clip.

Provide an obvious way to dismiss the detail view and return the collection to full width.

### HIG-3 — Clarify summary cards versus filter controls

**Priority: P2. Confidence: medium.**

The “Minden meccs / Nuke / Cbble / Overpass” cards read as summaries, but their styling slightly suggests clickable filters. Make their role explicit through styling and behavior; do not leave ambiguous pseudo-controls.

### HIG-4 — Remove or handle incomplete clip fields

**Priority: P1. Confidence: high.**

The selected Nuke “Knife kill” card has a blank line, as though a victim or another field failed to render. Small omissions like this make the page feel unfinished.

If a field is unavailable, omit it or show an explicit unavailable state. Do not reserve an empty labeled line.

### HIG-5 — Explain highlight ratings and labels

**Priority: P1. Confidence: medium.**

A one-kill wallbang with four/five stars, and a “Fast reaction” label on a wallbang, feel disconnected from the visible evidence. This does not prove the ranking is wrong; it means the UI does not provide enough context to understand it.

Expose the reasons/evidence for the rating and define what the stars mean. Ensure labels such as “Fast reaction” describe the event actually shown. Keep raw facts distinct from derived judgments.

### HIG-6 — Preserve filter utility while simplifying hierarchy

**Priority: P2. Confidence: high.**

Source, rating, match, kill type, side and map filters are useful. The problem is not their existence but the number of simultaneous visual layers.

Keep the useful filters, group them deliberately, and make result counts and active filters easy to understand.

## Maps

### MAP-1 — Avoid the unfinished-looking sparse grid

**Priority: P2. Confidence: high.**

Four maps occupy the first row, two the second, leaving a large empty sixth position. The library feels incomplete even though these are all available maps.

Use a grid that adapts to the result count, or otherwise compose the last row intentionally. Do not invent filler cards.

### MAP-2 — Do not overstate one-match win rates

**Priority: P1. Confidence: high.**

A single demo produces `0%` or `100%`, which is mathematically correct but misleading as a performance signal. Prioritize `0W · 1L`; omit the percentage for very small samples or clearly label it as a one-match sample.

### MAP-3 — Make the card action explicit

**Priority: P2. Confidence: medium.**

Cards look clickable, but the next step is unclear: open a map overview, see matches on that map, or launch the radar? Choose one primary destination and make the affordance explicit.

### MAP-4 — Explain what the page enables

**Priority: P3. Confidence: medium.**

The subtitle explains what the page contains, not what the user can do. Add concise guidance once the primary map action is decided.

## Downloads

### DWN-1 — Put the primary action beside the empty-state message

**Priority: P1. Confidence: high.**

The central “Még nincs meccs” message is clear, but both action areas are pushed down on the right. The important Steam button is detached from the explanation.

Use a simple hierarchy: headline/short explanation → one primary Steam connection action directly beside or beneath it → secondary automatic-download option → supporting details below.

### DWN-2 — Remove excessive empty space

**Priority: P2. Confidence: high.**

The large gap between the heading and the explanation cards makes the page feel abandoned rather than intentionally empty.

Compose the empty state around the primary action instead of spreading unrelated regions across the viewport.

### DWN-3 — Simplify the Steam information cards

**Priority: P2. Confidence: medium.**

Long paragraphs in narrow, uneven columns read like documentation. Keep the cards compact and secondary to the main task. Clarify the order of “connect Steam” and “enable automatic downloads” instead of presenting two equally prominent next steps.

### DWN-4 — Add Steam trust and local-storage guidance

**Priority: P2. Confidence: medium.**

For a Steam-login feature, explain what connecting enables, whether anything is uploaded, and where downloaded demos are stored. Keep this brief and factual; do not imply capabilities that have not been implemented.

## Follow-up: Highlights screenshots at 09:02:03

The three new Highlights screenshots show a substantial layout improvement. The four-column composition has been removed: filters now sit beside a wider, readable clip grid, with queue controls and match/stack context above it. The earlier HIG-1/HIG-2 layout concern appears **addressed at 1920×1080**, although smaller-width and interaction testing remain necessary.

### Improvements confirmed visually

- Clip cards are larger, less cramped and easier to scan.
- The queue bar gives recording selection a clear home.
- Match counts and map summaries provide useful orientation.
- The selected-match state clearly scopes the visible results to Nuke.
- The stack strip introduces team context without adding another full column.
- Kill-type filters use space more efficiently in two columns.

The remaining issues are primarily **state consistency, wording and workflow semantics**, not the overall visual design.

### HIG-F1 — Reconcile parsed/analyzed counts

**Priority: P1. Confidence: high.**

The screenshots disagree about how many matches are available/analyzed:

- Global view: player header says `1 match analyzed`, the All matches card says `2 parsed matches`, and the status says `1 of 6 matches parsed`.
- Selected-match view: player header still says `1 match analyzed`, while the page reports 2 parsed matches and 23 highlights.
- Stack view: player header says `3 matches analyzed`, while the page reports 4 parsed matches and 52 highlights.

Use one source of truth and distinguish concepts if they are genuinely different (for example, archived/parsed versus analyzed in the current session). Do not use “parsed” and “analyzed” interchangeably in adjacent summary areas.

### HIG-F2 — Fix singular/plural copy

**Priority: P2. Confidence: high.**

Visible examples include `1 matches`, `1 match` and inconsistent singular/plural forms in summary pills and status text. Add pluralization to both English and Hungarian rather than assembling these labels manually.

### HIG-F3 — Clarify stack and recording-queue semantics

**Priority: P1. Confidence: medium.**

“Default player: You” sits above cards starring several different players. The stack strip shows selected teammates, but selecting a stack does not visibly filter the clips to those players. It is therefore unclear whether the queue records the default player, each clip's shown player, or selected stack members.

Label the control by its actual role (for example, “Recording player” if that is its purpose). Explain how stack selection affects the queue, and consider a queue preview/count by recording player before recording starts. Do not imply that the stack is a clip filter if it is only context.

### HIG-F4 — Distinguish totals from the selected match

**Priority: P2. Confidence: medium.**

In the selected-match view, the summary still reports totals across both matches while the grid shows only Nuke. This can be useful context, but labels such as `MATCHES`, `2 matches · 23 highlights` and `10 of 23 shown · Nuke` make the scope easy to misread.

Explicitly label global totals versus current filtered results, and consider muting non-selected match summaries without removing the ability to switch matches.

### HIG-F5 — Make card footers consistent

**Priority: P2. Confidence: medium.**

Some clip cards show `Match page →`, while otherwise similar cards do not. Make the footer action set consistent, or clearly explain why the action is unavailable. Inconsistent card footers make the grid feel less polished.

### HIG-F6 — Explain ratings and derived labels

**Priority: P1. Confidence: medium.**

The larger cards expose the earlier concern more clearly: five stars can appear on a one-kill wallbang, while long generated descriptions are truncated. The evidence tags are useful, but the scoring meaning is still opaque.

Explain what the stars measure and expose the full rationale on demand. Ensure labels such as “Fast reaction” describe the visible event, and do not let dense generated prose substitute for a concise explanation.

### HIG-F7 — Reduce the vertical space above the clips

**Priority: P3. Confidence: medium.**

The header, summaries, stack strip and queue bar occupy a large portion of a 1080p viewport. The layout is cleaner, but fewer clips are visible at once. Consider collapsing or compacting contextual controls after selection so the grid remains the main workspace.

### HIG-F8 — Clarify similar kill filters and stack helper text

**Priority: P3. Confidence: medium.**

`First-shot hit` and `First-shot kill` appear as separate filters with different counts; clarify the distinction so users do not treat them as duplicates. The stack helper still says `Pick one or edit the stack` when two players are already selected; make the instruction reflect the current state.

## Follow-up: full non-Highlights capture at 09:06:02

The app was rebuilt from the then-current working tree and 19 screenshots were captured at 1920×1080 in English on Linux. This pass covers the main pages plus match detail, Overview editing and Utility views. It is a static visual review: no Hungarian pass, 1100×680 pass or interaction test was performed for this capture.

Inherited inventory, investments, themes, training and comparison features are recorded here for completeness, but remain **low priority under the inherited-feature freeze**. Findings that block demo review or misrepresent current data take precedence.

### Current-state summary

| Screen                          | Current assessment                             | Main follow-up                                            |
| ------------------------------- | ---------------------------------------------- | --------------------------------------------------------- |
| Overview                        | Still unfocused; two charts now render empty   | Explicit unavailable state and stronger hierarchy         |
| Matches / Deaths                | Strong, readable match-review foundation       | Minor context/legend polish only                          |
| Stats / Aim                     | Useful but visually ambiguous                  | Label bar meaning and color semantics                     |
| Match / Aim                     | Clear data, severe duplication                 | Choose comparison table or repeated detail cards          |
| Match / Weapons                 | Strong summary, conflicting filter scope       | Explain player-versus-team filter interaction             |
| Match / Heatmap                 | Useful event view                              | Rename misleading side labels                             |
| Match / Replay                  | Capable, information-dense                     | Simplify static player panel and explain timeline         |
| Compare                         | Analytical but very dense                      | Improve hierarchy and explain percentile/baseline context |
| Overview editing                | Powerful but visually noisy                    | Reduce simultaneous outlines and controls                 |
| Clips / Downloads / Investments | Consistent empty states, weak action hierarchy | Establish one primary next action                         |
| Training / Utility              | Clear, attractive empty states                 | Reduce duplicated CTAs and long instructions              |
| Settings                        | Useful but uneven; platform state unclear      | Gate Windows notification on Linux; clarify CS2 detection |
| Inventory                       | Rich but cramped                               | Improve name legibility and badge placement               |
| Themes                          | Attractive previews, repetitive grid           | Search/grouping and actual-UI preview; low priority       |
| Maps                            | Unchanged sparse-grid issue                    | See MAP-1 through MAP-4                                   |

### GEN-F1 — Render unavailable metrics explicitly

**Priority: P1. Confidence: high.**

Overview now shows empty chart areas for `REACTION TIME` and `TIME TO DAMAGE`, while other charts contain bars and reference values. Empty panels look broken or still loading, with no explanation.

Show an explicit unavailable/insufficient-data state and explain why the metric is missing. Do not leave a chart shell with no message. Apply the same rule to partial data throughout Stats and match detail.

### GEN-F2 — Keep primary actions singular in empty states

**Priority: P2. Confidence: medium.**

Clips, Downloads and Investments all have large empty regions and multiple competing actions. Clips offers `Browse highlights`, `My highlights page` and `Open folder`; Investments repeats `Add`/`Import` in the header and center; Downloads still detaches Steam sign-in from the empty-state message.

The visual language is consistent, but the next step is not always singular. Establish one primary action per empty state, place it beside the explanation, and make secondary actions visually subordinate. Downloads remains the strongest example of the earlier DWN-1 issue.

### AIM-F1 — Explain weapon bars and body-region colors

**Priority: P2. Confidence: high.**

The weapon-row bars correspond to each weapon's share of total kills, but nothing labels them that way. They can be mistaken for accuracy, damage or performance bars. The table's `KILLS` sort control is not enough to explain the graphic.

Add a concise label such as `Share of kills` and align the scale with that meaning. In the body-region panel, red head-damage percentage and green chest-damage percentage imply good/bad even though these are neutral anatomical distributions. Use neutral emphasis or explain the comparison baseline.

### CMP-F1 — Reduce Compare density and explain the benchmark

**Priority: P2. Confidence: medium.**

Compare contains useful percentile context, but the two-column metric grid, small explanatory lines, trophy ranks and large numerical deltas compete for attention. Several utility-rating comparisons show flat `50` values, which look like placeholders without a clear baseline explanation.

Make the benchmark/sample definition prominent, distinguish “no meaningful difference” from missing data, and consider progressive disclosure for secondary metrics. Do not present percentile changes as precise performance conclusions when the sample is small.

### MAIM-F1 — Remove duplicated Aim information

**Priority: P1. Confidence: high.**

Match Aim shows the full player comparison table and then repeats six of Roy's exact values in large cards below: counter-strafing, first-bullet accuracy, spray accuracy, head hits, reaction time and time to damage. This doubles vertical space and splits attention between two presentations of the same data.

Choose a primary comparison view. If the cards are intended as detail, make them contextual to a selected player rather than repeating the default player's row, or collapse one representation. Keep the table for cross-player comparison if that is its main purpose.

### MAIM-F2 — Replace overconfident benchmark wording

**Priority: P2. Confidence: medium.**

The explanatory line says green/red can be “sharper than legit players usually get,” and the key labels unusual values with an exclamation mark. This sounds like an accusation or cheat-detection claim rather than a neutral analytical benchmark.

Use language such as “above/below the comparison benchmark” and explain the sample. Reserve strong warnings for verified data-quality issues, not unusual but legitimate performance.

### MWPN-F1 — Clarify player and team filter scope

**Priority: P1. Confidence: high.**

Match Weapons selects `Roy (point of view)` while also showing `Both teams`, `Your team` and `Opponents`. The displayed totals match Roy's 16 kills rather than an obvious both-team aggregate, so the scope is ambiguous.

Explain whether the team filter applies to the player, victims, or weapon usage by side. Disable irrelevant combinations or make the resulting scope explicit before the totals. A filter row should not imply a broader dataset than the one being shown.

### MMAP-F1 — Rename Heatmap side panels

**Priority: P2. Confidence: high.**

The two Ancient panels are labeled `T side` and `CT side`, but both show the same complete map with different event sets. “Side” can be read as a geographical half of the map rather than a team.

Use labels such as `T events` / `CT events`, or `T-side deaths` / `CT-side deaths` when the event filter is known. Keep the map name and event count visible.

### MREP-F1 — Simplify replay context and timeline legend

**Priority: P2. Confidence: medium.**

Replay looks capable, but the right-hand player panel lists every player at 100 HP during freeze time and consumes substantial map width. The timeline's colored marks are not explained in the captured view.

Collapse or summarize the player panel when it adds no information, and provide a compact legend for timeline marks. Keep detailed player state available on demand rather than permanently reserving space.

### SET-F1 — Capability-gate Windows notifications on Linux

**Priority: P1. Confidence: high.**

Settings exposes `Windows notification` as an available control in the Linux capture. The Linux support design says Windows-only controls should be hidden or disabled with a clear explanation.

Gate the control by capability, or replace it with the supported notification behavior on Linux. Audit the remaining Settings controls against the same capability matrix rather than relying only on the top status bar.

### SET-F2 — Clarify CS2 detection state

**Priority: P2. Confidence: medium.**

The `CS2 folder` field is blank while the global status area shows a green CS2 indicator. Users cannot tell whether CS2 was detected, the path is intentionally implicit, or detection failed.

Show the resolved path or an explicit `Not detected`/`Auto-detected` state. Keep the green status indicator tied to the same source of truth as the field.

### OVED-F1 — Reduce editing-mode visual noise

**Priority: P2. Confidence: medium.**

Overview editing usefully supports drag/resize and presets, but every card has a bright outline plus its own visibility control, while a large edit toolbar and hidden-section row compete with the content. The wider edited layout also clips the party card at the right edge in the captured viewport.

Use one consistent selection/edit treatment, keep visibility controls secondary, and make horizontal overflow obvious and intentional. Ensure `Compact` versus `Comfortable` communicates the resulting density before applying it.

### UTIL-F1 — Consolidate Utility empty-state actions

**Priority: P3. Confidence: medium.**

Utility has a clear empty state and helpful numbered instructions, but `New lineup` appears both in the header and center, alongside `Practice commands` and `Import`. The instructions are also a long block of centered text.

Keep one primary creation action, move import/practice helpers to a secondary position, and shorten the instructions with details available on demand.

### INV-F1 — Improve inventory legibility

**Priority: P3. Confidence: medium.**

Inventory is visually rich and the filters are capable, but item names truncate heavily in the dense grid. Quantity badges sit over item artwork, and the large control cluster competes with the inventory total.

Prioritize readable names, give quantity badges a consistent reserved area, and consider a denser list mode or wider cards for detailed browsing. This is inherited functionality and should not expand into a redesign unless it blocks active demo work.

### THEME-F1 — Make the theme library easier to navigate

**Priority: P3. Confidence: low.**

The theme previews are attractive and the active DemoLab theme is clear, but the page title is singular (`Theme`) while navigation says `Themes`. The long team grid has no visible search/grouping, and abstract swatches do not preview the actual interface.

Align the title, add lightweight filtering if the library keeps growing, and consider an actual-UI preview. Keep this low priority under the inherited-feature freeze.

### Positive current-state observations

- **Deaths** is a strong review screen: the summary, contextual filters and per-round cards make the information easy to scan. `Measure this match` is visible without dominating.
- **Replay** provides a credible 2D radar workspace with round navigation, grenade paths and player context.
- **Heatmap** has useful event categories and a clear scroll/zoom hint.
- **Training** has the strongest imagery and clearest mode differentiation in the captured set.
- **Settings** explains several technical options in plain language and exposes useful local paths.
- **Clips** has a focused, understandable empty state and an obvious route back to Highlights.

## Cross-cutting validation checklist

Before considering any of these items done:

- [ ] Review at 1920×1080 and at least 1100×680.
- [ ] Check both English and Hungarian, including longer labels and player names.
- [ ] Verify every new label, tooltip, empty state and notification has EN + HU translations.
- [ ] Check that interactive-looking elements are actually interactive, and interactive elements look interactive.
- [ ] Test with empty, one-item and fuller data states; avoid conclusions based on a single demo.
- [ ] Confirm that unavailable data renders explicitly rather than as blank fields.
- [ ] Keep ratings/labels explainable from visible evidence and separate from raw facts.
- [ ] Do not expand inherited-feature redesign beyond the active demo-intelligence scope.

## Implementation follow-up (2026-12-22)

Status: **first focused pass landed on `main`**. The review above stays as a point-in-time record; the changes below target its valid concerns without redesigning the inherited feature set.

Scope was the core demo-review flow: **Overview → Matches → Maps → Highlights → Clips**, including the landing paths into the team-wide Highlight studio and recording. Utility, Inventory, Investments, Themes and Compare were intentionally left alone under the inherited-feature freeze. `settings` and `downloads` got only the small capability/empty-state fixes noted below.

### Addressed in this pass

- **Overview:** missing timing histograms now explain why they are empty (measure on Aim; distribution needs 3+ matches) instead of rendering a blank panel; `POOR` is now `Below typical` with a 1.00 benchmark tooltip; histogram reference lines have titles and clearer selected/last-10 labels; quick links are now `Highlights` (primary), `Clips`, `Matches`, `Review deaths`.
- **Matches:** the match-list filter is a labeled `Filters` button with active count and inline Clear; `Highlights & clips` moved next to Scoreboard and gained **Open Highlight studio** (opens the studio on that match with its stack picker); the scoreboard hint was shortened; **Aim** duplicate detail cards collapsed into a `Benchmark details` disclosure and benchmark wording was neutralized; **Weapons** shows an explicit `Showing player · team · side` scope and hides the team filter when a specific player fixes the team; **Heatmap** panels are `T events` / `CT events`; **Replay** has a timeline legend; point-of-view wording is `POV`; Hungarian long labels were shortened.
- **Maps:** adapts to 2 columns for 4 maps and 3 for larger libraries (3×2 instead of 4+2 with empty space); one- or two-match records show `0W · 1L` / small sample and omit a misleading win rate until 3 matches; cards say `Open map →`; the map detail header has **Highlights on this map**, which opens the studio with a clean map filter; the map record stays readable in the side panel.
- **Clips:** the empty state has one primary action (`Browse highlights`) and copy pointing at the Highlight studio / match tab; competing header actions are hidden until clips exist; `Open folder` is secondary when populated.
- **Highlights:** renamed the fallback control to `Fallback player` with its role explained; added a `Clips` header button with count; star ratings, evidence reasons and candidate tags have explanatory tooltips; reasons wrap to two lines; stale `highlight rules in Settings` copy was removed; landing from Maps shows the active map in the scope summary and explicit landing actions reset stale filters; match summaries use consistent match counts/pluralization.
- **Downloads & Settings:** Downloads empty state now puts the explanation, one primary Steam/Check action, auto-download toggle and local/trust note together instead of detaching the Steam card; Windows notifications are capability-gated on Linux in both Settings UI and main-process notification paths; the CS2 folder row exposes `Not detected` / `Auto-detected` / `Custom path` and a matching hint.
- **Hungarian / Hunglish:** replaced `Nézőpont` with the community `POV`; fixed possessive typos (`lobbyid`); naturalized stack/queue/clip copy; added exact translations for candidate tag labels (fixing template collisions such as `Round won` rendering as `won. round`); added a glossary note for POV.
- **Tooling/tests:** screenshot harness gained `map-detail` and `highlights-map`; added tests for unavailable stat notes, small-sample map records, and catalog/UI wording. Verified with `pnpm test` (238 passing), `pnpm run format:check`, EN/HU screenshots at 1920×1080, and compact HU layouts at 1100×680.

### Still open / deliberately deferred

- Overview top-card hierarchy and editing-mode noise (`OVR-1`, `OVR-2`, `OVED-F1`).
- Compare density/benchmark presentation (`CMP-F1`) and inherited Training/Utility, Inventory, Themes polish.
- Sticky match header during scroll (`MAT-5`) and additional round-scoreboard legend styling beyond the visible legend.
- Full localization of generated ranker prose/reason fragments (candidate summaries and `pressure/execution/impact/sequence` strings remain source-language data for now).
- Extra Downloads list polish when matches exist; the empty state is the part that changed.
