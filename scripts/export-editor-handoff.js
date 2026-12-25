#!/usr/bin/env node
// Export a local editor-oriented handoff bundle (edit sheet Markdown + self-contained HTML,
// machine-readable JSON + CSV) from a DemoLab clip library or clip array. No network/cloud.
//
// Usage:
//   node scripts/export-editor-handoff.js --out <folder> --library <demolab-library.json>
//   node scripts/export-editor-handoff.js --out <folder> --output-dir <clips output folder>
//   node scripts/export-editor-handoff.js --out <folder> --clips <clips.json> [--clip-id <id>...]
// Options: --title <text> --generated-at <iso> --dry-run --json --help
'use strict';

const fs = require('fs');
const path = require('path');
const { buildEditorHandoff } = require('../src/lib/editorHandoff');
const { HANDOFF_FILES, writeEditorHandoffBundle } = require('../src/lib/editorHandoffWriter');

const USAGE = `Usage: node scripts/export-editor-handoff.js --out <folder> [input] [options]
Input:
  --library <file>      demolab-library.json from the clip output folder
  --output-dir <folder> clip output folder (reads <folder>/demolab-library.json)
  --clips <file>        JSON array of clip entries (or { clips: [...] })
  (with no input option: DEMOLAB_LIBRARY or ./demolab-library.json if present)
Options:
  --clip-id <id>        export only this clip id (repeatable)
  --title <text>        handoff title
  --generated-at <iso>  explicit timestamp recorded in the manifest (omitted by default)
  --dry-run             build and print the summary without writing files
  --json                print the result summary as JSON
  --help, -h            show this help`;

function parseArgs(argv = []) {
  const opts = {
    out: null,
    library: null,
    clips: null,
    outputDir: null,
    clipIds: [],
    title: null,
    generatedAt: null,
    dryRun: false,
    json: false,
    help: false
  };
  const take = (i, name) => {
    const value = argv[++i];
    if (value === undefined || value.startsWith('--')) throw new Error(`Missing value for ${name}`);
    return value;
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--out') opts.out = take(i++, '--out');
    else if (arg.startsWith('--out=')) opts.out = arg.slice(6);
    else if (arg === '--library') opts.library = take(i++, '--library');
    else if (arg.startsWith('--library=')) opts.library = arg.slice(10);
    else if (arg === '--clips') opts.clips = take(i++, '--clips');
    else if (arg.startsWith('--clips=')) opts.clips = arg.slice(8);
    else if (arg === '--output-dir') opts.outputDir = take(i++, '--output-dir');
    else if (arg.startsWith('--output-dir=')) opts.outputDir = arg.slice(13);
    else if (arg === '--clip-id') opts.clipIds.push(take(i++, '--clip-id'));
    else if (arg.startsWith('--clip-id=')) opts.clipIds.push(arg.slice(10));
    else if (arg === '--title') opts.title = take(i++, '--title');
    else if (arg.startsWith('--title=')) opts.title = arg.slice(8);
    else if (arg === '--generated-at') opts.generatedAt = take(i++, '--generated-at');
    else if (arg.startsWith('--generated-at=')) opts.generatedAt = arg.slice(15);
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else if (arg.startsWith('-')) throw new Error(`Unknown option: ${arg}`);
    else throw new Error(`Unexpected argument: ${arg}`);
  }
  return opts;
}

function readJson(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    throw new Error(`Could not read ${file}: ${error.message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Could not parse ${file}: ${error.message}`);
  }
}

function loadClips(opts, env = process.env, cwd = process.cwd()) {
  let inputFile = null;
  let value = null;
  if (opts.clips) {
    inputFile = path.resolve(opts.clips);
    value = readJson(inputFile);
  } else if (opts.library) {
    inputFile = path.resolve(opts.library);
    value = readJson(inputFile);
  } else if (opts.outputDir) {
    inputFile = path.join(path.resolve(opts.outputDir), 'demolab-library.json');
    value = readJson(inputFile);
  } else {
    const envLibrary = env.DEMOLAB_LIBRARY ? path.resolve(env.DEMOLAB_LIBRARY) : null;
    const fallback = envLibrary || path.join(cwd, 'demolab-library.json');
    if (!fs.existsSync(fallback)) {
      throw new Error('Choose a clip library with --library, --output-dir or --clips (or set DEMOLAB_LIBRARY).');
    }
    inputFile = fallback;
    value = readJson(inputFile);
  }
  const list = Array.isArray(value) ? value : value && typeof value === 'object' && Array.isArray(value.clips) ? value.clips : null;
  if (!list) throw new Error(`Expected a clip array in ${inputFile}.`);
  if (!opts.clipIds.length) return list;
  const wanted = new Set(opts.clipIds);
  const filtered = list.filter(item => item && typeof item === 'object' && wanted.has(String(item.id)));
  if (!filtered.length) throw new Error(`No clip matched --clip-id: ${opts.clipIds.join(', ')}`);
  return filtered;
}

function main(argv = process.argv.slice(2), { stdout = console.log, stderr = console.error, env = process.env, cwd = process.cwd() } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    stderr(`Error: ${error.message}`);
    stderr(USAGE);
    return 2;
  }
  if (opts.help) {
    stdout(USAGE);
    return 0;
  }
  if (!opts.out || !String(opts.out).trim()) {
    stderr('Error: --out <folder> is required.');
    stderr(USAGE);
    return 2;
  }
  try {
    const clips = loadClips(opts, env, cwd);
    const options = {
      title: opts.title || undefined,
      generatedAt: opts.generatedAt || undefined
    };
    if (opts.dryRun) {
      const model = buildEditorHandoff(clips, options);
      const summary = {
        dryRun: true,
        folder: path.resolve(opts.out),
        fileNames: { ...HANDOFF_FILES },
        schema: model.schema,
        schemaVersion: model.schemaVersion,
        clipCount: model.summary.clipCount,
        totalDurationSec: model.summary.totalDurationSec,
        durationLabel: model.summary.durationLabel,
        acts: model.summary.acts,
        warnings: model.summary.warningCount,
        fallbacks: model.summary.fallbackCount,
        duplicatePairs: model.summary.duplicatePairCount,
        overlapPairs: model.summary.overlapPairCount
      };
      if (opts.json) stdout(JSON.stringify(summary, null, 2));
      else {
        stdout(`Dry run: ${summary.clipCount} clip(s) · ${summary.durationLabel} · ${summary.acts.map(a => a.title).join(' → ') || 'no acts'}`);
        stdout(`Would write: ${Object.values(HANDOFF_FILES).join(', ')} → ${summary.folder}`);
      }
      return 0;
    }
    const result = writeEditorHandoffBundle({ folder: opts.out, clips, options });
    const summary = {
      ok: true,
      folder: result.folder,
      files: result.files,
      fileNames: result.fileNames,
      schema: result.schema,
      schemaVersion: result.schemaVersion,
      generatedAt: result.generatedAt,
      clipCount: result.clipCount,
      totalDurationSec: result.totalDurationSec,
      durationLabel: result.durationLabel,
      acts: result.summary.acts,
      warnings: result.summary.warningCount,
      fallbacks: result.summary.fallbackCount,
      duplicatePairs: result.summary.duplicatePairCount,
      overlapPairs: result.summary.overlapPairCount
    };
    if (opts.json) stdout(JSON.stringify(summary, null, 2));
    else {
      stdout(`Exported ${result.clipCount} clip(s) · ${result.durationLabel} → ${result.folder}`);
      for (const key of ['markdown', 'html', 'json', 'csv']) stdout(`- ${key}: ${result.files[key]}`);
    }
    return 0;
  } catch (error) {
    stderr(`Error: ${error.message}`);
    return 1;
  }
}

if (require.main === module) process.exit(main());

module.exports = { main, parseArgs, loadClips, USAGE };
