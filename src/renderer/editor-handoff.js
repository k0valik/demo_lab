/* global api, state, h, icon, toast, modal, closeModal, trKey */
'use strict';

// Clips page local editor-handoff export action. The manifest/edit-sheet generation lives in the
// main process (lib/editorHandoff + editorHandoffWriter); this module only drives the folder picker,
// localized status/toasts and result dialog.
const EditorHandoffUI = (() => {
  const EXPORT_ICON =
    '<path d="M12 3v11M7.8 9.8 12 14l4.2-4.2M5 18.5h14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>';
  const t = (key, vars) => (typeof trKey === 'function' ? trKey(key, vars) : key);
  const FILE_KEYS = {
    markdown: 'editorHandoff.file_markdown',
    html: 'editorHandoff.file_html',
    json: 'editorHandoff.file_json',
    csv: 'editorHandoff.file_csv'
  };

  function hasExportableClips(clips) {
    const list = Array.isArray(clips) ? clips : state?.clips || [];
    return list.some(c => c && (c.kind === 'clip' || !c.kind));
  }

  function button() {
    return h(
      'button',
      {
        class: 'btn ghost clips-folder editor-handoff-btn',
        type: 'button',
        title: t('editorHandoff.export_title'),
        'aria-label': t('editorHandoff.export_button'),
        onclick: () => runExport()
      },
      icon(EXPORT_ICON),
      h('span', {}, t('editorHandoff.export_button'))
    );
  }

  function openResultDialog(result) {
    const files = result.files || {};
    const names = result.fileNames || {};
    const rows = ['markdown', 'html', 'json', 'csv'].map(kind =>
      h(
        'div',
        { class: 'editor-handoff-file' },
        h('b', {}, t(FILE_KEYS[kind])),
        h('span', { class: 'mono' }, names[kind] || files[kind] || '')
      )
    );
    modal([
      h('h2', {}, t('editorHandoff.exported_title')),
      h(
        'p',
        { class: 'editor-handoff-summary' },
        t('editorHandoff.exported_summary', {
          clips: result.clipCount ?? 0,
          duration: result.durationLabel || '',
          folder: result.folder || ''
        })
      ),
      h('div', { class: 'editor-handoff-files' }, ...rows),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => closeModal() }, trKey('common.close')),
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            onclick: () => {
              closeModal();
              api.open(result.folder);
            }
          },
          trKey('common.open_folder')
        )
      )
    ]);
  }

  async function runExport() {
    if (!hasExportableClips()) {
      toast(t('editorHandoff.no_clips'), 'error');
      return null;
    }
    const folder = await api.pickFolder(t('editorHandoff.pick_folder_title'));
    if (!folder) return null;
    try {
      const result = await api.exportEditorHandoff(folder, {});
      toast(t('editorHandoff.exported_toast', { clips: result.clipCount ?? 0 }), 'ok');
      openResultDialog(result);
      return result;
    } catch (error) {
      toast(t('editorHandoff.export_failed', { message: error?.message || String(error) }), 'error');
      return null;
    }
  }

  return { hasExportableClips, button, openResultDialog, runExport };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EditorHandoffUI;
if (typeof globalThis !== 'undefined') globalThis.EditorHandoffUI = EditorHandoffUI;
