// Pure resolver for the optional recording helper used by the FragLight sidecar for
// `hud: "match"` and `keys` (staged from the pinned fork + vendored parser + pinned Node.js).
// It only checks local files through `exists`; it never downloads, probes PATH or mutates state.
const fs = require('fs');
const path = require('path');

const PARSER_PACKAGE = '@laihoe/demoparser2';
const PARSER_TARGETS = {
  win32: { packageName: '@laihoe/demoparser2-win32-x64-msvc', fileName: 'demoparser2.win32-x64-msvc.node' },
  linux: { packageName: '@laihoe/demoparser2-linux-x64-gnu', fileName: 'demoparser2.linux-x64-gnu.node' }
};

function nodeExecutableName(platform = process.platform) {
  return platform === 'win32' ? 'node.exe' : 'node';
}

function parserTarget(platform = process.platform) {
  return PARSER_TARGETS[platform] || PARSER_TARGETS.win32;
}

function helperRequirements(platform = process.platform) {
  const parser = parserTarget(platform);
  return [
    { rel: nodeExecutableName(platform), label: 'node executable' },
    { rel: 'scripts/hud.cjs', label: 'scripts/hud.cjs' },
    { rel: `node_modules/${PARSER_PACKAGE}/index.js`, label: 'parser shim' },
    { rel: `node_modules/${PARSER_PACKAGE}/package.json`, label: 'parser shim package.json' },
    {
      rel: `node_modules/${parser.packageName}/${parser.fileName}`,
      label: 'parser binary'
    },
    { rel: `node_modules/${parser.packageName}/package.json`, label: 'parser package metadata' }
  ];
}

function candidateDirs({ settings = {}, resourcesPath = process.resourcesPath, repoRoot = path.join(__dirname, '..', '..'), env = process.env } = {}) {
  const candidates = [];
  const add = (dir, source) => {
    if (!dir) return;
    const resolved = path.resolve(String(dir));
    if (!candidates.some(candidate => candidate.dir === resolved)) candidates.push({ dir: resolved, source });
  };
  add(settings?.recordingHelperPath, 'settings.recordingHelperPath');
  add(env?.DEMOLAB_RECORDING_HELPER_DIR, 'DEMOLAB_RECORDING_HELPER_DIR');
  if (env !== process.env) add(process.env.DEMOLAB_RECORDING_HELPER_DIR, 'DEMOLAB_RECORDING_HELPER_DIR');
  if (resourcesPath) add(path.join(resourcesPath, 'recording-helper'), 'packaged resources');
  if (repoRoot) add(path.join(repoRoot, 'build', 'recording-helper'), 'dev build');
  return candidates;
}

function resolveRecordingHelperInfo({
  settings = {},
  resourcesPath = process.resourcesPath,
  repoRoot = path.join(__dirname, '..', '..'),
  platform = process.platform,
  env = process.env,
  exists = fs.existsSync
} = {}) {
  const requirements = helperRequirements(platform);
  const checked = [];
  for (const candidate of candidateDirs({ settings, resourcesPath, repoRoot, env })) {
    const missing = [];
    for (const requirement of requirements) {
      const file = path.join(candidate.dir, ...requirement.rel.split('/'));
      let present = false;
      try {
        present = !!exists(file);
      } catch {}
      if (!present) missing.push({ rel: requirement.rel, label: requirement.label, path: file });
    }
    const entry = { dir: candidate.dir, source: candidate.source, missing };
    checked.push(entry);
    if (!missing.length) {
      const helper = {
        nodePath: path.join(candidate.dir, nodeExecutableName(platform)),
        parserDir: candidate.dir,
        source: candidate.source,
        checked
      };
      return { helper, checked, error: null };
    }
  }
  const checkedText = checked
    .map(entry => `${entry.dir}${entry.missing.length ? ` (missing: ${entry.missing.map(item => item.rel).join(', ')})` : ''}`)
    .join('; ');
  return {
    helper: null,
    checked,
    error: `Recording helper was not found. Checked: ${checkedText || '(no candidates)'}. Stage it with node scripts/recording-helper.js --stage or set settings.recordingHelperPath / DEMOLAB_RECORDING_HELPER_DIR.`
  };
}

function resolveRecordingHelper(options = {}) {
  return resolveRecordingHelperInfo(options).helper;
}

module.exports = {
  PARSER_PACKAGE,
  PARSER_TARGETS,
  nodeExecutableName,
  parserTarget,
  helperRequirements,
  candidateDirs,
  resolveRecordingHelperInfo,
  resolveRecordingHelper
};
