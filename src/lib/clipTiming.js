// Shared clip padding rules for highlight moments: how much footage to keep before/after the
// action window, clamped to the round, and how close same-demo clips become for the recorder.
const ClipTiming = (() => {
  const MIN_SEC = 1.5;
  const MAX_SEC = 5;
  const DEFAULT_SEC = 2;
  const STEP_SEC = 0.1;
  const PREROLL_TICKS = 192; // recorder seeks 3 s (at 64 tick) before the clip start

  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const round1 = value => Math.round(value * 10) / 10;

  function clampSec(value, fallback = DEFAULT_SEC) {
    if (value === null || value === undefined || value === '') return clampSec(fallback);
    const number = Number(value);
    if (!Number.isFinite(number)) return clampSec(fallback);
    return Math.min(MAX_SEC, Math.max(MIN_SEC, round1(number)));
  }

  function normalize(value = {}) {
    return {
      beforeSec: clampSec(value?.beforeSec, DEFAULT_SEC),
      afterSec: clampSec(value?.afterSec, DEFAULT_SEC)
    };
  }

  function tickrateOf(value) {
    const number = Number(value);
    return Number.isFinite(number) && number > 0 ? number : 64;
  }

  function padTicks(sec, tickrate = 64) {
    return Math.round(clampSec(sec) * tickrateOf(tickrate));
  }

  // Compute a clip window from a candidate/highlight view's raw action window and round limits.
  // Returns null when the view has no action window or clip limits (compact/legacy fixtures).
  function windowFor(source, timing = {}, tickrate = null) {
    const action = source?.actionWindow;
    const limits = source?.clipLimits;
    if (!action || !finite(action.startTick) || !finite(action.endTick) || !limits) return null;
    const tr = tickrateOf(tickrate ?? source?.tickrate);
    const t = normalize(timing);
    let startTick = Math.max(finite(limits.startTick) ? limits.startTick : -Infinity, action.startTick - padTicks(t.beforeSec, tr));
    let endTick = Math.min(finite(limits.endTick) ? limits.endTick : Infinity, action.endTick + padTicks(t.afterSec, tr));
    if (!finite(startTick)) startTick = action.startTick;
    if (!finite(endTick)) endTick = action.endTick;
    if (endTick <= startTick) endTick = startTick + 1;
    return { startTick, endTick, startSec: startTick / tr, endSec: endTick / tr };
  }

  function durationFor(highlight, timing = {}, tickrate = null) {
    const win = windowFor(highlight, timing, tickrate);
    if (win) return Math.max(0, win.endSec - win.startSec);
    if (finite(highlight?.duration)) return Math.max(0, highlight.duration);
    const seg = highlight?.segments?.[0];
    if (seg && finite(seg.start) && finite(seg.end)) {
      return Math.max(0, (seg.end - seg.start) / tickrateOf(tickrate ?? highlight?.tickrate));
    }
    return 0;
  }

  // Pairs of selected clips from the same demo where the recorder would have to seek backwards:
  // after pausing at the previous clip's end, it seeks 192 ticks before the next clip's start.
  function recordingRisks(highlights, timing = {}, { demoKey = h => h?.demoId ?? h?.demo?.id ?? '' } = {}) {
    const items = [];
    (highlights || []).forEach((highlight, index) => {
      const win = windowFor(highlight, timing);
      const seg = win || (highlight?.segments?.[0] && { startTick: highlight.segments[0].start, endTick: highlight.segments[0].end });
      if (!seg || !finite(seg.startTick) || !finite(seg.endTick)) return;
      const key = demoKey(highlight);
      items.push({
        highlight,
        index,
        key: key === null || key === undefined ? `__unknown_${index}` : String(key),
        start: seg.startTick,
        end: seg.endTick
      });
    });
    const byDemo = new Map();
    for (const item of items) {
      if (!byDemo.has(item.key)) byDemo.set(item.key, []);
      byDemo.get(item.key).push(item);
    }
    const risks = [];
    for (const list of byDemo.values()) {
      list.sort((a, b) => a.start - b.start || a.end - b.end || a.index - b.index);
      for (let i = 1; i < list.length; i++) {
        const previous = list[i - 1],
          current = list[i];
        if (current.start - PREROLL_TICKS < previous.end) {
          risks.push({
            previous: previous.highlight,
            current: current.highlight,
            overlap: current.start < previous.end,
            gapTicks: current.start - previous.end
          });
        }
      }
    }
    return risks;
  }

  return { MIN_SEC, MAX_SEC, DEFAULT_SEC, STEP_SEC, PREROLL_TICKS, clampSec, normalize, padTicks, windowFor, durationFor, recordingRisks };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ClipTiming;
