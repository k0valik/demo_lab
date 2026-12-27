/* global state, h, hL, loc, locFn, icon, ICONS, toast, highlightCard, hlQueueMatchHighlights, confirmRecord, renderDetail, ClipTiming, HighlightRating, stars, tagLabelLoc, tagTitleLoc, sideTag, fmtDur, weaponIcon, killFeedParts, highlightReasonListNode, CommunityBaselineUI, clipsMatchInfo */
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
  loc('uiPolish.p_score_100_ranking_score_stars_are_a_quick_visual_cue_see_the', {
    score: Math.round(hl.score || 0)
  });

function highlightCard(hl) {
  const sel = state.selected.has(hl.id);
  const done = clipsOf(hl);
  const flagged = typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagClass(hl) : '';
  const clipped = done.length
    ? hL(
        'span',
        {
          class: 'tag clipped',
          title: loc('clips.already_in_your_clips_var_recording_it_again_makes_a', {
            files: done.map(c => c.file.split(/[\\/]/).pop()).join(', ')
          })
        },
        icon(ICONS.check),
        done.length > 1 ? loc('clips.clipped_var', { n: done.length }) : loc('clips.already_clipped')
      )
    : null;
  return hL(
    'div',
    {
      class: `hl ${sel ? 'selected' : ''} ${done.length ? 'is-clipped' : ''} ${flagged}`,
      onclick: () => {
        sel ? state.selected.delete(hl.id) : state.selected.add(hl.id);
        renderDetail();
      }
    },
    hL('div', { class: 'check' }, icon(ICONS.check)),
    hL(
      'div',
      { class: 'round-box' },
      hL('div', { class: 'l' }, loc('common.round')),
      hL('div', { class: 'n' }, hl.round),
      hL('div', { class: 'l' }, sideTag(hl.side))
    ),
    hL(
      'div',
      {},
      hL(
        'div',
        { class: 'hl-title' },
        ...hl.tags
          .filter(t => t.type !== 'special' || !hl.kills.some(k => k.flags.includes(t.label)))
          .map(t =>
            hL('span', { class: `tag ${t.type}`, title: tagTitleLoc(t, hl.kills.length) }, tagLabelLoc(t, hl.kills.length))
          ),
        typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagBadge(hl) : null,
        clipped
      ), // a special already on its kill line is not repeated
      // Each kill as CS2's kill feed draws it (highlights.js killFeedParts): marks around the gun, then the victim.
      hL(
        'div',
        { class: 'kills' },
        ...hl.kills.map(k => {
          const f = killFeedParts(k);
          return hL(
            'div',
            { class: 'kill' },
            ...f.before,
            hL('span', { class: 'w', title: k.weapon }, k.code ? weaponIcon(k.code) : k.weapon),
            ...f.after,
            hL('span', { class: 'v' }, k.victim)
          );
        })
      ),
      hl.reasons?.length
        ? hL(
            'div',
            { class: 'hl-reasons', title: highlightReasonListNode(hl.reasons) },
            highlightReasonListNode(hl.reasons.slice(0, 3))
          )
        : null,
      typeof CommunityBaselineUI !== 'undefined' ? CommunityBaselineUI.flagEvidence(hl) : null
    ),
    hL(
      'div',
      { class: 'hl-right' },
      hL('div', { class: 'stars', title: hlScoreTitle(hl) }, stars(hl.score)),
      hL('div', {}, loc('clips.vars_long', { n: Math.round(hl.duration) })),
      hl.segments.length > 1 ? hL('div', {}, loc('clips.var_cuts', { n: hl.segments.length })) : null,
      hL('div', {}, loc('clips.starts_var', { time: fmtDur(hl.time) })),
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
  const minutes = Math.ceil(estimateSeconds(hls) / 60);
  return hL(
    'div',
    { class: 'action-bar' },
    hL(
      'div',
      { class: 'info' },
      n
        ? hL(
            'span',
            {},
            hL(
              'span',
              {},
              loc(n > 1 ? 'clips.var_highlights_selected_about_var_min_to_record' : 'clips.var_highlight_selected_about_var_min_to_record', {
                n,
                min: minutes
              })
            ),
            dup ? hL('span', { class: 'dup-warn' }, ' · ', loc('clips.var_already_clipped', { n: dup })) : null
          )
        : loc('clips.select_highlights_to_record')
    ),
    hL('span', { class: 'spacer' }),
    hL(
      'button',
      {
        class: 'btn queue-btn',
        type: 'button',
        disabled: !n || !!state.recording,
        title: loc('highlights.send_selected_to_clip_queue'),
        onclick: () => {
          const added = hlQueueMatchHighlights(hls);
          if (!added) return toast(loc('highlights.already_in_clip_queue'));
          toast(
            loc(added === 1 ? 'highlights.highlight_added_to_clip_queue' : 'highlights.var_highlights_added_to_clip_queue', {
              n: added
            }),
            'ok'
          );
        }
      },
      icon('<path d="M4 6h16M4 12h16M4 18h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'),
      n ? loc('highlights.var_clip_queue_add_var', { n }) : loc('highlights.add_to_clip_queue')
    ),
    hL(
      'button',
      { class: 'btn primary', disabled: !n || !!state.recording, onclick: () => confirmRecord(hls) },
      icon(ICONS.rec),
      n ? loc(n === 1 ? 'clips.record_var_clip' : 'clips.record_var_clips', { n }) : loc('polish2.record_clips')
    )
  );
}

// Recording dialogs/actions live in recording-ui.js (loaded after this file).

// Clips library page lives in clips-ui.js (loaded after this file).

// Settings page + save() live in settings-ui.js (loaded after this file).

// Match downloads page lives in downloads-ui.js (loaded after this file).
