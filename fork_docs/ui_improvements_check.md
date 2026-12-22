# UI improvements check

Review date: 2026-12-22. Status: **backlog / observations, not an approved redesign**.

This is an independent UI/UX review of the actual screenshots in:

- `screenshots/2026-12-22_08-32-44/`: `overview.png`, `matches.png` (English, 1920×1080).
- `screenshots/2026-12-22_07-21-40/`: `matches.png`, `highlights.png`, `maps.png`, `downloads.png` (Hungarian, 1920×1080).
- `screenshots/2026-12-22_09-02-03/`: `highlights.png`, `highlights-match.png`, `highlights-stack.png` (English, 1920×1080; follow-up review below).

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
