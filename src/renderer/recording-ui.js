/* global api, state, ClipTiming, PICK_ICONS, ICONS, cmpMenu, h, icon, modal, closeModal, toast, guard, trKey, trText, save, clipsOf, estimateSeconds, refreshEnv, loadClipCount, renderHighlights, renderDetail, showView */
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
function sizeDialog({ kind, title, clips = [], ids, goLabel, goIcon, onBack, onGo }) {
  let mb = state.settings.videoSize?.[kind] || 0;
  let isCustom = mb > 0 && !SIZE_PRESETS.includes(mb);
  const custom = h('input', {
    type: 'number',
    min: 1,
    max: 4000,
    step: 1,
    placeholder: 'MB',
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
  const customWrap = h('span', { class: 'size-custom-wrap', style: { '--c': '#8da2c0' } }, custom, ' MB');
  // Built once (refresh only flips classes) so the custom field keeps focus while typing.
  const tone = v => (!v ? '#5fd38d' : v >= 50 ? '#e8c547' : v >= 25 ? '#f0a64a' : '#ff6b7a');
  const pick = (v, label) =>
    h(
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
  const presets = [[0, pick(0, 'Best quality')], ...SIZE_PRESETS.map(v => [v, pick(v, `${v} MB`)])];
  const customBtn = h(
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
    'Custom'
  );
  const chips = h('div', { class: 'chips size-chips' }, ...presets.map(p => p[1]), customBtn, customWrap);
  const out = h('div', { class: 'size-plan' });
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
          const picker = (key, name, suffix) => {
            const shown = h('span', { class: 'size-field-v' }),
              hit = h('span', { class: 'size-field-hit' });
            let value = '',
              items = [{ value: '', label: 'Auto' }],
              drawn = '';
            const draw = () => {
              const sig = `${value}|${items.map(o => o.label).join(',')}`;
              if (sig === drawn) return; // keeps an open menu alive while other rows re-plan
              drawn = sig;
              shown.textContent = trText(items.find(o => o.value === value)?.label || items[0].label);
              const had = hit.contains(document.activeElement);
              const btn = cmpMenu({
                value,
                items,
                cls: 'size-pick',
                noun: name.toLowerCase(),
                onpick: v => {
                  value = v;
                  draw();
                  set(key, +v || undefined);
                }
              });
              btn.setAttribute('aria-label', `${name}: ${shown.textContent}`);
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
                  { value: '', label: `Auto (${auto}${suffix})` },
                  ...values.map(v => ({ value: String(v), label: `${v}${suffix}` }))
                ];
                if (!items.some(o => o.value === value)) value = '';
                draw();
              }
            };
          };
          const height = picker('height', 'Resolution', 'p'),
            fps = picker('fps', 'Frame rate', ' fps');
          const rate = h('input', {
            type: 'number',
            min: 0.1,
            step: 0.1,
            'aria-label': 'Bitrate in Mbps',
            placeholder: 'Auto',
            oninput: e =>
              set(
                'videoKbps',
                Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber > 0
                  ? Math.round(e.target.valueAsNumber * 1000)
                  : undefined,
                250
              )
          });
          const size = h('input', {
            type: 'number',
            min: 0,
            max: 4000,
            step: 1,
            'aria-label': 'Size in MB',
            title: 'Empty follows global size; 0 = best quality',
            placeholder: 'Global',
            oninput: e =>
              set('mb', Number.isFinite(e.target.valueAsNumber) && e.target.valueAsNumber >= 0 ? e.target.valueAsNumber : undefined, 250)
          });
          const reset = h(
            'button',
            {
              class: 'icon-btn size-reset hidden',
              title: 'Reset clip to auto',
              'aria-label': `Reset ${c.label} to auto`,
              onclick: () => {
                overrides[i] = null;
                height.value = fps.value = rate.value = size.value = '';
                mark();
                refresh();
              }
            },
            icon(SIZE_ICONS.undo)
          );
          const sz = h('span', { class: 'sz' }),
            quality = h('span', { class: 'q' });
          const field = (ic, label, control, tail) =>
            h(
              control.hit ? 'div' : 'label',
              { class: `size-field ${control.hit ? 'is-pick' : ''}` },
              h('span', { class: 'size-field-ic' }, icon(ic)),
              h('span', { class: 'size-field-body' }, h('span', { class: 'size-field-l' }, label), control.shown || control),
              h('span', { class: 'size-field-x' }, tail || icon(SIZE_ICONS.chevron)),
              control.hit || null
            );
          const fields = {
            height: field(PICK_ICONS.monitor, 'Resolution', height),
            fps: field(PICK_ICONS.speed, 'Frame rate', fps),
            videoKbps: field(SIZE_ICONS.pulse, 'Bitrate', rate, 'Mbps'),
            mb: field(SIZE_ICONS.file, 'Size', size, 'MB')
          };
          const mark = () => {
            for (const [k, f] of Object.entries(fields)) f.classList.toggle('set', overrides[i]?.[k] !== undefined);
            reset.classList.toggle('hidden', !overrides[i]);
          };
          const el = h(
            'div',
            { class: 'size-row size-clip-row' },
            h(
              'div',
              { class: 'size-card-head' },
              h('span', { class: 'size-card-ic' }, icon(ICONS.film)),
              h('span', { class: 't', title: c.label }, c.label),
              h('span', { class: 'size-card-dur' }, icon(PICK_ICONS.clock), `${Math.round(c.seconds)} s`),
              sz,
              quality,
              reset
            ),
            h('div', { class: 'size-fields' }, ...Object.values(fields))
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
              rate.placeholder = trText(`Auto (${(p.videoKbps / 1000).toFixed(1)})`);
              size.placeholder = trText(`Global (~${fmtSize(p.bytes)})`);
              sz.textContent = trText(`~${fmtSize(p.bytes)} MB`);
              quality.textContent = trText(p.quality === 'low' ? 'low quality — pick a bigger size' : `${p.quality} quality`);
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
      return h(
        'div',
        { class: `size-row q-${p.quality}` },
        label ? h('span', { class: 't' }, label) : null,
        h('span', {}, `${p.width}×${p.height} · ${p.fps} fps · ${p.estimated ? '~' : ''}${fmtRate(p.videoKbps)}`),
        h('span', { class: 'sz' }, `~${fmtSize(p.bytes)} MB`),
        h('span', { class: 'q' }, p.quality === 'low' ? 'low quality — pick a bigger size' : `${p.quality} quality`)
      );
    };
    out.replaceChildren(line(plans[0], `${fmtDur(plans[0].seconds)} montage`));
  }
  const dialog = modal([
    h('h2', {}, title),
    chips,
    out,
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', onclick: () => (onBack ? onBack() : closeModal()) }, onBack ? 'Back' : 'Cancel'),
      h(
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
  if (state.env?.capabilities?.recording === false) return toast('Recording with HLAE is only supported on Windows.', 'error');
  const open = rawTiming => {
    const timing = ClipTiming.normalize(rawTiming || timingOverride || state.settings.clipTiming);
    const mins = Math.ceil((estimateSeconds(hls, timing) + Math.max(0, (context.demoCount || 1) - 1) * 40) / 60);
    const timingField = (key, label) =>
      h(
        'label',
        { class: 'clip-timing-field' },
        h('span', {}, label),
        h('input', {
          type: 'number',
          value: timing[key],
          min: ClipTiming.MIN_SEC,
          max: ClipTiming.MAX_SEC,
          step: ClipTiming.STEP_SEC,
          onchange: e => open({ ...timing, [key]: ClipTiming.clampSec(e.target.value, timing[key]) })
        }),
        h('span', { class: 'unit' }, 's')
      );
    const steps = [
      h(
        'li',
        {},
        'CS2 opens ',
        h('b', {}, 'in a window through HLAE'),
        '. ',
        h('b', {}, 'Keep using your PC'),
        ': put other windows over it or minimize it (it renders a bit slower when minimized).'
      ),
      state.env.cs2Running ? h('li', {}, h('b', {}, 'Close your running CS2 first'), ' — the recording session needs its own CS2.') : null,
      h(
        'li',
        {},
        'CS2 runs with ',
        h('code', {}, '-insecure'),
        ' (no VAC servers) and ',
        h('b', {}, 'is closed automatically'),
        ' when done. Never join matches from that session.'
      ),
      h('li', {}, 'Clips are saved to ', h('code', {}, state.env.outputDir))
    ];
    const dup = hls.filter(x => (context.isClipped ? context.isClipped(x) : clipsOf(x).length));
    const fresh = hls.filter(x => !dup.includes(x));
    const risks = ClipTiming.recordingRisks(hls, timing);
    modal([
      h('h2', {}, `Record ${hls.length} clip${hls.length > 1 ? 's' : ''}?`),
      h(
        'p',
        {},
        `CS2 will play the demo in the background and HLAE will record each highlight frame by frame. This takes about ${mins} minute${mins > 1 ? 's' : ''}.`
      ),
      h(
        'div',
        { class: 'clip-timing' },
        h('h3', {}, 'Clip timing'),
        h('div', { class: 'clip-timing-fields' }, timingField('beforeSec', 'Before moment'), timingField('afterSec', 'After moment')),
        h('div', { class: 'hint' }, 'Extra footage kept before and after each moment (1.5–5 s), clamped to the round boundaries.')
      ),
      risks.length
        ? h(
            'div',
            { class: 'warn-box' },
            h('b', {}, 'Clip overlap risk'),
            h(
              'div',
              {},
              'Some clips from the same match overlap or are closer than the recorder’s 3 s lead-in. Recording may target the wrong player — shorten the timing or record them separately.'
            )
          )
        : null,
      dup.length
        ? h(
            'div',
            { class: 'warn-box' },
            h(
              'b',
              {},
              `${dup.length === hls.length ? (dup.length > 1 ? 'All of these were' : 'This one was') : `${dup.length} of these ${dup.length > 1 ? 'were' : 'was'}`} already clipped`
            ),
            ` (round${dup.length > 1 ? 's' : ''} ${dup.map(x => x.round).join(', ')}). Recording ${dup.length > 1 ? 'them' : 'it'} again makes duplicates.`
          )
        : null,
      h('ul', { class: 'steps' }, ...steps),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn', onclick: () => closeModal() }, 'Cancel'),
        dup.length && fresh.length
          ? h(
              'button',
              { class: 'btn', onclick: () => pickRecordSize(hls, fresh, context, timing) },
              `Skip clipped · record ${fresh.length}`
            )
          : null,
        h(
          'button',
          { class: 'btn primary', onclick: () => pickRecordSize(hls, hls, context, timing) },
          dup.length ? `Record all ${hls.length}` : 'Next'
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
    title: `Video size · ${hls.length} clip${hls.length > 1 ? 's' : ''}`,
    clips: hls.map(x => ({ label: `R${x.round} ${x.title}`, seconds: ClipTiming.durationFor(x, timing) })),
    goLabel: 'Start recording',
    goIcon: ICONS.rec,
    onBack: () => confirmRecord(all, context, timing),
    onGo: (mb, overrides) => startRecord(hls, mb, context, overrides, timing)
  });
}

async function startRecord(hls, mb = state.settings.videoSize?.clip || 0, context = {}, overrides = [], timingOverride = null) {
  if (state.env?.capabilities?.recording === false) return toast('Recording with HLAE is only supported on Windows.', 'error');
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
    const status = h('div', { class: 'hint' });
    const install = missingAsset
      ? h(
          'button',
          {
            class: 'btn primary',
            onclick: async ev => {
              const btn = ev.currentTarget;
              btn.disabled = true;
              status.textContent = trKey('recordingAssets.installing_components');
              try {
                const r = await api.assetsUpdate({ asset: 'all', force: false });
                const failed = Array.isArray(r?.failed) && r.failed.length;
                if (failed) throw new Error(failed.map(item => `${item.asset || 'component'}: ${item.error || 'update failed'}`).join('; '));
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
          trKey('recordingAssets.install_update_components')
        )
      : null;
    modal([
      h('h2', {}, trKey('recordingAssets.could_not_start')),
      h('div', { class: 'err-box' }, msg),
      status,
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => closeModal() }, trKey('recordingAssets.close')), install)
    ]);
  } finally {
    state.recordStarting = false;
  }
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
  modal(
    [
      h(
        'h2',
        {},
        r.state === 'done'
          ? 'Clips ready 🎬'
          : r.state === 'error'
            ? 'Recording failed'
            : r.state === 'cancelled'
              ? 'Recording cancelled'
              : 'Recording highlights…'
      ),
      h('div', { class: 'step' }, r.step || ''),
      h(
        'div',
        { class: `progress ${r.state === 'running' && !r.progress ? 'indet' : ''}` },
        h('div', { style: { width: `${Math.round((r.progress || 0) * 100)}%` } })
      ),
      r.state === 'running'
        ? h(
            'div',
            { class: 'info-box' },
            'Recording in the background — keep using your PC. CS2 can stay behind other windows or minimized.'
          )
        : null,
      r.error ? h('div', { class: 'err-box' }, r.error) : null,
      r.log.length ? h('div', { class: 'log' }, ...r.log.map(l => h('div', {}, l))) : null,
      h(
        'div',
        { class: 'actions' },
        done
          ? [
              h(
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
                'Close'
              ),
              r.state === 'done'
                ? h(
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
                    'View clips'
                  )
                : null
            ]
          : h('button', { class: 'btn danger', onclick: () => api.cancelRecord() }, 'Cancel')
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

