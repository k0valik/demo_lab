// Local-only writer for the editor handoff bundle (JSON + CSV + Markdown edit sheet + self-contained
// HTML edit sheet). The pure model/rendering lives in editorHandoff.js; this module only validates
// the chosen output folder, writes the four fixed filenames inside it and returns their paths.
'use strict';

const fs = require('fs');
const path = require('path');
const {
  buildEditorHandoff,
  renderEditSheetMarkdown,
  renderEditSheetHtml,
  renderClipsCsv,
  renderHandoffJson
} = require('./editorHandoff');

const HANDOFF_FILES = Object.freeze({
  json: 'editor-handoff.json',
  csv: 'editor-handoff.csv',
  markdown: 'editor-handoff.md',
  html: 'editor-handoff.html'
});

function writeEditorHandoffBundle({ folder, clips, options = {}, fsImpl = fs } = {}) {
  if (typeof folder !== 'string' || !folder.trim() || folder.includes('\u0000')) {
    throw new Error('Choose a folder for the editor handoff.');
  }
  const resolved = path.resolve(folder);
  let stat = null;
  try {
    stat = fsImpl.statSync(resolved);
  } catch {}
  if (stat && !stat.isDirectory()) {
    throw new Error('The editor handoff export path is not a folder.');
  }
  const model = buildEditorHandoff(clips, options);
  if (!model.summary.clipCount) throw new Error('No recorded clips to export.');
  const contents = {
    json: renderHandoffJson(model),
    csv: renderClipsCsv(model),
    markdown: renderEditSheetMarkdown(model),
    html: renderEditSheetHtml(model)
  };
  const files = {};
  try {
    fsImpl.mkdirSync(resolved, { recursive: true });
    for (const key of ['json', 'csv', 'markdown', 'html']) {
      const file = path.join(resolved, HANDOFF_FILES[key]);
      fsImpl.writeFileSync(file, contents[key], 'utf8');
      files[key] = file;
    }
  } catch (error) {
    throw new Error(`Could not write the editor handoff files: ${error.message}`);
  }
  return {
    folder: resolved,
    files,
    fileNames: { ...HANDOFF_FILES },
    schema: model.schema,
    schemaVersion: model.schemaVersion,
    generatedAt: model.generatedAt,
    clipCount: model.summary.clipCount,
    totalDurationSec: model.summary.totalDurationSec,
    durationLabel: model.summary.durationLabel,
    summary: model.summary
  };
}

module.exports = { HANDOFF_FILES, writeEditorHandoffBundle };
