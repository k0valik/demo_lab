/* global state, DependencyModel, DependencyActions, hL, loc, trKey, icon, ICONS, modal, closeModal, toast, renderStatus */
'use strict';

// Dependency Center renderer (top-bar chips + popover + Settings card body). Uses keyed localization
// descriptors (`loc`/`hL`) for new copy; dynamic version/path/source values stay raw data strings.
const DependencyUI = (() => {
  const d = () => state.dependencies || {};
  const tr = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);
  const locValue = key => (typeof loc === 'function' ? loc(key) : key);
  const modelFor = () => DependencyModel.model(d().data, state.env);
  const setChildren = (el, nodes) => {
    if (!el) return;
    if (typeof el.replaceChildren === 'function') el.replaceChildren(...nodes);
    else if (Array.isArray(nodes)) el.children = nodes;
  };
  const classToggle = (el, name, on) => {
    if (el?.classList) el.classList.toggle(name, !!on);
  };
  const setAttr = (el, name, value) => {
    if (typeof el?.setAttribute === 'function') el.setAttribute(name, value);
  };

  function mergedErrors(model) {
    return { ...(model.errors || {}), ...(d().lastErrors || {}) };
  }

  function pillNode(state, errors) {
    const info = DependencyModel.pill(state, errors);
    return hL('span', { class: `pill ${info.kind}`, 'data-dep-pill': state.id }, info.text);
  }

  function metaNodes(state) {
    const nodes = [];
    const add = (text, cls = '') => {
      if (text) nodes.push(hL('span', { class: `dep-meta-item ${cls}`.trim() }, String(text)));
    };
    add(DependencyModel.provenanceText(state), 'dep-provenance');
    if (state.version) add(tr('dependencies.label_pinned', { version: state.version }));
    const installed = state.installed?.version || state.probe?.version || '';
    if (installed) add(tr('dependencies.label_installed', { version: installed }));
    if (state.probe?.versionUnverified) add(tr('dependencies.status_unknown_version'), 'dep-unverified');
    const size = DependencyModel.formatSize(state.pinned?.size);
    if (size) add(size);
    if (state.license) add(tr('dependencies.label_license', { license: state.license }));
    if (Array.isArray(state.featureGates) && state.featureGates.length) {
      add(tr('dependencies.label_features', { features: state.featureGates.join(', ') }));
    }
    return nodes;
  }

  function detailNodes(state, model) {
    const nodes = [];
    if (state.source) {
      nodes.push(
        hL(
          'div',
          { class: 'dep-detail' },
          hL('span', { class: 'dep-k' }, locValue('dependencies.label_source')),
          hL('span', { class: 'mono' }, String(state.source))
        )
      );
    }
    if (state.pinned?.url && state.pinned.url !== state.source) {
      nodes.push(
        hL(
          'div',
          { class: 'dep-detail' },
          hL('span', { class: 'dep-k' }, locValue('dependencies.label_download')),
          hL('span', { class: 'mono' }, String(state.pinned.url))
        )
      );
    }
    const installedPath = state.installed?.path || state.probe?.path || '';
    if (installedPath) {
      nodes.push(
        hL(
          'div',
          { class: 'dep-detail' },
          hL('span', { class: 'dep-k' }, locValue('dependencies.label_path')),
          hL('span', { class: 'mono' }, String(installedPath))
        )
      );
    }
    const missing = Array.isArray(state.probe?.missingFiles) ? state.probe.missingFiles.filter(Boolean) : [];
    if (missing.length) {
      nodes.push(
        hL(
          'div',
          { class: 'dep-detail dep-missing' },
          hL('span', { class: 'dep-k' }, locValue('dependencies.label_missing_files')),
          hL('span', { class: 'mono' }, missing.map(String).join(', '))
        )
      );
    }
    const errors = mergedErrors(model);
    const error = DependencyModel.errorFor(state, errors);
    if (error && state.state !== 'updating') {
      nodes.push(
        hL(
          'div',
          { class: 'dep-error' },
          hL('span', { class: 'dep-k' }, locValue('dependencies.error_label')),
          hL('span', {}, String(error))
        )
      );
    }
    return nodes;
  }

  function progressNodes(state) {
    const ui = d();
    const local = ui.progress?.[state.id] || null;
    let op = state.operation || null;
    if (local) op = { ...(op || {}), ...local };
    if (!op || (op.phase === 'error' && !local)) return [];
    const raw = Number(op.progress);
    const percent = Number.isFinite(raw) ? Math.round(Math.max(0, Math.min(1, raw)) * 100) : null;
    const step = op.step || op.phase || '';
    const text = percent !== null
      ? tr('dependencies.progress_with_percent', { step: step || tr('dependencies.progress_label'), percent })
      : step
        ? tr('dependencies.progress_with_percent', { step, percent: 0 })
        : tr('dependencies.progress_label');
    const bar = hL(
      'div',
      { class: 'dep-progress-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', ...(percent !== null ? { 'aria-valuenow': String(percent) } : {}) },
      hL('span', { class: 'dep-progress-fill', style: { width: `${percent ?? 0}%` } })
    );
    const logs = Array.isArray(ui.logs?.[state.id]) ? ui.logs[state.id] : [];
    return [
      hL(
        'div',
        { class: 'dep-progress' },
        hL('div', { class: 'hint' }, text),
        bar,
        logs.length
          ? hL(
              'div',
              { class: 'dep-logs' },
              hL('div', { class: 'dep-k' }, locValue('dependencies.log_title')),
              ...logs.map(line => hL('div', { class: 'mono' }, String(line)))
            )
          : null
      )
    ].filter(Boolean);
  }

  function actionNodes(state, model) {
    const ui = d();
    const errors = mergedErrors(model);
    const busy = !!(ui.busy || ui.checking);
    const outcome = DependencyModel.actionsForState(state, { busy });
    const nodes = [];
    for (const btn of outcome.buttons || []) {
      const disabled = !!(btn.disabled || busy || ui.busy || state.state === 'updating');
      const label = tr(btn.labelKey, btn.labelVars);
      const attrs = {
        class: btn.kind === 'update' ? 'btn primary' : 'btn',
        type: 'button',
        'data-dep-action': btn.kind,
        'data-dep-id': state.id,
        title: btn.title || undefined
      };
      if (disabled) attrs.disabled = true;
      else {
        attrs.onclick = ev => {
          if (ev) {
            ev.preventDefault?.();
            ev.stopPropagation?.();
          }
          if (btn.onclick === 'update') DependencyActions.update([state.id]);
          else if (btn.onclick === 'check') DependencyActions.check();
        };
      }
      nodes.push(hL('button', attrs, label));
    }
    if (outcome.note) nodes.push(hL('div', { class: 'hint dep-action-note' }, locValue(outcome.note)));
    if (state.state === 'error') {
      const err = DependencyModel.errorFor(state, errors);
      if (err) nodes.push(hL('div', { class: 'dep-error' }, String(err)));
    }
    return nodes;
  }

  function rowNode(state, model) {
    const errors = mergedErrors(model);
    return hL(
      'div',
      { class: `dep-row ${state.optional ? 'optional' : ''} ${state.state ? `state-${state.state}` : ''}`.trim(), 'data-dep-id': state.id, 'data-state': state.state || '' },
      hL(
        'div',
        { class: 'dep-row-head' },
        hL(
          'div',
          { class: 'dep-title' },
          hL('strong', {}, DependencyModel.titleLoc(state.id, state.title)),
          state.optional ? hL('span', { class: 'dep-badge' }, locValue('dependencies.label_optional')) : null
        ),
        pillNode(state, errors)
      ),
      hL('div', { class: 'dep-meta' }, ...metaNodes(state)),
      ...detailNodes(state, model),
      ...progressNodes(state),
      hL('div', { class: 'dep-actions' }, ...actionNodes(state, model))
    );
  }

  function overallInfo(model) {
    const summary = model.summary || {};
    const count = Number(summary.attentionCount || 0);
    if (summary.overall === 'updating') return { kind: 'busy', text: tr('dependencies.center_overall_updating') };
    if (count > 0) return { kind: 'warn', text: tr('dependencies.center_overall_attention', { count }) };
    return { kind: 'ok', text: tr('dependencies.center_overall_ready') };
  }

  function headerNodes(model, { popover = false } = {}) {
    const ui = d();
    const overall = overallInfo(model);
    const release = model.release?.version ? tr('dependencies.center_release', { version: model.release.version }) : '';
    const checkedAt = model.checkedAt ? new Date(model.checkedAt) : null;
    const checkedText =
      checkedAt && !Number.isNaN(checkedAt.getTime())
        ? tr('dependencies.center_checked_at', { time: checkedAt.toLocaleTimeString() })
        : '';
    const busy = !!(ui.loading || ui.checking || ui.busy);
    const candidates = model.ready
      ? DependencyModel.updateCandidates({ summary: model.summary }, null, { executor: 'fraglight-assets' })
      : [];
    const buttons = [
      hL(
        'button',
        {
          class: 'btn',
          type: 'button',
          'data-dep-action': 'check',
          disabled: busy ? true : undefined,
          onclick: () => DependencyActions.check()
        },
        ui.checking ? tr('dependencies.action_checking') : tr('dependencies.action_check')
      )
    ];
    if (candidates.length) {
      buttons.push(
        hL(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-dep-action': 'confirm-update',
            disabled: ui.busy ? true : undefined,
            onclick: () => confirmUpdate(candidates)
          },
          tr('dependencies.action_install_update_short')
        )
      );
    }
    if (popover) {
      buttons.push(
        hL(
          'button',
          {
            class: 'icon-btn dep-close',
            type: 'button',
            title: tr('dependencies.center_close'),
            'aria-label': tr('dependencies.center_close'),
            onclick: () => DependencyActions.closePopover()
          },
          icon(ICONS.x)
        )
      );
    }
    return [
      hL(
        'div',
        { class: 'dep-head' },
        hL(
          'div',
          { class: 'dep-heading' },
          popover ? hL('h3', {}, locValue('dependencies.center_title')) : null,
          hL('div', { class: 'dep-sub' }, ...(release ? [hL('span', {}, release)] : []), ...(checkedText ? [hL('span', {}, ` · ${checkedText}`)] : [])),
          hL('span', { class: `pill ${overall.kind}`, 'data-dep-overall': overall.kind }, overall.text)
        ),
        hL('div', { class: 'dep-head-actions' }, ...buttons)
      )
    ];
  }

  function bodyNodes(model, { popover = false } = {}) {
    const ui = d();
    if (!model.ready) {
      if (ui.loading) return [hL('div', { class: 'dep-empty' }, locValue('dependencies.center_loading'))];
      if (ui.error) {
        return [
          hL(
            'div',
            { class: 'dep-empty dep-error' },
            tr('dependencies.center_error', { error: ui.error }),
            hL('button', { class: 'btn', type: 'button', onclick: () => DependencyActions.load({ force: true }) }, tr('dependencies.action_check'))
          )
        ];
      }
      return [hL('div', { class: 'dep-empty' }, locValue('dependencies.center_empty'))];
    }
    const nodes = [...headerNodes(model, { popover })];
    if (ui.error) nodes.push(hL('div', { class: 'dep-error' }, tr('dependencies.center_error', { error: ui.error })));
    const focus = popover ? d().focus : 'all';
    for (const group of model.groups) {
      nodes.push(
        hL(
          'section',
          { class: `dep-group ${focus === group.id || (focus === 'all' && group.id === 'other') ? 'dep-focus' : ''}`.trim(), 'data-dep-group': group.id },
          hL('h4', {}, locValue(group.titleKey)),
          ...group.states.map(state => rowNode(state, model))
        )
      );
    }
    nodes.push(hL('div', { class: 'dep-consent' }, locValue('dependencies.consent_note')));
    return nodes;
  }

  function renderTopbar(el, currentState) {
    if (!el) return;
    const model = DependencyModel.model(d().data, currentState?.env);
    const ui = d();
    const chips = model.chips.map(chip => {
      const attrs = {
        class: `dep-chip dep-chip-${chip.id}`,
        type: 'button',
        'data-chip': chip.id,
        'aria-haspopup': 'dialog',
        'aria-expanded': ui.open && ui.focus === chip.focus ? 'true' : 'false',
        'aria-label': chip.title,
        title: chip.title
      };
      const children = [
        hL('span', { class: `dot ${chip.kind}` }),
        hL('span', { class: 'dep-chip-label' }, locValue(chip.labelKey))
      ];
      if (chip.count > 0) children.push(hL('span', { class: 'dep-chip-count' }, String(chip.count)));
      if (chip.id === 'deps' && Array.isArray(chip.miniDots)) {
        children.push(
          hL(
            'span',
            { class: 'dep-mini-dots', 'aria-hidden': 'true' },
            ...chip.miniDots.map(dot => hL('span', { class: `dep-mini-dot dot ${dot.kind}`, 'data-mini-chip': dot.id }))
          )
        );
      }
      return hL('button', { ...attrs, onclick: ev => { ev?.preventDefault?.(); ev?.stopPropagation?.(); DependencyActions.togglePopover(chip.focus); } }, ...children);
    });
    setAttr(el, 'aria-label', tr('dependencies.chips_label'));
    setChildren(el, chips);
  }

  function renderPopover() {
    const center = typeof document !== 'undefined' && document.querySelector ? document.querySelector('#dependencyCenter') : null;
    if (!center) return;
    const ui = d();
    if (!ui.open) {
      classToggle(center, 'hidden', true);
      setAttr(center, 'aria-hidden', 'true');
      return;
    }
    classToggle(center, 'hidden', false);
    setAttr(center, 'aria-hidden', 'false');
    setAttr(center, 'aria-label', tr('dependencies.center_title'));
    const model = modelFor();
    const nodes = bodyNodes(model, { popover: true });
    setChildren(center, nodes);
    const focus = ui.focus;
    if (focus && focus !== 'all') {
      try {
        const target = center.querySelector?.(`.dep-group[data-dep-group="${focus}"]`);
        target?.scrollIntoView?.({ block: 'start' });
      } catch {}
    }
  }

  function settingsCard() {
    return hL('div', { class: 'dep-center dep-center-card', id: 'settingsDependenciesBody' }, ...bodyNodes(modelFor(), { popover: false }));
  }

  function updateSettingsCard() {
    const body = typeof document !== 'undefined' && document.querySelector ? document.querySelector('#settingsDependenciesBody') : null;
    if (!body) return;
    setChildren(body, bodyNodes(modelFor(), { popover: false }));
  }

  function renderAll() {
    if (typeof renderStatus === 'function') renderStatus();
    else renderTopbar(typeof document !== 'undefined' && document.querySelector ? document.querySelector('#status') : null, state);
    renderPopover();
    updateSettingsCard();
  }

  function confirmUpdate(ids = []) {
    const model = modelFor();
    if (!model.ready) return;
    const candidates = (Array.isArray(ids) ? ids : [ids]).filter(id => DependencyModel.updateCandidates({ summary: model.summary }, [id], { executor: 'fraglight-assets' }).length);
    if (!candidates.length) {
      if (typeof toast === 'function') toast(tr('dependencies.toast_nothing_to_update'), '');
      return;
    }
    const selected = new Set(candidates);
    const summary = model.summary.byId || {};
    const rows = candidates.map(id => {
      const item = summary[id] || {};
      const box = hL('input', {
        type: 'checkbox',
        checked: true,
        onchange: ev => {
          if (ev?.target?.checked) selected.add(id);
          else selected.delete(id);
        }
      });
      return hL(
        'label',
        { class: 'dep-confirm-row' },
        box,
        hL(
          'span',
          { class: 'dep-confirm-text' },
          hL('strong', {}, DependencyModel.titleLoc(id, item.title)),
          hL('span', { class: 'hint' }, `${tr('dependencies.label_pinned', { version: item.version || '?' })}${item.pinned?.size ? ` · ${DependencyModel.formatSize(item.pinned.size)}` : ''}${item.license ? ` · ${tr('dependencies.label_license', { license: item.license })}` : ''}`),
          item.source ? hL('span', { class: 'mono' }, String(item.source)) : null
        )
      );
    });
    const content = hL(
      'div',
      { class: 'dep-confirm', role: 'dialog', 'aria-label': tr('dependencies.consent_modal_title') },
      hL('h3', {}, locValue('dependencies.consent_modal_title')),
      hL('div', { class: 'dep-confirm-list' }, ...rows),
      hL('div', { class: 'dep-consent' }, locValue('dependencies.consent_note')),
      hL(
        'div',
        { class: 'dep-confirm-actions' },
        hL('button', { class: 'btn', type: 'button', onclick: () => closeModal?.() }, tr('dependencies.consent_modal_cancel')),
        hL(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            'data-dep-action': 'confirm-update-submit',
            onclick: async () => {
              const chosen = [...selected];
              closeModal?.();
              if (chosen.length) await DependencyActions.update(chosen);
            }
          },
          tr('dependencies.consent_modal_confirm')
        )
      )
    );
    if (typeof modal === 'function') modal(content);
  }

  function render(_state) {
    renderAll();
  }

  return {
    render,
    renderAll,
    renderTopbar,
    renderPopover,
    settingsCard,
    updateSettingsCard,
    bodyNodes,
    rowNode,
    confirmUpdate,
    overallInfo
  };
})();

function renderDependenciesSettingsCard() {
  return DependencyUI.settingsCard();
}

globalThis.DependencyUI = DependencyUI;
globalThis.renderDependenciesSettingsCard = renderDependenciesSettingsCard;

if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('mousedown', ev => {
    const ui = state.dependencies;
    if (!ui?.open) return;
    const target = ev.target;
    if (target && typeof target.closest === 'function' && target.closest('.dep-wrap, #dependencyCenter')) return;
    DependencyActions.closePopover();
  });
  document.addEventListener('keydown', ev => {
    const ui = state.dependencies;
    if (ev.key !== 'Escape' || !ui?.open) return;
    const focus = ui.focus;
    DependencyActions.closePopover();
    try {
      const chip = document.querySelector?.(`.dep-chip[data-chip="${focus === 'recording' ? 'rec' : focus === 'economy' ? 'eco' : focus === 'core' ? 'cs2' : focus === 'replay' ? 'replay' : 'deps'}"]`);
      chip?.focus?.();
    } catch {}
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { DependencyUI, renderDependenciesSettingsCard };
