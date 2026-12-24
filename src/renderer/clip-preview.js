/* global api, state, h, icon, ICONS, toast, spinner, modal, closeModal, trKey, renderHighlights, RecordingDirector, ClipPreview, ClipPreviewRender */
'use strict';

// Animated 3D blockout look-ahead for queued clips (Recording director / Highlight studio queue).
// Read-only: requests the parsed preview plan via `api.previewPlan` and renders deterministic SVG
// frames with auto-playing/looping playback and a simple frame scrubber. Never starts recording,
// CS2 or HLAE.
const ClipPreviewUI = (() => {
  const PREVIEW_WARNING_KEYS = Object.freeze({
    anchors_missing: 'clipPreview.warn_anchors_missing',
    anchors_invalid: 'clipPreview.warn_anchors_invalid',
    missing_game_time_offset: 'clipPreview.warn_missing_game_time_offset',
    focus_missing: 'clipPreview.warn_focus_missing',
    anchor_tick_missing: 'clipPreview.warn_anchor_tick_missing',
    window_empty: 'clipPreview.warn_window_empty',
    window_short: 'clipPreview.warn_window_short',
    coverage_gap: 'clipPreview.warn_coverage_gap',
    path_failed: 'clipPreview.warn_path_failed',
    camera_fallback_pov: 'clipPreview.warn_camera_fallback_pov',
    map_missing: 'clipPreview.warn_map_missing',
    track_missing: 'clipPreview.warn_track_missing',
    no_pov_track: 'clipPreview.warn_no_pov_track',
    clip_window_approximate: 'clipPreview.warn_clip_window_approximate',
    synthetic_map: 'clipPreview.warn_synthetic_map',
    local_map_loaded: 'clipPreview.warn_local_map_loaded',
    local_map_missing: 'clipPreview.warn_local_map_missing',
    local_map_invalid: 'clipPreview.warn_local_map_invalid',
    preview_approximation: 'clipPreview.warn_preview_approximation',
    geometry_cached: 'clipPreview.warn_geometry_cached'
  });

  const translate = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);

  function warningText(warning, translateFn = translate) {
    if (!warning) return '';
    const key = PREVIEW_WARNING_KEYS[warning.code];
    if (key) {
      const text = translateFn(key, warning.params || {});
      if (text && text !== key) return text;
    }
    return warning.message || warning.code || '';
  }

  function formatSeconds(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n.toFixed(2) : '0.00';
  }

  function frameStatusText(frame, total, timeSec, durationSec, translateFn = translate) {
    return translateFn('clipPreview.frame_status', {
      frame: frame + 1,
      total,
      time: formatSeconds(timeSec),
      duration: formatSeconds(durationSec)
    });
  }

  function presetName(preset) {
    if (typeof RecordingDirector !== 'undefined' && RecordingDirector && typeof RecordingDirector.presetName === 'function') {
      return RecordingDirector.presetName(preset, translate);
    }
    return (preset && (preset.name || preset.id)) || '';
  }

  function summaryChips(preset, catalog) {
    if (typeof RecordingDirector === 'undefined' || !RecordingDirector) return [];
    const fields = catalog && catalog.effectFields;
    const cameraFields = catalog && catalog.cameraFields;
    const camera = RecordingDirector.cameraSummary(
      preset,
      cameraFields && typeof cameraFields === 'object' ? cameraFields : RecordingDirector.FALLBACK_CAMERA_FIELDS,
      translate
    );
    const effects = RecordingDirector.effectSummary(
      preset,
      fields && typeof fields === 'object' ? fields : RecordingDirector.FALLBACK_EFFECT_FIELDS,
      translate
    );
    return [
      ...camera.map(text => ({ text, camera: true })),
      ...effects.map(text => ({ text, camera: false }))
    ];
  }

  async function ensureCatalog(explicit) {
    let catalog = explicit;
    if (!catalog || !Array.isArray(catalog.presets) || !catalog.presets.length) {
      if (state && state.hl && state.hl.presetCatalog && Array.isArray(state.hl.presetCatalog.presets)) {
        catalog = state.hl.presetCatalog;
      }
    }
    if (!catalog || !Array.isArray(catalog.presets) || !catalog.presets.length) {
      try {
        const raw = await api.presetsList();
        catalog =
          typeof RecordingDirector !== 'undefined' && RecordingDirector && typeof RecordingDirector.normalizeCatalog === 'function'
            ? RecordingDirector.normalizeCatalog(raw)
            : raw;
        if (state && state.hl) state.hl.presetCatalog = catalog;
      } catch {
        catalog = { presets: [], builtinIds: [], defaultPresetId: 'pov-only' };
      }
    }
    return catalog;
  }

  function initialPresetId(item, catalog) {
    if (typeof RecordingDirector !== 'undefined' && RecordingDirector && typeof RecordingDirector.presetIdFor === 'function' && state?.hl) {
      return RecordingDirector.presetIdFor(state.hl, item);
    }
    return (catalog && catalog.defaultPresetId) || 'pov-only';
  }

  function toDataUrl(svg) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }

  let active = null;
  let loadToken = 0;

  function stopPlayback() {
    if (!active) return;
    active.playing = false;
    if (active.timer) {
      clearTimeout(active.timer);
      active.timer = null;
    }
  }

  function clearActive() {
    stopPlayback();
    active = null;
  }

  function renderLoading(root, message) {
    root.replaceChildren(
      h(
        'div',
        { class: 'clip-preview clip-preview-loading' },
        h(
          'header',
          { class: 'clip-preview-head' },
          h(
            'div',
            {},
            h('span', { class: 'hl-kicker' }, trKey('clipPreview.kicker')),
            h('h2', {}, trKey('clipPreview.title'))
          ),
          h(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: trKey('clipPreview.close'),
              'aria-label': trKey('clipPreview.close'),
              onclick: () => closeModal(clearActive)
            },
            icon(ICONS.x)
          )
        ),
        h('div', { class: 'clip-preview-loading-body', role: 'status' }, spinner(24), h('span', {}, message))
      )
    );
  }

  function renderError(root, message, retry) {
    root.replaceChildren(
      h(
        'div',
        { class: 'clip-preview' },
        h(
          'header',
          { class: 'clip-preview-head' },
          h(
            'div',
            {},
            h('span', { class: 'hl-kicker' }, trKey('clipPreview.kicker')),
            h('h2', {}, trKey('clipPreview.title'))
          ),
          h(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: trKey('clipPreview.close'),
              'aria-label': trKey('clipPreview.close'),
              onclick: () => closeModal(clearActive)
            },
            icon(ICONS.x)
          )
        ),
        h(
          'div',
          { class: 'err-box clip-preview-error', role: 'alert' },
          h('span', {}, trKey('clipPreview.load_error', { message })),
          h('button', { class: 'btn', type: 'button', onclick: retry }, trKey('common.try_again'))
        ),
        h(
          'div',
          { class: 'clip-preview-foot' },
          h('button', { class: 'btn', type: 'button', onclick: () => closeModal(clearActive) }, trKey('clipPreview.close'))
        )
      )
    );
  }

  function phaseLabel(plan, frame) {
    if (frame?.camera?.phase === 'preset') return trKey('clipPreview.camera_preset', { mode: plan.cameraPlan?.mode || '' });
    if (frame?.camera?.phase === 'pov-fallback') return trKey('clipPreview.camera_fallback');
    return trKey('clipPreview.camera_pov');
  }

  function renderLoaded(root, session) {
    const { plan, frames, catalog, selectedId, item } = session;
    const preset = session.preset;
    const frameUrls = frames.map(frame => toDataUrl(frame.svg));
    const firstTime = frames[0] ? frames[0].timeSec : 0;
    const totalDuration = plan.clip.durationSec;
    const img = h('img', {
      class: 'clip-preview-frame',
      alt: trKey('clipPreview.approx_badge'),
      draggable: 'false',
      src: frameUrls[0]
    });
    const status = h('span', { class: 'clip-preview-status', 'aria-live': 'polite' });
    const slider = h('input', {
      class: 'clip-preview-slider',
      type: 'range',
      min: 0,
      max: Math.max(0, frames.length - 1),
      step: 1,
      value: 0,
      'aria-label': trKey('clipPreview.timeline_label'),
      oninput: e => {
        stopPlayback();
        session.playing = false;
        session.index = Math.max(0, Math.min(frames.length - 1, Number(e.target.value) || 0));
        showFrame(session.index);
        updatePlayButton();
      }
    });
    const playBtn = h(
      'button',
      {
        class: 'btn clip-preview-play',
        type: 'button',
        onclick: () => togglePlayback(session)
      },
      icon(ICONS.play),
      h('span', { class: 'clip-preview-play-label' }, trKey('clipPreview.play'))
    );
    function updatePlayButton() {
      playBtn.setAttribute('aria-pressed', String(!!session.playing));
      playBtn.querySelector('.clip-preview-play-label').textContent = trKey(session.playing ? 'clipPreview.pause' : 'clipPreview.play');
    }
    function showFrame(index) {
      const frame = frames[index];
      if (!frame) return;
      img.src = frameUrls[index];
      slider.value = String(index);
      status.textContent = frameStatusText(index, frames.length, frame.timeSec, totalDuration);
      session.frameLabel.textContent = phaseLabel(plan, plan.frames[index]);
    }
    session.img = img;
    session.slider = slider;
    session.status = status;
    session.playBtn = playBtn;
    session.updatePlayButton = updatePlayButton;
    session.frameLabel = h('span', { class: 'clip-preview-phase' });

    const restartBtn = h(
      'button',
      {
        class: 'btn clip-preview-restart',
        type: 'button',
        title: trKey('clipPreview.restart'),
        'aria-label': trKey('clipPreview.restart'),
        onclick: () => {
          stopPlayback();
          session.playing = false;
          session.index = 0;
          showFrame(0);
          updatePlayButton();
          startPlayback(session);
        }
      },
      icon(
        '<path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
      ),
      h('span', {}, trKey('clipPreview.restart'))
    );

    const presetOptions = (catalog.presets || []).map(presetOption =>
      h('option', { value: presetOption.id }, presetName(presetOption))
    );
    const presetSelect = h(
      'select',
      {
        class: 'director-select clip-preview-preset-select',
        'aria-label': trKey('clipPreview.preset_label'),
        onchange: e => {
          const nextId = e.target.value;
          if (nextId && nextId !== session.selectedId) {
            loadPreset(nextId, session.root, session.item, session.catalog, session.onApply);
          }
        }
      },
      ...presetOptions
    );
    presetSelect.value = selectedId;

    const chips = summaryChips(preset, catalog);
    const warnings = Array.isArray(plan.warnings) ? plan.warnings : [];
    const notices = Array.isArray(plan.notices) ? plan.notices : [];
    const cameraPlan = plan.cameraPlan || {};
    const cameraLines = [
      trKey('clipPreview.camera_mode', { mode: String(cameraPlan.mode || 'pov') }),
      cameraPlan.used && cameraPlan.window
        ? trKey('clipPreview.camera_window', {
            start: cameraPlan.window.startTick,
            end: cameraPlan.window.endTick,
            startSec: formatSeconds(cameraPlan.window.startTick / plan.tickrate),
            endSec: formatSeconds(cameraPlan.window.endTick / plan.tickrate)
          })
        : trKey(cameraPlan.fallback ? 'clipPreview.camera_fallback' : 'clipPreview.camera_pov'),
      cameraPlan.fov ? trKey('clipPreview.camera_fov', { start: cameraPlan.fov.start, end: cameraPlan.fov.end }) : null
    ].filter(Boolean);

    const viewer = h(
      'div',
      { class: 'clip-preview-viewer' },
      h(
        'div',
        { class: 'clip-preview-stage' },
        img,
        h('span', { class: 'pill clip-preview-badge' }, trKey('clipPreview.approx_badge')),
        warnings.length
          ? h('span', { class: 'pill clip-preview-warn-pill' }, trKey('clipPreview.warnings_count', { n: warnings.length }))
          : null
      ),
      h(
        'div',
        { class: 'clip-preview-controls' },
        playBtn,
        restartBtn,
        slider,
        status
      ),
      h(
        'div',
        { class: 'clip-preview-meta-row' },
        h('span', { class: 'clip-preview-stats' }, trKey('clipPreview.stats', {
          frames: plan.frameCount,
          players: plan.summary.playerCount,
          kills: plan.summary.kills,
          shots: plan.summary.shots,
          nades: plan.summary.nades
        })),
        h('span', { class: 'clip-preview-phase-wrap' }, session.frameLabel)
      )
    );

    const side = h(
      'aside',
      { class: 'clip-preview-side' },
      h(
        'section',
        { class: 'clip-preview-panel' },
        h('h3', {}, trKey('clipPreview.summary_title')),
        h(
          'p',
          { class: 'clip-preview-preset-desc' },
          RecordingDirector.presetDescription(preset, translate) || trKey('recordingDirector.no_description')
        ),
        chips.length
          ? h(
              'div',
              { class: 'director-effect-chips' },
              ...chips.map(chip => h('span', { class: `director-effect-chip${chip.camera ? ' director-camera-chip' : ''}` }, chip.text))
            )
          : h('div', { class: 'director-effect-none' }, trKey('recordingDirector.no_extra_effects')),
        h(
          'div',
          { class: 'clip-preview-camera-lines' },
          ...cameraLines.map(line => h('span', {}, line))
        )
      ),
      h(
        'section',
        { class: 'clip-preview-panel' },
        h('h3', {}, trKey('clipPreview.warnings_title')),
        warnings.length
          ? h(
              'ul',
              { class: 'clip-preview-warning-list' },
              ...warnings.map(w => h('li', {}, warningText(w)))
            )
          : h('p', { class: 'hint' }, trKey('clipPreview.no_warnings')),
        notices.length
          ? [
              h('h3', { class: 'clip-preview-notice-head' }, trKey('clipPreview.notices_title')),
              h(
                'ul',
                { class: 'clip-preview-notice-list' },
                ...notices.map(w => h('li', {}, warningText(w)))
              )
            ]
          : null
      )
    );

    const applyLabel = selectedId ? trKey('clipPreview.apply') : trKey('clipPreview.close');
    const body = h(
      'div',
      { class: 'clip-preview-body' },
      viewer,
      side
    );

    root.replaceChildren(
      h(
        'div',
        { class: 'clip-preview' },
        h(
          'header',
          { class: 'clip-preview-head' },
          h(
            'div',
            {},
            h('span', { class: 'hl-kicker' }, trKey('clipPreview.kicker')),
            h('h2', {}, trKey('clipPreview.title')),
            h('p', { class: 'clip-preview-sub' }, trKey('clipPreview.subtitle'))
          ),
          h(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: trKey('clipPreview.close'),
              'aria-label': trKey('clipPreview.close'),
              onclick: () => closeModal(clearActive)
            },
            icon(ICONS.x)
          )
        ),
        h(
          'div',
          { class: 'clip-preview-preset-row' },
          h(
            'label',
            { class: 'clip-preview-preset-field' },
            h('span', { class: 'director-field-label' }, trKey('clipPreview.preset_label')),
            presetSelect
          ),
          h('span', { class: 'hint' }, trKey('clipPreview.preset_hint'))
        ),
        body,
        h(
          'footer',
          { class: 'clip-preview-foot' },
          h('span', { class: 'hint clip-preview-readonly' }, trKey('clipPreview.read_only_note')),
          h('span', { class: 'spacer' }),
          h('button', { class: 'btn', type: 'button', onclick: () => closeModal(clearActive) }, trKey('clipPreview.close')),
          h(
            'button',
            {
              class: 'btn primary',
              type: 'button',
              onclick: () => {
                if (!session.selectedId) return;
                if (typeof session.onApply === 'function') session.onApply(session.selectedId);
                else if (typeof RecordingDirector !== 'undefined' && RecordingDirector?.assignQueuedPreset) {
                  RecordingDirector.assignQueuedPreset(item, session.selectedId);
                  if (typeof renderHighlights === 'function' && state?.view === 'highlights') renderHighlights(false);
                }
                toast(trKey('clipPreview.applied', { name: presetName(preset) }), 'ok');
                closeModal(clearActive);
              }
            },
            icon(ICONS.check),
            applyLabel
          )
        )
      )
    );
    session.showFrame = showFrame;
    session.updatePlayButton = updatePlayButton;
    showFrame(0);
    updatePlayButton();
    startPlayback(session);
  }

  function startPlayback(session) {
    if (!session || session.playing) return;
    const total = session.frames.length;
    if (!total) return;
    session.playing = true;
    session.updatePlayButton?.();
    const interval = Math.max(45, (session.plan.clip.durationSec * 1000) / total);
    const step = () => {
      if (!active || active !== session || !session.playing) return;
      session.index = (session.index + 1) % total;
      session.showFrame?.(session.index);
      session.timer = setTimeout(step, interval);
    };
    session.timer = setTimeout(step, interval);
  }

  function togglePlayback(session) {
    if (session.playing) {
      stopPlayback();
      session.updatePlayButton?.();
    } else {
      if (session.index >= session.frames.length - 1) session.index = -1;
      startPlayback(session);
    }
  }

  async function loadPreset(presetId, root, item, catalog, onApply) {
    const token = ++loadToken;
    stopPlayback();
    renderLoading(root, trKey('clipPreview.loading'));
    try {
      const source = await api.previewPlan({ item, preset: presetId });
      if (token !== loadToken) return;
      const preset = (catalog.presets || []).find(p => p.id === presetId) || source.preset;
      const plan = ClipPreview.buildPreviewPlan({
        replay: source.replay,
        highlight: source.highlight,
        player: source.player,
        recordingMetadata: source.recordingMetadata,
        preset,
        mapStatus: source.mapSource || null
      });
      const mapProvider = source.mapBlockout ? { resolve: () => source.mapBlockout } : null;
      const frames = ClipPreviewRender.renderFrames(plan, {
        width: 720,
        height: 405,
        ...(mapProvider ? { mapProvider } : {})
      });
      if (!frames.length) throw new Error('No preview frames were generated.');
      active = {
        root,
        item,
        catalog,
        onApply,
        selectedId: presetId,
        preset,
        plan,
        frames,
        index: 0,
        playing: false,
        timer: null
      };
      renderLoaded(root, active);
    } catch (error) {
      if (token !== loadToken) return;
      const message = error && error.message ? error.message : String(error);
      renderError(root, message, () => loadPreset(presetId, root, item, catalog, onApply));
    }
  }

  async function open({ item, presetId = null, catalog = null, onApply = null } = {}) {
    if (!item) return null;
    const token = ++loadToken;
    stopPlayback();
    const root = h('div', { class: 'clip-preview-shell' });
    renderLoading(root, trKey('clipPreview.loading'));
    modal(root, {
      wide: true,
      onClose: () => {
        loadToken++;
        clearActive();
      }
    });
    const resolvedCatalog = await ensureCatalog(catalog);
    if (token !== loadToken) return null;
    let selected = presetId;
    if (!selected || !(resolvedCatalog.presets || []).some(p => p.id === selected)) {
      selected = (resolvedCatalog.presets || []).some(p => p.id === initialPresetId(item, resolvedCatalog))
        ? initialPresetId(item, resolvedCatalog)
        : (resolvedCatalog.presets?.[0]?.id || 'pov-only');
    }
    await loadPreset(selected, root, item, resolvedCatalog, onApply);
    return true;
  }

  return {
    PREVIEW_WARNING_KEYS,
    warningText,
    formatSeconds,
    frameStatusText,
    summaryChips,
    open,
    close: () => {
      loadToken++;
      clearActive();
      if (typeof closeModal === 'function') closeModal();
    }
  };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ClipPreviewUI;
