/* global state, h, icon, ICONS, toast, highlightCard, hlQueueMatchHighlights, confirmRecord, renderDetail, ClipTiming, HighlightRating, stars, tagLabel, tagTitle, sideTag, fmtDur, weaponIcon, killFeedParts, CommunityBaselineUI, clipsMatchInfo */
'use strict';

// Match Highlights & clips tab helpers (extracted from app.js; loaded after it): clip matching for
// candidates, highlight card rendering, recording time estimate and the selected-highlights action bar.
// Keeps the legacy global names used by match-detail.js, recording-ui.js and scripts.

// ---------- Highlights & recording ----------
// Clips in the library recorded from this candidate: candidate ids are unique even when one round
// has several moments, so match on candidateId instead of round/player.
function clipsOf(hl) {
  const d = state.demo;
  if (!d || !hl?.id) return [];
  return (state.clips || []).filter(c => c.kind === 'clip' && c.candidateId === hl.id && (!c.demoId || c.demoId === d.id));
}

const hlScoreTitle = hl =>
  trText('{score}/100 ranking score · stars are a quick visual cue; see the reasons below.', {
    score: Math.round(hl.score || 0)
  });

function highlightCard(hl) {
  const sel = state.selected.has(hl.id);
  const done = clipsOf(hl);
  const flagged = typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagClass(hl) : '';
  const clipped = done.length
    ? h(
        'span',
        {
          class: 'tag clipped',
          title: `Already in your clips: ${done.map(c => c.file.split(/[\\/]/).pop()).join(', ')}. Recording it again makes a duplicate.`
        },
        icon(ICONS.check),
        done.length > 1 ? `Clipped ×${done.length}` : 'Already clipped'
      )
    : null;
  return h(
    'div',
    {
      class: `hl ${sel ? 'selected' : ''} ${done.length ? 'is-clipped' : ''} ${flagged}`,
      onclick: () => {
        sel ? state.selected.delete(hl.id) : state.selected.add(hl.id);
        renderDetail();
      }
    },
    h('div', { class: 'check' }, icon(ICONS.check)),
    h(
      'div',
      { class: 'round-box' },
      h('div', { class: 'l' }, 'Round'),
      h('div', { class: 'n' }, hl.round),
      h('div', { class: 'l' }, sideTag(hl.side))
    ),
    h(
      'div',
      {},
      h(
        'div',
        { class: 'hl-title' },
        ...hl.tags
          .filter(t => t.type !== 'special' || !hl.kills.some(k => k.flags.includes(t.label)))
          .map(t => h('span', { class: `tag ${t.type}`, title: tagTitle(t, hl.kills.length) }, tagLabel(t, hl.kills.length))),
        typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagBadge(hl) : null,
        clipped
      ), // a special already on its kill line is not repeated
      // Each kill as CS2's kill feed draws it (highlights.js killFeedParts): marks around the gun, then the victim.
      h(
        'div',
        { class: 'kills' },
        ...hl.kills.map(k => {
          const f = killFeedParts(k);
          return h(
            'div',
            { class: 'kill' },
            ...f.before,
            h('span', { class: 'w', title: k.weapon }, k.code ? weaponIcon(k.code) : k.weapon),
            ...f.after,
            h('span', { class: 'v' }, k.victim)
          );
        })
      ),
      hl.reasons?.length ? h('div', { class: 'hl-reasons', title: hl.reasons.join(' · ') }, hl.reasons.slice(0, 3).join(' · ')) : null,
      typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagEvidence(hl) : null
    ),
    h(
      'div',
      { class: 'hl-right' },
      h('div', { class: 'stars', title: hlScoreTitle(hl) }, stars(hl.score)),
      h('div', {}, `${Math.round(hl.duration)}s long`),
      hl.segments.length > 1 ? h('div', {}, `${hl.segments.length} cuts`) : null,
      h('div', {}, `starts ${fmtDur(hl.time)}`),
      typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagReplayButton(hl) : null
    )
  );
}

function estimateSeconds(hls, timingOverride = null) {
  const t = state.settings.timing;
  const timing = ClipTiming.normalize(timingOverride || state.settings.clipTiming);
  // The cross-match Highlights list carries a count instead of the full segment data.
  // Fall back to one for lists loaded before the main process was updated.
  const segs = hls.reduce((n, x) => n + (x.segments?.length ?? x.segmentCount ?? 1), 0);
  const play = hls.reduce((n, x) => n + ClipTiming.durationFor(x, timing), 0);
  // CS2 start + demo load + ~1.3x game time (more if CS2 is minimized) + closing CS2.
  return t.startupWait + 40 + 15 + segs * 6 + play * 1.3 + hls.length * 4 + 20;
}

function actionBar() {
  const hls = (state.analysis?.highlights || []).filter(x => state.selected.has(x.id));
  const n = hls.length;
  const dup = hls.filter(x => clipsOf(x).length).length;
  return h(
    'div',
    { class: 'action-bar' },
    h(
      'div',
      { class: 'info' },
      n
        ? h(
            'span',
            {},
            h('b', {}, `${n} highlight${n > 1 ? 's' : ''}`),
            ` selected · about ${Math.ceil(estimateSeconds(hls) / 60)} min to record`,
            dup ? h('span', { class: 'dup-warn' }, ` · ${dup} already clipped`) : null
          )
        : 'Select highlights to record'
    ),
    h('span', { class: 'spacer' }),
    h(
      'button',
      {
        class: 'btn queue-btn',
        type: 'button',
        disabled: !n || !!state.recording,
        title: 'Send the selected highlights to the Highlight studio’s Clip queue',
        onclick: () => {
          const added = hlQueueMatchHighlights(hls);
          if (!added) return toast('Already in the Clip queue');
          toast(added === 1 ? '1 highlight added to the Clip queue' : `${added} highlights added to the Clip queue`, 'ok');
        }
      },
      icon('<path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'),
      n ? `Add ${n} to clip queue` : 'Add to clip queue'
    ),
    h(
      'button',
      { class: 'btn primary', disabled: !n || !!state.recording, onclick: () => confirmRecord(hls) },
      icon(ICONS.rec),
      n ? `Record ${n} clip${n === 1 ? '' : 's'}` : 'Record clips'
    )
  );
}

// Recording dialogs/actions live in recording-ui.js (loaded after this file).

// Clips library page lives in clips-ui.js (loaded after this file).

// Settings page + save() live in settings-ui.js (loaded after this file).

// Match downloads page lives in downloads-ui.js (loaded after this file).

