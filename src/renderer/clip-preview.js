/* global api, state, h, hL, loc, locFn, icon, ICONS, toast, spinner, modal, closeModal, trKey, renderHighlights, RecordingDirector, ClipPreview, ClipPreviewRender */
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
      hL(
        'div',
        { class: 'clip-preview clip-preview-loading' },
        hL(
          'header',
          { class: 'clip-preview-head' },
          hL(
            'div',
            {},
            hL('span', { class: 'hl-kicker' }, loc('clipPreview.kicker')),
            hL('h2', {}, loc('clipPreview.title'))
          ),
          hL(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: loc('clipPreview.close'),
              'aria-label': loc('clipPreview.close'),
              onclick: () => closeModal(clearActive)
            },
            icon(ICONS.x)
          )
        ),
        hL('div', { class: 'clip-preview-loading-body', role: 'status' }, spinner(24), hL('span', {}, message))
      )
    );
  }

  function renderError(root, message, retry) {
    root.replaceChildren(
      hL(
        'div',
        { class: 'clip-preview' },
        hL(
          'header',
          { class: 'clip-preview-head' },
          hL(
            'div',
            {},
            hL('span', { class: 'hl-kicker' }, loc('clipPreview.kicker')),
            hL('h2', {}, loc('clipPreview.title'))
          ),
          hL(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: loc('clipPreview.close'),
              'aria-label': loc('clipPreview.close'),
              onclick: () => closeModal(clearActive)
            },
            icon(ICONS.x)
          )
        ),
        hL(
          'div',
          { class: 'err-box clip-preview-error', role: 'alert' },
          hL('span', {}, loc('clipPreview.load_error', { message })),
          hL('button', { class: 'btn', type: 'button', onclick: retry }, loc('common.try_again'))
        ),
        hL(
          'div',
          { class: 'clip-preview-foot' },
          hL('button', { class: 'btn', type: 'button', onclick: () => closeModal(clearActive) }, loc('clipPreview.close'))
        )
      )
    );
  }

  function phaseLabel(plan, frame) {
    if (frame?.camera?.phase === 'preset')
      return trKey('clipPreview.camera_preset', { mode: plan.cameraPlan?.mode || '' });
    if (frame?.camera?.phase === 'pov-fallback') return trKey('clipPreview.camera_fallback');
    return trKey('clipPreview.camera_pov');
  }

  function renderLoaded(root, session) {
    const { plan, frames, catalog, selectedId, item } = session;
    const preset = session.preset;
    const frameUrls = frames.map(frame => toDataUrl(frame.svg));
    const firstTime = frames[0] ? frames[0].timeSec : 0;
    const totalDuration = plan.clip.durationSec;
    const img = hL('img', {
      class: 'clip-preview-frame',
      alt: loc('clipPreview.approx_badge'),
      draggable: 'false',
      src: frameUrls[0]
    });
    const status = hL('span', { class: 'clip-preview-status', 'aria-live': 'polite' });
    const slider = hL('input', {
      class: 'clip-preview-slider',
      type: 'range',
      min: 0,
      max: Math.max(0, frames.length - 1),
      step: 1,
      value: 0,
      'aria-label': loc('clipPreview.timeline_label'),
      oninput: e => {
        stopPlayback();
        session.playing = false;
        session.index = Math.max(0, Math.min(frames.length - 1, Number(e.target.value) || 0));
        showFrame(session.index);
        updatePlayButton();
      }
    });
    const playBtn = hL(
      'button',
      {
        class: 'btn clip-preview-play',
        type: 'button',
        onclick: () => togglePlayback(session)
      },
      icon(ICONS.play),
      hL('span', { class: 'clip-preview-play-label' }, loc('clipPreview.play'))
    );
    function updatePlayButton() {
      playBtn.setAttribute('aria-pressed', String(!!session.playing));
      const labelEl = playBtn.querySelector('.clip-preview-play-label');
      const key = session.playing ? 'clipPreview.pause' : 'clipPreview.play';
      if (typeof I18n !== 'undefined' && I18n.setText) I18n.setText(labelEl, key);
      else labelEl.textContent = trKey(key);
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
    session.frameLabel = hL('span', { class: 'clip-preview-phase' });

    const restartBtn = hL(
      'button',
      {
        class: 'btn clip-preview-restart',
        type: 'button',
        title: loc('clipPreview.restart'),
        'aria-label': loc('clipPreview.restart'),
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
      hL('span', {}, loc('clipPreview.restart'))
    );

    const presetOptions = (catalog.presets || []).map(presetOption =>
      hL('option', { value: presetOption.id }, presetName(presetOption))
    );
    const presetSelect = hL(
      'select',
      {
        class: 'director-select clip-preview-preset-select',
        'aria-label': loc('clipPreview.preset_label'),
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
      loc('clipPreview.camera_mode', { mode: String(cameraPlan.mode || 'pov') }),
      cameraPlan.used && cameraPlan.window
        ? loc('clipPreview.camera_window', {
            start: cameraPlan.window.startTick,
            end: cameraPlan.window.endTick,
            startSec: formatSeconds(cameraPlan.window.startTick / plan.tickrate),
            endSec: formatSeconds(cameraPlan.window.endTick / plan.tickrate)
          })
        : loc(cameraPlan.fallback ? 'clipPreview.camera_fallback' : 'clipPreview.camera_pov'),
      cameraPlan.fov ? loc('clipPreview.camera_fov', { start: cameraPlan.fov.start, end: cameraPlan.fov.end }) : null
    ].filter(Boolean);

    const viewer = hL(
      'div',
      { class: 'clip-preview-viewer' },
      hL(
        'div',
        { class: 'clip-preview-stage' },
        img,
        hL('span', { class: 'pill clip-preview-badge' }, loc('clipPreview.approx_badge')),
        warnings.length
          ? hL('span', { class: 'pill clip-preview-warn-pill' }, loc('clipPreview.warnings_count', { n: warnings.length }))
          : null
      ),
      hL(
        'div',
        { class: 'clip-preview-controls' },
        playBtn,
        restartBtn,
        slider,
        status
      ),
      hL(
        'div',
        { class: 'clip-preview-meta-row' },
        hL('span', { class: 'clip-preview-stats' }, loc('clipPreview.stats', {
          frames: plan.frameCount,
          players: plan.summary.playerCount,
          kills: plan.summary.kills,
          shots: plan.summary.shots,
          nades: plan.summary.nades
        })),
        hL('span', { class: 'clip-preview-phase-wrap' }, session.frameLabel)
      )
    );

    const side = hL(
      'aside',
      { class: 'clip-preview-side' },
      hL(
        'section',
        { class: 'clip-preview-panel' },
        hL('h3', {}, loc('clipPreview.summary_title')),
        hL(
          'p',
          { class: 'clip-preview-preset-desc' },
          RecordingDirector.presetDescription(preset, translate) || loc('recordingDirector.no_description')
        ),
        chips.length
          ? hL(
              'div',
              { class: 'director-effect-chips' },
              ...chips.map(chip => hL('span', { class: `director-effect-chip${chip.camera ? ' director-camera-chip' : ''}` }, chip.text))
            )
          : hL('div', { class: 'director-effect-none' }, loc('recordingDirector.no_extra_effects')),
        hL(
          'div',
          { class: 'clip-preview-camera-lines' },
          ...cameraLines.map(line => hL('span', {}, line))
        )
      ),
      hL(
        'section',
        { class: 'clip-preview-panel' },
        hL('h3', {}, loc('clipPreview.warnings_title')),
        warnings.length
          ? hL(
              'ul',
              { class: 'clip-preview-warning-list' },
              ...warnings.map(w => hL('li', {}, locFn(() => warningText(w))))
            )
          : hL('p', { class: 'hint' }, loc('clipPreview.no_warnings')),
        notices.length
          ? [
              hL('h3', { class: 'clip-preview-notice-head' }, loc('clipPreview.notices_title')),
              hL(
                'ul',
                { class: 'clip-preview-notice-list' },
                ...notices.map(w => hL('li', {}, locFn(() => warningText(w))))
              )
            ]
          : null
      )
    );

    const applyLabel = selectedId ? loc('clipPreview.apply') : loc('clipPreview.close');
    const body = hL(
      'div',
      { class: 'clip-preview-body' },
      viewer,
      side
    );

    root.replaceChildren(
      hL(
        'div',
        { class: 'clip-preview' },
        hL(
          'header',
          { class: 'clip-preview-head' },
          hL(
            'div',
            {},
            hL('span', { class: 'hl-kicker' }, loc('clipPreview.kicker')),
            hL('h2', {}, loc('clipPreview.title')),
            hL('p', { class: 'clip-preview-sub' }, loc('clipPreview.subtitle'))
          ),
          hL(
            'button',
            {
              class: 'icon-btn',
              type: 'button',
              title: loc('clipPreview.close'),
              'aria-label': loc('clipPreview.close'),
              onclick: () => closeModal(clearActive)
            },
            icon(ICONS.x)
          )
        ),
        hL(
          'div',
          { class: 'clip-preview-preset-row' },
          hL(
            'label',
            { class: 'clip-preview-preset-field' },
            hL('span', { class: 'director-field-label' }, loc('clipPreview.preset_label')),
            presetSelect
          ),
          hL('span', { class: 'hint' }, loc('clipPreview.preset_hint'))
        ),
        body,
        hL(
          'footer',
          { class: 'clip-preview-foot' },
          hL('span', { class: 'hint clip-preview-readonly' }, loc('clipPreview.read_only_note')),
          hL('span', { class: 'spacer' }),
          hL('button', { class: 'btn', type: 'button', onclick: () => closeModal(clearActive) }, loc('clipPreview.close')),
          hL(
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
                toast(loc('clipPreview.applied', { name: presetName(preset) }), 'ok');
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
    renderLoading(root, loc('clipPreview.loading'));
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
      if (!frames.length) throw new Error(trKey('clipPreview.no_frames_generated'));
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
    const root = hL('div', { class: 'clip-preview-shell' });
    renderLoading(root, loc('clipPreview.loading'));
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
