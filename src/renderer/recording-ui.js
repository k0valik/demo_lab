/* global api, state, ClipTiming, PICK_ICONS, ICONS, cmpMenu, h, hL, loc, locFn, icon, modal, closeModal, toast, guard, trKey, trText, save, clipsOf, estimateSeconds, refreshEnv, loadClipCount, renderHighlights, renderDetail, showView */
'use strict';

// Recording dialogs and actions (extracted from app.js; loaded after it): recording confirmation
// with clip timing + overlap preflight, video-size dialog, start/cancel and progress rendering.
// Keeps the legacy global function names consumed by the match page, highlights.js and scripts.

// ---------- Recording ----------
// "Video size" window shown before recording clips or building a montage. kind: 'clip' | 'montage';
// clips: [{ label, seconds }] (each recorded clip gets the target) or ids (the montage as a whole gets it).
const SIZE_PRESETS = [50, 25, 10];
const SIZE_ICONS = Object.fromEntries(
  Object.entries({
    pulse: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Zm0 0v6h6"/>',
    undo: '<path d="M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    chevron: '<path d="m7 10 5 5 5-5"/>'
  }).map(([k, svg]) => [
    k,
    `<g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${svg}</g>`
  ])
);
const locValue = value => (typeof I18n !== 'undefined' && I18n.isLoc?.(value) ? I18n.resolve(value) : String(value ?? ''));
const setLocContent = (el, value) => {
  if (!el) return el;
  if (typeof I18n !== 'undefined' && I18n.textNode) el.replaceChildren(I18n.textNode(value));
  else el.textContent = locValue(value);
  return el;
};
function sizeDialog({ kind, title, clips = [], ids, goLabel, goIcon, onBack, onGo }) {
  let mb = state.settings.videoSize?.[kind] || 0;
  let isCustom = mb > 0 && !SIZE_PRESETS.includes(mb);
  const custom = hL('input', {
    type: 'number',
    min: 1,
    max: 4000,
    step: 1,
    placeholder: loc('clips.mb'),
    class: 'size-custom',
    value: isCustom ? mb : '',
    oninput: e => {
      const v = Math.round(+e.target.value);
      if (v >= 1) {
        mb = v;
        refresh();
      }
    }
  });
  const customWrap = hL('span', { class: 'size-custom-wrap', style: { '--c': '#8da2c0' } }, custom, ' MB');
  // Built once (refresh only flips classes) so the custom field keeps focus while typing.
  const tone = v => (!v ? '#5fd38d' : v >= 50 ? '#e8c547' : v >= 25 ? '#f0a64a' : '#ff6b7a');
  const pick = (v, label) =>
    hL(
      'button',
      {
        class: 'chip-toggle',
        style: { '--c': tone(v) },
        onclick: () => {
          mb = v;
          isCustom = false;
          refresh();
        }
      },
      label
    );
  const presets = [[0, pick(0, loc('clips.best_quality_chip'))], ...SIZE_PRESETS.map(v => [v, pick(v, `${v} MB`)])];
  const customBtn = hL(
    'button',
    {
      class: 'chip-toggle',
      style: { '--c': '#8da2c0' },
      onclick: () => {
        isCustom = true;
        mb = Math.round(+custom.value) || mb || 75;
        custom.value = mb;
        refresh();
        custom.focus();
        custom.select();
      }
    },
    loc('clips.custom')
  );
  const chips = hL('div', { class: 'chips size-chips' }, ...presets.map(p => p[1]), customBtn, customWrap);
  const out = hL('div', { class: 'size-plan' });
  const fmtRate = k => (k >= 1000 ? `${(k / 1000).toFixed(1)} Mbps` : `${k} kbps`);
  const fmtSize = bytes => {
    const mb = bytes / 1048576;
    return mb.toFixed(mb < 10 ? 1 : 0);
  };
  let seq = 0,
    timer;
  const overrides = clips.map(() => null);
  const snapshot = () => overrides.map(v => (v ? { ...v } : null));
  const rows =
    kind === 'clip'
      ? clips.map((c, i) => {
          const set = (key, value, delay = 0) => {
            const v = { ...overrides[i] };
            if (value === undefined) delete v[key];
            else v[key] = value;
            if (key === 'videoKbps') {
              delete v.mb;
              size.value = '';
            }
            if (key === 'mb') {
              delete v.videoKbps;
              rate.value = '';
            }
            overrides[i] = Object.keys(v).length ? v : null;
            mark();
            // Invalidate in-flight plans immediately, including during the debounce.
            ++seq;
            clearTimeout(timer);
            if (delay) timer = setTimeout(refresh, delay);
            else refresh();
          };
          // The app's rounded menu, its button laid invisibly over the whole field so all of it is the hit box.
          const picker = (key, labelKey, suffix) => {
            const shown = hL('span', { class: 'size-field-v' }),
              hit = hL('span', { class: 'size-field-hit' });
            let value = '',
              items = [{ value: '', label: loc('clips.auto') }],
              drawn = '';
            const draw = () => {
              const sig = `${value}|${items.map(o => locValue(o.label)).join(',')}`;
              if (sig === drawn) return; // keeps an open menu alive while other rows re-plan
              drawn = sig;
              const chosen = items.find(o => o.value === value) || items[0];
              setLocContent(shown, chosen.label);
              const had = hit.contains(document.activeElement);
              const btn = cmpMenu({
                value,
                items: items.map(o => ({ ...o, label: locValue(o.label) })),
                cls: 'size-pick',
                noun: loc(labelKey),
                onpick: v => {
                  value = v;
                  draw();
                  set(key, +v || undefined);
                }
              });
              I18n.bindAttrValue(btn, 'aria-label', locFn(() => `${trKey(labelKey)}: ${locValue(chosen.label)}`));
              hit.replaceChildren(btn);
              if (had) btn.focus({ preventScroll: true });
            };
            draw();
            return {
              shown,
              hit,
              get value() {
                return value;
              },
              set value(v) {
                value = String(v);
                draw();
              },
              options(values, auto) {
                items = [
                  { value: '', label: loc('clips.auto_varvar', { value: auto, suffix }) },
                  ...values.map(v => ({ value: String(v), label: `${v}${suffix}` }))
                ];
                if (!items.some(o => o.value === value)) value = '';
                draw();
              }
            };
          };
          const height = picker('height', 'clips.resolution', 'p'),
            fps = picker('fps', 'clips.frame_rate', ' fps');
          const rate = hL('input', {
            type: 'number',
            min: 0.1,
            step: 0.1,
            'aria-label': loc('clips.bitrate_in_mbps'),
            placeholder: loc('clips.auto'),
            oninput: e =>
              set(
                'videoKbps',
                Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber > 0
                  ? Math.round(e.target.valueAsNumber * 1000)
                  : undefined,
                250
              )
          });
          const size = hL('input', {
            type: 'number',
            min: 0,
            max: 4000,
            step: 1,
            'aria-label': loc('clips.size_in_mb'),
            title: loc('clips.empty_follows_global_size_0_best_quality'),
            placeholder: loc('clips.global'),
            oninput: e =>
              set('mb', Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber >= 0 ? e.target.valueAsNumber : undefined, 250)
          });
          const reset = hL(
            'button',
            {
              class: 'icon-btn size-reset hidden',
              title: loc('clips.reset_clip_to_auto'),
              'aria-label': loc('clips.reset_var_to_auto', { label: c.label }),
              onclick: () => {
                overrides[i] = null;
                height.value = fps.value = rate.value = size.value = '';
                mark();
                refresh();
              }
            },
            icon(SIZE_ICONS.undo)
          );
          const sz = hL('span', { class: 'sz' }),
            quality = hL('span', { class: 'q' });
          const field = (ic, label, control, tail) =>
            hL(
              control.hit ? 'div' : 'label',
              { class: `size-field ${control.hit ? 'is-pick' : ''}` },
              hL('span', { class: 'size-field-ic' }, icon(ic)),
              hL('span', { class: 'size-field-body' }, hL('span', { class: 'size-field-l' }, label), control.shown || control),
              hL('span', { class: 'size-field-x' }, tail || icon(SIZE_ICONS.chevron)),
              control.hit || null
            );
          const fields = {
            height: field(PICK_ICONS.monitor, loc('clips.resolution'), height),
            fps: field(PICK_ICONS.speed, loc('clips.frame_rate'), fps),
            videoKbps: field(SIZE_ICONS.pulse, loc('clips.bitrate'), rate, 'Mbps'),
            mb: field(SIZE_ICONS.file, loc('clips.size'), size, 'MB')
          };
          const mark = () => {
            for (const [k, f] of Object.entries(fields)) f.classList.toggle('set', overrides[i]?.[k] !== undefined);
            reset.classList.toggle('hidden', !overrides[i]);
          };
          const el = hL(
            'div',
            { class: 'size-row size-clip-row' },
            hL(
              'div',
              { class: 'size-card-head' },
              hL('span', { class: 'size-card-ic' }, icon(ICONS.film)),
              hL('span', { class: 't', title: c.label }, c.label),
              hL('span', { class: 'size-card-dur' }, icon(PICK_ICONS.clock), `${Math.round(c.seconds)} s`),
              sz,
              quality,
              reset
            ),
            hL('div', { class: 'size-fields' }, ...Object.values(fields))
          );
          return {
            el,
            update: p => {
              el.className = `size-row size-clip-row q-${p.quality}`;
              const src = p.src || state.settings.hlae || {};
              height.options(
                [2160, 1440, 1080, 720, 540, 480, 360].filter(v => v <= src.height),
                p.height
              );
              fps.options(
                [240, 144, 120, 60, 30].filter(v => v <= src.fps),
                p.fps
              );
              I18n.bindAttrValue(rate, 'placeholder', loc('clips.auto_var', { rate: (p.videoKbps / 1000).toFixed(1) }));
              I18n.bindAttrValue(size, 'placeholder', loc('clips.global_var', { size: fmtSize(p.bytes) }));
              setLocContent(sz, loc('clips.var_mb', { size: fmtSize(p.bytes) }));
              setLocContent(
                quality,
                p.quality === 'low' ? loc('clips.low_quality_pick_a_bigger_size') : loc('clips.var_quality', { quality: p.quality })
              );
            }
          };
        })
      : [];
  out.append(...rows.map(r => r.el));
  async function refresh() {
    clearTimeout(timer);
    presets.forEach(([v, b]) => b.classList.toggle('on', !isCustom && mb === v));
    customBtn.classList.toggle('on', isCustom);
    customWrap.classList.toggle('hidden', !isCustom);
    const n = ++seq;
    const plans = await guard(() =>
      api.sizePlan({ mb, ids, seconds: clips.map(c => c.seconds), ...(kind === 'clip' ? { overrides: snapshot() } : {}) })
    );
    if (n !== seq || !plans) return;
    if (kind === 'clip') {
      rows.forEach((r, i) => {
        if (plans[i]) r.update(plans[i].kept ? { ...plans[i], quality: 'best', estimated: true } : plans[i]);
      });
      return;
    }
    const line = (p, label) => {
      if (p.kept) p = { ...p, quality: 'best', estimated: true };
      return hL(
        'div',
        { class: `size-row q-${p.quality}` },
        label ? hL('span', { class: 't' }, label) : null,
        hL('span', {}, `${p.width}×${p.height} · ${p.fps} fps · ${p.estimated ? '~' : ''}${fmtRate(p.videoKbps)}`),
        hL('span', { class: 'sz' }, loc('clips.var_mb', { size: fmtSize(p.bytes) })),
        hL(
          'span',
          { class: 'q' },
          p.quality === 'low' ? loc('clips.low_quality_pick_a_bigger_size') : loc('clips.var_quality', { quality: p.quality })
        )
      );
    };
    out.replaceChildren(line(plans[0], loc('clips.var_montage', { time: fmtDur(plans[0].seconds) })));
  }
  const dialog = modal([
    hL('h2', {}, title),
    chips,
    out,
    hL(
      'div',
      { class: 'actions' },
      hL(
        'button',
        { class: 'btn', onclick: () => (onBack ? onBack() : closeModal()) },
        loc(onBack ? 'common.back' : 'common.cancel')
      ),
      hL(
        'button',
        {
          class: 'btn primary',
          onclick: () => {
            if ((state.settings.videoSize?.[kind] || 0) !== mb) save({ videoSize: { [kind]: mb } });
            clearTimeout(timer);
            onGo(mb, kind === 'clip' ? snapshot() : undefined);
          }
        },
        goIcon ? icon(goIcon) : null,
        goLabel
      )
    )
  ]);
  if (kind === 'clip') dialog.classList.add('size-dialog');
  refresh();
}

function confirmRecord(hls, context = {}, timingOverride = null) {
  if (state.env?.capabilities?.recording === false)
    return toast(loc('clips.recording_with_hlae_is_only_supported_on_windows'), 'error');
  const open = rawTiming => {
    const timing = ClipTiming.normalize(rawTiming || timingOverride || state.settings.clipTiming);
    const mins = Math.ceil((estimateSeconds(hls, timing) + Math.max(0, (context.demoCount || 1) - 1) * 40) / 60);
    const timingField = (key, label) =>
      hL(
        'label',
        { class: 'clip-timing-field' },
        hL('span', {}, label),
        hL('input', {
          type: 'number',
          value: timing[key],
          min: ClipTiming.MIN_SEC,
          max: ClipTiming.MAX_SEC,
          step: ClipTiming.STEP_SEC,
          onchange: e => open({ ...timing, [key]: ClipTiming.clampSec(e.target.value, timing[key]) })
        }),
        hL('span', { class: 'unit' }, 's')
      );
    const steps = [
      hL(
        'li',
        {},
        loc('clips.cs2_opens'),
        hL('b', {}, loc('clips.in_a_window_through_hlae')),
        '. ',
        hL('b', {}, loc('clips.keep_using_your_pc')),
        loc('clips.put_other_windows_over_it_or_minimize_it_it_renders_')
      ),
      state.env.cs2Running
        ? hL(
            'li',
            {},
            hL('b', {}, loc('clips.close_your_running_cs2_first')),
            loc('clips.the_recording_session_needs_its_own_cs2')
          )
        : null,
      hL(
        'li',
        {},
        loc('clips.cs2_runs_with'),
        hL('code', {}, '-insecure'),
        loc('clips.no_vac_servers_and'),
        hL('b', {}, loc('clips.is_closed_automatically')),
        loc('clips.when_done_never_join_matches_from_that_session')
      ),
      hL('li', {}, loc('clips.clips_are_saved_to'), hL('code', {}, state.env.outputDir))
    ];
    const dup = hls.filter(x => (context.isClipped ? context.isClipped(x) : clipsOf(x).length));
    const fresh = hls.filter(x => !dup.includes(x));
    const risks = ClipTiming.recordingRisks(hls, timing);
    const dupTitleKey =
      dup.length === hls.length
        ? dup.length > 1
          ? 'clips.all_of_these_were_already_clipped'
          : 'clips.this_one_was_already_clipped'
        : dup.length > 1
          ? 'clips.var_of_these_were_already_clipped'
          : 'clips.var_of_these_was_already_clipped';
    const dupTitle = dupTitleKey.startsWith('clips.var_')
      ? loc(dupTitleKey, { n: dup.length })
      : loc(dupTitleKey);
    const dupExtra = loc(
      dup.length > 1 ? 'clips.rounds_var_recording_them_again_makes_duplicates' : 'clips.round_var_recording_it_again_makes_a_duplicate',
      dup.length > 1 ? { rounds: dup.map(x => x.round).join(', ') } : { round: dup.map(x => x.round).join(', ') }
    );
    modal([
      hL('h2', {}, loc(hls.length > 1 ? 'clips.record_var_clips' : 'clips.record_var_clip', { n: hls.length })),
      hL(
        'p',
        {},
        loc(
          mins > 1
            ? 'clips.cs2_will_play_the_demo_in_the_background_and_hlae_wi'
            : 'clips.cs2_will_play_demo_minute',
          { min: mins }
        )
      ),
      hL(
        'div',
        { class: 'clip-timing' },
        hL('h3', {}, loc('clipTiming.clip_timing')),
        hL(
          'div',
          { class: 'clip-timing-fields' },
          timingField('beforeSec', loc('clipTiming.before_moment')),
          timingField('afterSec', loc('clipTiming.after_moment'))
        ),
        hL('div', { class: 'hint' }, loc('clipTiming.clip_timing_hint'))
      ),
      risks.length
        ? hL(
            'div',
            { class: 'warn-box' },
            hL('b', {}, loc('clipTiming.clip_overlap_risk')),
            hL('div', {}, loc('clipTiming.clip_overlap_warning'))
          )
        : null,
      dup.length ? hL('div', { class: 'warn-box' }, hL('b', {}, dupTitle), dupExtra) : null,
      hL('ul', { class: 'steps' }, ...steps),
      hL(
        'div',
        { class: 'actions' },
        hL('button', { class: 'btn', onclick: () => closeModal() }, loc('common.cancel')),
        dup.length && fresh.length
          ? hL(
              'button',
              { class: 'btn', onclick: () => pickRecordSize(hls, fresh, context, timing) },
              loc('clips.skip_clipped_record_var', { n: fresh.length })
            )
          : null,
        hL(
          'button',
          { class: 'btn primary', onclick: () => pickRecordSize(hls, hls, context, timing) },
          dup.length ? loc('clips.record_all_var', { n: hls.length }) : loc('clips.next')
        )
      )
    ]);
  };
  open(timingOverride);
}

function pickRecordSize(all, hls, context = {}, timingOverride = null) {
  const timing = ClipTiming.normalize(timingOverride || state.settings.clipTiming);
  sizeDialog({
    kind: 'clip',
    title: loc(hls.length > 1 ? 'clips.video_size_var_clips' : 'clips.video_size_var_clip', { n: hls.length }),
    clips: hls.map(x => ({
      label: loc('clips.rvar_var', { round: x.round, title: x.title }),
      seconds: ClipTiming.durationFor(x, timing)
    })),
    goLabel: loc('clips.start_recording'),
    goIcon: ICONS.rec,
    onBack: () => confirmRecord(all, context, timing),
    onGo: (mb, overrides) => startRecord(hls, mb, context, overrides, timing)
  });
}

async function startRecord(hls, mb = state.settings.videoSize?.clip || 0, context = {}, overrides = [], timingOverride = null) {
  if (state.env?.capabilities?.recording === false)
    return toast(loc('clips.recording_with_hlae_is_only_supported_on_windows'), 'error');
  if (state.recording || state.recordStarting) return;
  const clipTiming = ClipTiming.normalize(timingOverride || state.settings.clipTiming);
  const items = context.itemsFor ? context.itemsFor(hls) : hls.map(x => ({ demoPath: state.demo.path, candidateId: x.id }));
  items.forEach((item, i) => {
    if (overrides[i]) item.video = { ...overrides[i] };
  });
  const steamid = context.itemsFor ? undefined : state.analysis.player?.steamid;
  state.recordStarting = true;
  try {
    if (state.settings.clipTiming?.beforeSec !== clipTiming.beforeSec || state.settings.clipTiming?.afterSec !== clipTiming.afterSec) {
      await save({ clipTiming });
    }
    const r = await api.record(items, steamid, { mb, clipTiming });
    state.recording = { total: r.count, log: [] };
    context.onStarted?.(hls);
    renderRecording({ state: 'running', step: 'Starting…', progress: 0 });
  } catch (e) {
    const missingAsset = /HLAE_MISSING:|FFMPEG_MISSING:/.test(e.message);
    const msg = e.message.replace(/^.*(HLAE_MISSING|FFMPEG_MISSING):\s*/, '');
    const status = hL('div', { class: 'hint' });
    const install = missingAsset
      ? hL(
          'button',
          {
            class: 'btn primary',
            onclick: async ev => {
              const btn = ev.currentTarget;
              btn.disabled = true;
              I18n.setText(status, 'recordingAssets.installing_components');
              try {
                const r = await api.assetsUpdate({ asset: 'all', force: false });
                const failed = Array.isArray(r?.failed) && r.failed.length;
                if (failed) throw new Error(failed.map(item => `${item.asset || 'component'}: ${item.error || trKey('recordingAssets.update_failed_short')}`).join('; '));
                toast(trKey('recordingAssets.components_updated'), 'ok');
                await refreshEnv();
                closeModal();
                startRecord(hls, mb, context, overrides, clipTiming);
              } catch (err) {
                status.textContent = '✗ ' + trText(err.message);
                btn.disabled = false;
              }
            }
          },
          loc('recordingAssets.install_update_components')
        )
      : null;
    modal([
      hL('h2', {}, loc('recordingAssets.could_not_start')),
      hL('div', { class: 'err-box' }, msg),
      status,
      hL(
        'div',
        { class: 'actions' },
        hL('button', { class: 'btn', onclick: () => closeModal() }, loc('recordingAssets.close')),
        install
      )
    ]);
  } finally {
    state.recordStarting = false;
  }
}

function localizedRecordingStep(step) {
  const raw = String(step || '');
  if (!raw) return '';
  if (raw === 'Starting…') return trKey('clips.starting');
  if (raw === 'Cancelled') return trKey('main.cancelled');
  if (raw === 'Failed') return trKey('clips.failed');
  let m = /^Done – (\d+) clips? saved$/.exec(raw);
  if (m) return trKey(m[1] === '1' ? 'clips.done_var_clip' : 'clips.done_var_clips', { n: m[1] });
  m = /^Processing clip (\d+)\/(\d+)…$/.exec(raw);
  if (m) return trKey('clips.processing_clip_var_var', { index: m[1], total: m[2] });
  m = /^Encoding "(.*)"…$/.exec(raw);
  if (m) return trKey('clips.encoding_var', { title: m[1] });
  m = /^Fitting "(.*)" into (\d+) MB…$/.exec(raw);
  if (m) return trKey('clips.fitting_var_var', { title: m[1], mb: m[2] });
  return trText(raw);
}

function renderRecording(u) {
  const r = state.recording || { log: [] };
  if (u.log) r.log.push(u.log);
  if (u.step) r.step = u.step;
  if (u.progress !== undefined) r.progress = u.progress;
  if (u.clipIndex !== undefined) r.clipIndex = u.clipIndex;
  if (u.state) r.state = u.state;
  if (u.error) r.error = u.error;
  state.recording = r;
  const done = ['done', 'error', 'cancelled'].includes(r.state);
  const titleKey =
    r.state === 'done'
      ? 'clips.clips_ready'
      : r.state === 'error'
        ? 'clips.recording_failed'
        : r.state === 'cancelled'
          ? 'clips.recording_cancelled'
          : 'clips.recording_highlights';
  modal(
    [
      hL('h2', {}, loc(titleKey)),
      hL('div', { class: 'step' }, locFn(() => localizedRecordingStep(r.step))),
      hL(
        'div',
        { class: `progress ${r.state === 'running' && !r.progress ? 'indet' : ''}` },
        hL('div', { style: { width: `${Math.round((r.progress || 0) * 100)}%` } })
      ),
      r.state === 'running'
        ? hL(
            'div',
            { class: 'info-box' },
            loc('clips.recording_in_the_background_keep_using_your_pc_cs2_c')
          )
        : null,
      r.error ? hL('div', { class: 'err-box' }, r.error) : null,
      r.log.length ? hL('div', { class: 'log' }, ...r.log.map(l => hL('div', {}, l))) : null,
      hL(
        'div',
        { class: 'actions' },
        done
          ? [
              hL(
                'button',
                {
                  class: 'btn',
                  onclick: () => {
                    state.recording = null;
                    closeModal();
                    if (state.view === 'highlights') renderHighlights(false);
                    else renderDetail();
                  }
                },
                loc('common.close')
              ),
              r.state === 'done'
                ? hL(
                    'button',
                    {
                      class: 'btn primary',
                      onclick: () => {
                        state.recording = null;
                        closeModal();
                        showView('clips');
                      }
                    },
                    icon(ICONS.film),
                    loc('clips.view_clips')
                  )
                : null
            ]
          : hL('button', { class: 'btn danger', onclick: () => api.cancelRecord() }, loc('common.cancel'))
      )
    ],
    { onClose: false }
  );
  if (done) {
    refreshEnv();
    loadClipCount().then(() => {
      if (state.view === 'matches' && state.demo) renderDetail();
    });
  }
}
api.onRecord(u => renderRecording(u));

