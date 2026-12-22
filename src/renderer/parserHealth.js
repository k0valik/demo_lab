/* global api, h, icon, ICONS, mapName, showView, copyText, toast, trKey */
'use strict';

// Persistent parser-compatibility warning in the top bar, plus a popover with the affected demos and
// a copyable diagnostics report. Kept out of app.js so the parse-health feature has its own seam.
(() => {
  const wrap = h('div', { class: 'parser-health-wrap hidden', id: 'parserHealthWrap' });
  const btn = h('button', {
    class: 'parser-health-btn',
    id: 'parserHealthBtn',
    type: 'button',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false'
  });
  const panel = h('div', {
    class: 'parser-health-panel hidden',
    id: 'parserHealthPanel',
    role: 'dialog',
    'aria-modal': 'false'
  });
  wrap.append(btn, panel);
  document.querySelector('.me-wrap')?.before(wrap);

  let data = { parser: {}, items: [] };
  let open = false;
  let known = new Set();
  let loaded = false;
  let lastToast = 0;

  const setOpen = value => {
    open = value && data.items.length > 0;
    panel.classList.toggle('hidden', !open);
    btn.setAttribute('aria-expanded', String(open));
  };
  btn.addEventListener('click', e => {
    e.stopPropagation();
    setOpen(!open);
  });
  document.addEventListener('mousedown', e => {
    if (open && !wrap.contains(e.target)) setOpen(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && open) {
      setOpen(false);
      btn.focus();
    }
  });

  const issueText = issue => {
    if (!issue) return '';
    const key = `parserHealth.${issue.code}`;
    let text;
    if (issue.code === 'missing_events') text = trKey(key, { events: (issue.events || []).join(', ') });
    else if (issue.code === 'missing_event_fields')
      text = trKey(key, { event: issue.event || '?', fields: (issue.fields || []).join(', ') });
    else if (issue.fields?.length) text = trKey(key, { fields: issue.fields.join(', ') });
    else text = trKey(key);
    return text === key ? issue.code : text;
  };

  const itemTitle = item => item.customName || (item.map ? mapName(item.map) : item.name.replace(/\.dem$/i, ''));

  function diagnostics() {
    const lines = [
      'DemoLab parser compatibility report',
      `Generated: ${new Date().toISOString()}`,
      `Parser: ${data.parser?.source || '?'} (${data.parser?.build || '?'})`,
      ''
    ];
    for (const item of data.items) {
      lines.push(`[${item.kind}] ${item.name}${item.customName ? ` (${item.customName})` : ''}`);
      lines.push(`  file: ${item.path || ''}`);
      if (item.map) lines.push(`  map: ${item.map}`);
      if (item.patchVersion) lines.push(`  CS2 patch: ${item.patchVersion}`);
      if (item.gameDirectory) lines.push(`  game directory: ${item.gameDirectory}`);
      if (item.error) lines.push(`  error: ${item.error}`);
      for (const issue of item.issues || []) {
        const details = [];
        if (issue.event) details.push(`event=${issue.event}`);
        if (issue.events?.length) details.push(`events=${issue.events.join(',')}`);
        if (issue.fields?.length) details.push(`fields=${issue.fields.join(',')}`);
        lines.push(`  issue: ${issue.code}${details.length ? ` (${details.join('; ')})` : ''}`);
      }
      lines.push('');
    }
    return lines.join('\n');
  }

  function render() {
    const items = data.items;
    wrap.classList.toggle('hidden', !items.length);
    if (!items.length) {
      setOpen(false);
      btn.replaceChildren();
      panel.replaceChildren();
      return;
    }
    btn.replaceChildren(
      icon(
        '<path d="M12 3.5 2.8 20h18.4z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9v5M12 17h.01" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'
      ),
      h('span', { class: 'ph-label' }, trKey('parserHealth.pill')),
      h('span', { class: 'ph-count' }, String(items.length))
    );
    btn.title = trKey('parserHealth.pillTitle');
    btn.setAttribute('aria-label', `${trKey('parserHealth.pill')} (${items.length})`);
    const parserLine =
      data.parser?.source || data.parser?.build
        ? trKey('parserHealth.parserLine', { source: data.parser.source || '?', build: data.parser.build || '?' })
        : '';
    panel.replaceChildren(
      h(
        'div',
        { class: 'ph-head' },
        h(
          'div',
          { class: 'ph-heading' },
          h('h3', {}, trKey('parserHealth.title')),
          h('div', { class: 'ph-summary' }, trKey('parserHealth.summary'))
        ),
        h(
          'button',
          {
            class: 'icon-btn ph-close',
            type: 'button',
            title: trKey('common.close'),
            'aria-label': trKey('common.close'),
            onclick: () => setOpen(false)
          },
          icon(ICONS.x)
        )
      ),
      h(
        'div',
        { class: 'ph-list' },
        ...items.map(item => {
          const meta = [];
          if (item.map) meta.push(mapName(item.map));
          if (item.patchVersion) meta.push(trKey('parserHealth.patch', { version: item.patchVersion }));
          const status = item.kind === 'failure' ? trKey('parserHealth.failure') : trKey('parserHealth.warning');
          return h(
            'div',
            { class: 'ph-item' },
            h(
              'div',
              { class: 'ph-item-head' },
              h(
                'div',
                { class: 'ph-item-title' },
                h('div', { class: 'ph-name' }, itemTitle(item)),
                h('div', { class: 'ph-file' }, item.name)
              ),
              h('span', { class: `pill ${item.kind === 'failure' ? 'bad' : 'warn'}` }, status)
            ),
            meta.length ? h('div', { class: 'ph-meta' }, meta.join(' · ')) : null,
            item.error ? h('div', { class: 'ph-error' }, item.error) : null,
            item.issues?.length ? h('ul', { class: 'ph-issues' }, ...item.issues.map(issue => h('li', {}, issueText(issue)))) : null
          );
        })
      ),
      parserLine ? h('div', { class: 'ph-parser' }, parserLine) : null,
      h(
        'div',
        { class: 'ph-actions' },
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: async () => {
              await copyText(diagnostics());
              toast('Diagnostics copied', 'ok');
            }
          },
          trKey('parserHealth.copy')
        ),
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            onclick: () => {
              setOpen(false);
              showView('matches');
            }
          },
          trKey('parserHealth.openMatches')
        )
      )
    );
  }

  function update(next, announce = false) {
    data = {
      parser: next?.parser || {},
      items: Array.isArray(next?.items) ? next.items : []
    };
    const keys = new Set(data.items.map(item => item.key));
    if (announce && loaded) {
      const added = Array.isArray(next?.added) && next.added.length ? next.added : [...keys].filter(key => !known.has(key));
      if (added.length && Date.now() - lastToast > 15000) {
        lastToast = Date.now();
        toast(trKey('parserHealth.toast'), 'error');
      }
    }
    known = keys;
    loaded = true;
    render();
  }

  api.onParserHealth(state => update(state, true));
  api.onParserHealthOpen(() => {
    if (data.items.length) setOpen(true);
  });
  api
    .parserHealth()
    .then(state => update(state, false))
    .catch(() => {});

  globalThis.ParserHealth = { render };
})();
