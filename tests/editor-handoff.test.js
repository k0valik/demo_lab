const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { spawnSync } = require('node:child_process');
const E = require('../src/lib/editorHandoff');
const { HANDOFF_FILES, writeEditorHandoffBundle } = require('../src/lib/editorHandoffWriter');
const { finalizeJob } = require('../src/lib/recordingRun');
const { loadCatalog, flattenCatalog, createTranslator } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const entries = flattenCatalog(loadCatalog());
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function baseClip(overrides = {}) {
  return {
    id: 'clip-a',
    kind: 'clip',
    file: '/output/2026-01-02 mirage R7 3K.mp4',
    title: '3K',
    candidateId: 'demo-1-r7-p1-1100',
    demoId: 'demo-1',
    demo: 'match-one.dem',
    map: 'de_mirage',
    matchDate: Date.UTC(2026, 0, 2),
    player: 'Player One',
    steamid: '76561190000000001',
    side: 'T',
    round: 7,
    score: 80,
    duration: 6.2,
    weapons: ['AK-47'],
    tags: ['3K', 'headshot'],
    confidence: 'high',
    primary: 'sequence',
    reasons: ['sequence: 3K sequence, fast multikill'],
    evidence: { kills: 'direct', state: 'reconstructed' },
    scoreBreakdown: { total: 80, primaryLane: 'sequence', reasons: ['sequence: 3K sequence'] },
    facets: { sequence: { killCount: 3 } },
    tickrate: 64,
    segments: [{ start: 1000, end: 1400 }],
    actionWindow: { startTick: 1050, endTick: 1300, startSec: 16.4, endSec: 20.3 },
    presetId: 'frag-pop',
    presetVersion: 3,
    presetEffects: { slowmo: true, killFlash: true, flashColor: 'pink' },
    kills: [
      { t: 1.5, tick: 1100, victim: 'Victim One', weapon: 'AK-47', headshot: true, flags: ['Wallbang'] },
      { t: 4.2, tick: 1280, victim: 'Victim Two', weapon: 'AK-47', headshot: true }
    ],
    ...overrides
  };
}

test('roles, acts and suggested order are deterministic and evidence-based', () => {
  const clips = [
    baseClip({ id: 'opener', score: 44, tags: ['opening kill'], reasons: ['impact: opening kill'], kills: [{ t: 1.1, victim: 'O', weapon: 'M4A4', headshot: false }] }),
    baseClip({ id: 'build', score: 55, tags: ['headshot'], reasons: ['execution: 1 headshot'], kills: [{ t: 1.4, victim: 'B', weapon: 'AK-47', headshot: true }] }),
    baseClip({ id: 'climax', score: 85, tags: ['3K', 'fast_3k'], kills: [{ t: 1.2, victim: 'C1', weapon: 'AK-47' }, { t: 1.9, victim: 'C2', weapon: 'AK-47' }, { t: 2.4, victim: 'C3', weapon: 'AK-47' }] }),
    baseClip({ id: 'closer', score: 60, tags: ['round_winning_kill'], reasons: ['impact: round-winning kill'], kills: [{ t: 1.5, victim: 'K', weapon: 'USP-S', headshot: true }] }),
    baseClip({ id: 'chaos', score: 20, tags: ['teamkill', 'chaos'], confidence: 'low', kills: [] }),
    baseClip({ id: 'wild', title: null, score: null, scoreBreakdown: null, primary: null, tags: [], weapons: [], confidence: null, reasons: [], kills: [], duration: null, segments: [], actionWindow: null, clipWindow: null })
  ];
  const model = E.buildEditorHandoff(clips);
  const byId = Object.fromEntries(model.clips.map(c => [c.id, c]));
  assert.equal(byId.opener.role, 'opener');
  assert.equal(byId.build.role, 'build_up');
  assert.equal(byId.climax.role, 'climax');
  assert.equal(byId.closer.role, 'closer');
  assert.equal(byId.chaos.role, 'chaos');
  assert.equal(byId.wild.role, 'wildcard');
  assert.deepEqual(
    model.editPlan.acts.map(a => [a.id, a.clipIds]),
    [
      ['opener', ['opener']],
      ['build_up', ['build']],
      ['climax', ['climax']],
      ['closer', ['closer']],
      ['chaos', ['chaos']],
      ['wildcard', ['wild']]
    ]
  );
  assert.deepEqual(model.editPlan.suggestedOrder, ['opener', 'build', 'climax', 'closer', 'chaos', 'wild']);
  assert(model.clips.every((clip, i) => clip.suggestedOrder === i + 1));
  assert.deepEqual(byId.climax.roleSignals.includes('fast multikill'), true);
  assert.deepEqual(byId.opener.roleSignals.includes('opening kill'), true);
  assert.equal(model.generatedAt, null);

  const again = E.buildEditorHandoff(clips);
  assert.equal(E.renderHandoffJson(model), E.renderHandoffJson(again));
  assert.equal(E.renderEditSheetMarkdown(model), E.renderEditSheetMarkdown(again));
  assert.equal(E.renderEditSheetHtml(model), E.renderEditSheetHtml(again));
  assert.equal(E.renderClipsCsv(model), E.renderClipsCsv(again));
});

test('summary, groups, pacing and runtime handle known and unknown durations', () => {
  const clips = [
    baseClip({ id: 'a', demoId: 'd1', demo: 'm1.dem', map: 'de_mirage', player: 'A', steamid: '76561190000000001', weapons: ['AK-47'], duration: 4, kills: [{ t: 1, victim: 'V1', weapon: 'AK-47' }] }),
    baseClip({ id: 'b', demoId: 'd1', demo: 'm1.dem', map: 'de_mirage', player: 'B', steamid: '76561190000000002', weapons: ['AWP'], duration: 6, kills: [{ t: 1, victim: 'V2', weapon: 'AWP' }] }),
    baseClip({ id: 'c', demoId: 'd2', demo: 'm2.dem', map: 'de_inferno', player: 'A', steamid: '76561190000000001', weapons: ['AK-47'], duration: null, segments: [], clipWindow: null, actionWindow: null, kills: [] })
  ];
  const model = E.buildEditorHandoff(clips);
  assert.equal(model.summary.clipCount, 3);
  assert.equal(model.summary.totalDurationSec, 10);
  assert.equal(model.summary.durationUnknownCount, 1);
  assert.equal(model.summary.durationLabel, '10.0 s');
  assert.deepEqual(model.summary.maps.map(m => [m.map, m.count]), [['de_mirage', 2], ['de_inferno', 1]]);
  assert.equal(model.summary.players.length, 2);
  assert.equal(model.summary.matches.length, 2);
  assert.equal(model.editPlan.groups.byMatch.length, 2);
  assert.equal(model.editPlan.groups.byMap.length, 2);
  assert.equal(model.editPlan.groups.byPlayer.length, 2);
  assert.equal(model.editPlan.groups.byWeapon[0].key, 'AK-47');
  assert.equal(model.editPlan.groups.bySequence.length, 3);
  assert(model.editPlan.pacing.notes.some(note => /1 clip\(s\) have no stored duration/.test(note)));
  assert(model.editPlan.pacing.notes.some(note => /20–50/.test(note)));
});

test('duplicate and overlap flags cover candidate, file, same-moment, window and lead-in cases', () => {
  const base = baseClip();
  const clips = [
    { ...base, id: 'a1', candidateId: 'same-cand', file: '/clips/one.mp4', segments: [{ start: 1000, end: 1400 }] },
    { ...base, id: 'a2', candidateId: 'same-cand', file: '/clips/two.mp4', segments: [{ start: 1450, end: 1900 }] },
    { ...base, id: 'a3', candidateId: 'other', file: '/clips/three.mp4', segments: [{ start: 1100, end: 1500 }], title: 'Other', kills: [{ t: 1.5, tick: 1160, victim: 'X', weapon: 'AK-47', headshot: false }] },
    { ...base, id: 'a4', candidateId: null, file: '/clips/four.mp4', segments: [], clipWindow: null, actionWindow: null, tickrate: 64, kills: [{ t: 1.5, victim: 'Victim One', weapon: 'AK-47', headshot: true, flags: ['Wallbang'] }, { t: 4.2, victim: 'Victim Two', weapon: 'AK-47', headshot: true }] }
  ];
  const model = E.buildEditorHandoff(clips);
  const byId = Object.fromEntries(model.clips.map(c => [c.id, c]));
  assert(byId.a1.duplicateFlags.some(f => f.otherId === 'a2' && f.type === 'same_candidate'));
  assert(byId.a1.overlapFlags.some(f => f.otherId === 'a2' && f.type === 'near'));
  assert(byId.a1.overlapFlags.some(f => f.otherId === 'a3' && f.type === 'overlap'));
  assert(byId.a3.overlapFlags.some(f => f.otherId === 'a1' && f.type === 'overlap'));
  assert(byId.a4.duplicateFlags.some(f => f.type === 'same_moment'));
  assert(model.summary.duplicatePairCount > 0);
  assert(model.summary.overlapPairCount > 0);
  assert(model.editPlan.duplicates.some(d => d.type === 'same_candidate'));
  assert(model.editPlan.overlaps.some(o => o.type === 'overlap' && typeof o.overlapSec === 'number'));

  const sameFile = E.buildEditorHandoff([
    baseClip({ id: 'f1', candidateId: 'x1', file: 'C:\\clips\\same.mp4' }),
    baseClip({ id: 'f2', candidateId: 'x2', file: 'C:/clips/same.mp4', segments: [{ start: 3000, end: 3400 }] })
  ]);
  assert(sameFile.clips.some(c => c.duplicateFlags.some(f => f.type === 'same_file')));

  const noWindows = E.buildEditorHandoff([
    baseClip({ id: 'r1', candidateId: 'r1', segments: [], clipWindow: null, actionWindow: null }),
    baseClip({ id: 'r2', candidateId: 'r2', segments: [], clipWindow: null, actionWindow: null, kills: [{ t: 1, victim: 'Other', weapon: 'M4A4' }] })
  ]);
  assert(noWindows.clips.some(c => c.overlapFlags.some(f => f.type === 'same_round')));
});

test('missing and malformed metadata degrades to explicit unknowns without inventing facts', () => {
  const model = E.buildEditorHandoff([
    { id: 'bare', file: '', tags: 'bad', kills: 'bad', score: 'not-a-number', matchDate: 'not-a-date' },
    { id: 'partial', file: 'C:\\clips\\partial clip.mp4', map: 'de_ancient', score: '72', duration: '4.5', tags: [{ label: 'Wallbang' }], segments: [{ start: 640, end: 960 }], tickrate: 64, kills: [{ t: 1.25, victim: 'V', weapon: 'AWP', headshot: true }] }
  ]);
  const bare = model.clips.find(c => c.id === 'bare');
  assert.equal(bare.file, null);
  assert.equal(bare.durationSec, null);
  assert.equal(bare.durationLabel, 'unknown');
  assert.equal(bare.score, null);
  assert.equal(bare.map, null);
  assert.equal(bare.mapLabel, 'Unknown map');
  assert.equal(bare.matchDate, null);
  assert.equal(bare.playerName, null);
  assert.equal(bare.role, 'wildcard');
  for (const expected of [
    'Player/SteamID not stored',
    'Map not stored',
    'Match date not stored',
    'Duration not stored',
    'Kill timing not stored',
    'Candidate score not stored',
    'Selection reasons not stored',
    'Confidence not stored',
    'Clip file path not stored'
  ]) {
    assert(bare.unknowns.includes(expected), `bare clip unknown: ${expected}`);
  }
  assert(bare.editNotes.some(note => /No kill timing stored/.test(note)));

  const partial = model.clips.find(c => c.id === 'partial');
  assert.equal(partial.fileName, 'partial clip.mp4');
  assert.equal(partial.score, 72);
  assert.equal(partial.durationSec, 4.5);
  assert.equal(partial.durationLabel, '4.5 s');
  assert.equal(partial.suggestedName, 'ancient.mp4');
  assert.equal(partial.kills[0].tick, 720);
  assert.equal(partial.kills[0].demoTimeSec, 11.25);
  assert.equal(partial.kills[0].clipTimeSec, 1.25);
  assert(partial.unknowns.includes('Player/SteamID not stored'));

  const empty = E.buildEditorHandoff([]);
  assert.equal(empty.summary.clipCount, 0);
  assert.equal(empty.summary.durationLabel, '0.0 s');
  assert(empty.editPlan.pacing.notes.includes('No recorded clips were provided.'));

  // Malformed non-object entries and montages are ignored safely.
  const filtered = E.buildEditorHandoff([null, 1, 'x', [], { id: 'm', kind: 'montage', file: '/x.mp4' }, { id: 's', kind: 'share', file: '/y.mp4' }]);
  assert.equal(filtered.summary.clipCount, 0);
});

test('kill timeline, slow-mo markers, camera/look summaries and cut guidance use stored facts only', () => {
  const model = E.buildEditorHandoff([
    baseClip({
      id: 'timed',
      presetEffects: { slowmo: true, killFlash: true, flashColor: 'gold', motionBlur: 'cinematic', viewmodelFov: 60 },
      presetCamera: { mode: 'orbit', anchor: 'victim-death', target: 'victim', durationSec: 1.4 },
      cameraPlan: { mode: 'orbit', anchorTick: 1100, target: 'victim', fov: { start: 90, end: 70 }, takeMode: 'insert', fallback: false, warnings: ['camera sample clamped'] },
      duration: 8,
      kills: [{ t: 3.2, tick: 1200, victim: 'Late', weapon: 'AK-47', headshot: true }],
      segments: [{ start: 900, end: 1412 }],
      actionWindow: { startTick: 1000, endTick: 1350, startSec: 15.625, endSec: 21.09375 },
      warnings: ['tail skipped']
    }),
    baseClip({
      id: 'fallback',
      presetEffects: {},
      presetCamera: { mode: 'pan', anchor: 'victim-death', target: 'victim' },
      cameraPlan: { mode: 'pov', fallback: true, warnings: ['path planning failed'] },
      duration: 5,
      kills: [{ t: 1.1, tick: 1100, victim: 'A', weapon: 'AWP' }],
      segments: [{ start: 1000, end: 1320 }]
    })
  ]);
  const timed = model.clips.find(c => c.id === 'timed');
  assert.equal(timed.timeline.some(e => e.type === 'kill' && e.slowMo === true && e.timeLabel === '0:03.2'), true);
  assert.equal(timed.timeline.some(e => e.type === 'action_start'), true);
  assert.equal(timed.slowMoMarkers.length, 1);
  assert.equal(timed.warnings.includes('tail skipped'), true);
  assert.equal(timed.warnings.includes('camera sample clamped'), true);
  assert.match(timed.lookSummary, /Preset frag-pop \(v3\)/);
  assert.match(timed.lookSummary, /slow motion/);
  assert.match(timed.lookSummary, /motion blur: cinematic/);
  assert.match(timed.cameraSummary, /orbit/);
  assert.match(timed.cameraSummary, /FOV 90→70/);
  assert(timed.editNotes.some(note => /First kill at 0:03\.2/.test(note)));
  assert(timed.editNotes.some(note => /trimming the lead-in|trim the lead-in/.test(note)));
  assert(timed.editNotes.some(note => /Slow-mo look is part of the recorded preset/.test(note)));

  const fallback = model.clips.find(c => c.id === 'fallback');
  assert.equal(fallback.fallbacks.includes('Camera preset fell back to POV'), true);
  assert.equal(fallback.slowMoMarkers.length, 0);
  assert(fallback.editNotes.some(note => /Optional manual slow-mo accent at 0:01\.1/.test(note)));
  assert(fallback.editNotes.some(note => /Last kill at 0:01\.1 leaves a 3\.9s tail/.test(note)));
  assert.match(fallback.cameraSummary, /fallback/);
});

test('Markdown, HTML and CSV escape hostile metadata and stay self-contained', () => {
  const hostile = baseClip({
    id: 'x" onclick="alert(1)',
    title: '<script>alert("x")</script> & *markdown* | `tick`',
    player: 'Evil <img src=x onerror=alert(1)>',
    map: 'de_mirage',
    reasons: ['<b>bold</b>', 'line1\nline2'],
    tags: ['=cmd|calc', 'tag,with,comma', 'quote"tag'],
    warnings: ['warn <script>'],
    candidateId: '=SUM(A1)',
    file: 'C:\\clips\\bad"name<script>.mp4',
    kills: [{ t: 1, victim: 'V <1>', weapon: 'AK-47', headshot: true }]
  });
  const model = E.buildEditorHandoff([hostile], { generatedAt: '2026-01-02T03:04:05.000Z', title: '<Editor & Handoff>' });
  const html = E.renderEditSheetHtml(model);
  const md = E.renderEditSheetMarkdown(model);
  const csv = E.renderClipsCsv(model);
  const json = E.renderHandoffJson(model);

  assert(!/<script/i.test(html.replace(/<script[^>]*>/g, '')) || !html.includes('<script>'));
  assert(!html.includes('<script>alert'));
  assert(!html.includes('<img src=x'));
  assert(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
  assert(html.includes('&lt;Editor &amp; Handoff&gt;'));
  assert(!/src="http|href="http|@import|url\(http/i.test(html));
  assert(html.includes("default-src 'none'"));
  assert(!html.includes('<script'));

  assert(!md.includes('<script>'));
  assert(md.includes('&lt;script&gt;alert("x")&lt;/script&gt;'));
  assert(md.includes('\\|'));
  assert(md.includes('\\`tick\\`'));

  // CSV quotes fields with commas/quotes/newlines and neutralizes formula injection on strings.
  assert.equal(E.csvCell('a,b'), '"a,b"');
  assert.equal(E.csvCell('a"b'), '"a""b"');
  assert.equal(E.csvCell('a\nb'), '"a\nb"');
  assert.equal(E.csvCell('=SUM(A1)'), "'=SUM(A1)");
  assert.equal(E.csvCell(-3), '-3');
  const lines = csv.split('\r\n');
  assert.equal(lines[0], E.CSV_COLUMNS.join(','));
  assert.equal(lines[lines.length - 1], '');
  const parsed = JSON.parse(json);
  assert.equal(parsed.schema, 'demolab.editor-handoff');
  assert.equal(parsed.schemaVersion, 1);
  assert.equal(parsed.generatedAt, '2026-01-02T03:04:05.000Z');
  assert.equal(parsed.clips[0].title, '<script>alert("x")</script> & *markdown* | `tick`');
});

test('clip path handling is cross-platform and suggested names are deterministic', () => {
  const model = E.buildEditorHandoff([
    { id: 'win', kind: 'clip', file: 'C:\\Users\\Friend\\Videos\\CS2 Clips\\2026-01-02 mirage R7 3K.mp4', title: '3K', map: 'de_mirage', round: 7, matchDate: '2026-01-02', player: 'KÁZSÉ♿', duration: 4 },
    { id: 'nix', kind: 'clip', file: '/home/friend/clips/ace on inferno.mp4', title: 'ACE', map: 'de_inferno', round: 12, matchDate: '2026-01-03', player: 'Player', duration: 5 },
    { id: 'empty', kind: 'clip', file: '   ', title: 'No path', duration: 3 }
  ]);
  const byId = Object.fromEntries(model.clips.map(c => [c.id, c]));
  assert.equal(byId.win.fileName, '2026-01-02 mirage R7 3K.mp4');
  assert.equal(byId.win.file, 'C:\\Users\\Friend\\Videos\\CS2 Clips\\2026-01-02 mirage R7 3K.mp4');
  assert.equal(byId.win.suggestedName, '2026_01_02_mirage_R07_KAZSE_3K.mp4');
  assert.equal(byId.nix.fileName, 'ace on inferno.mp4');
  assert.equal(byId.nix.suggestedName, '2026_01_03_inferno_R12_Player_ACE.mp4');
  assert.equal(byId.empty.file, null);
  assert.equal(byId.empty.fileName, null);
  assert.equal(byId.empty.suggestedName, 'No_path.mp4');
});

test('writer exports the four-file bundle and rejects bad paths/empty libraries', () => {
  const rootDir = tempDir('demolab-handoff-');
  try {
    const out = path.join(rootDir, 'nested', 'handoff');
    const result = writeEditorHandoffBundle({
      folder: out,
      clips: [baseClip()],
      options: { generatedAt: '2026-01-02T03:04:05.000Z', title: 'Bundle' }
    });
    assert.equal(result.clipCount, 1);
    assert.deepEqual(result.fileNames, HANDOFF_FILES);
    for (const key of ['json', 'csv', 'markdown', 'html']) {
      assert(fs.existsSync(result.files[key]), `${key} exists`);
      assert(fs.statSync(result.files[key]).size > 0, `${key} has content`);
    }
    const parsed = JSON.parse(fs.readFileSync(result.files.json, 'utf8'));
    assert.equal(parsed.title, 'Bundle');
    assert.equal(parsed.clips.length, 1);
    assert.match(fs.readFileSync(result.files.markdown, 'utf8'), /^# Bundle/);
    assert.match(fs.readFileSync(result.files.html, 'utf8'), /<title>Bundle<\/title>/);
    assert.equal(fs.readFileSync(result.files.csv, 'utf8').trim().split(/\r?\n/).length, 2);

    assert.throws(() => writeEditorHandoffBundle({ folder: '', clips: [baseClip()] }), /Choose a folder/);
    assert.throws(() => writeEditorHandoffBundle({ folder: '\u0000bad', clips: [baseClip()] }), /Choose a folder/);
    const filePath = path.join(rootDir, 'not-a-folder');
    fs.writeFileSync(filePath, 'x');
    assert.throws(() => writeEditorHandoffBundle({ folder: filePath, clips: [baseClip()] }), /not a folder/);
    assert.throws(() => writeEditorHandoffBundle({ folder: path.join(rootDir, 'empty'), clips: [] }), /No recorded clips/);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('CLI exports a temp bundle, supports dry-run/filtering and fails clearly', () => {
  const rootDir = tempDir('demolab-handoff-cli-');
  try {
    const library = path.join(rootDir, 'demolab-library.json');
    const clips = [
      baseClip({ id: 'one', candidateId: 'c1', file: '/clips/one.mp4' }),
      baseClip({ id: 'two', candidateId: 'c2', file: '/clips/two.mp4', score: 40, roleHint: 'build' }),
      { id: 'montage', kind: 'montage', file: '/clips/montage.mp4', duration: 10 }
    ];
    fs.writeFileSync(library, JSON.stringify(clips));
    const script = path.join(root, 'scripts', 'export-editor-handoff.js');
    const out = path.join(rootDir, 'out');
    const run = args =>
      spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' });
    const first = run(['--library', library, '--out', out, '--generated-at', '2026-01-02T03:04:05.000Z', '--json']);
    assert.equal(first.status, 0, first.stderr);
    const summary = JSON.parse(first.stdout);
    assert.equal(summary.ok, true);
    assert.equal(summary.clipCount, 2);
    assert.equal(summary.schema, 'demolab.editor-handoff');
    for (const name of Object.values(HANDOFF_FILES)) assert(fs.existsSync(path.join(out, name)));
    const parsed = JSON.parse(fs.readFileSync(path.join(out, 'editor-handoff.json'), 'utf8'));
    assert.equal(parsed.clips.length, 2);
    assert.equal(parsed.generatedAt, '2026-01-02T03:04:05.000Z');

    // Deterministic second run to another folder.
    const out2 = path.join(rootDir, 'out2');
    const second = run(['--library', library, '--out', out2, '--generated-at', '2026-01-02T03:04:05.000Z', '--json']);
    assert.equal(second.status, 0, second.stderr);
    for (const name of Object.values(HANDOFF_FILES)) {
      assert.equal(fs.readFileSync(path.join(out, name), 'utf8'), fs.readFileSync(path.join(out2, name), 'utf8'));
    }

    // Clip-id filter, output-dir input and dry-run.
    const out3 = path.join(rootDir, 'out3');
    const filtered = run(['--output-dir', rootDir, '--out', out3, '--clip-id', 'one']);
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.match(filtered.stdout, /Exported 1 clip/);
    const dryOut = path.join(rootDir, 'dry');
    const dry = run(['--library', library, '--out', dryOut, '--dry-run']);
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Dry run: 2 clip/);
    assert.equal(fs.existsSync(dryOut), false);

    const missingOut = run(['--library', library]);
    assert.equal(missingOut.status, 2);
    assert.match(missingOut.stderr, /--out <folder> is required/);
    const missingLib = run(['--out', out, '--library', path.join(rootDir, 'missing.json')]);
    assert.equal(missingLib.status, 1);
    assert.match(missingLib.stderr, /Could not read/);
    const badFilter = run(['--library', library, '--out', out, '--clip-id', 'nope']);
    assert.equal(badFilter.status, 1);
    assert.match(badFilter.stderr, /No clip matched/);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('finalizeJob preserves optional review metadata for the handoff without changing kill shape', async () => {
  const rootDir = tempDir('demolab-finalize-handoff-');
  try {
    const ffmpeg = {
      async concat(inputs, output) {
        fs.writeFileSync(output, 'video');
      },
      async encodeClip(input, output) {
        fs.copyFileSync(input, output);
        return { kept: true };
      },
      async probe() {
        return { duration: 6.2, width: 1920, height: 1080, fps: 60 };
      },
      async thumbnail(input, output) {
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.writeFileSync(output, 'thumb');
      }
    };
    const part = path.join(rootDir, 'part.mp4');
    fs.writeFileSync(part, 'part');
    const job = {
      demoPath: '/demos/match one.dem',
      demoId: 'demo-1',
      demoDate: Date.UTC(2026, 0, 2),
      map: 'de_mirage',
      player: { steamid: '76561190000000001', name: 'Player One', slot: 3, accountId: 12345 },
      highlight: {
        id: 'cand-1',
        candidateId: 'cand-1',
        title: '3K',
        round: 7,
        side: 'T',
        score: 82,
        duration: 6.2,
        tickrate: 64,
        primary: 'sequence',
        confidence: 'high',
        reasons: ['sequence: 3K sequence, fast multikill'],
        evidence: { kills: 'direct', state: 'reconstructed' },
        tags: [{ label: '3K' }, { label: 'headshot' }],
        weapons: ['AK-47'],
        segments: [{ start: 1000, end: 1400 }],
        actionWindow: { startTick: 1050, endTick: 1300, startSec: 16.4, endSec: 20.3 },
        kills: [
          { tick: 1100, victim: 'Victim One', weapon: 'AK-47', headshot: true, flags: ['Wallbang'] },
          { tick: 1280, victim: 'Victim Two', weapon: 'AK-47', headshot: true }
        ]
      }
    };
    const clip = await finalizeJob({
      job,
      partFiles: [part],
      preset: { id: 'frag-pop', version: 3, effects: { slowmo: true, killFlash: true, flashColor: 'pink', hsZoom: true } },
      settings: { outputDir: path.join(rootDir, 'clips'), hlae: { width: 1920, height: 1080, fps: 60 } },
      ffmpeg
    });
    assert.deepEqual(clip.kills[0], { t: 1.56, victim: 'Victim One', weapon: 'AK-47', headshot: true });
    assert.equal(clip.primary, 'sequence');
    assert.equal(clip.confidence, 'high');
    assert.deepEqual(clip.reasons, ['sequence: 3K sequence, fast multikill']);
    assert.deepEqual(clip.evidence, { kills: 'direct', state: 'reconstructed' });
    assert.deepEqual(clip.segments, [{ start: 1000, end: 1400 }]);
    assert.equal(clip.actionWindow.startTick, 1050);
    assert.equal(clip.tickrate, 64);
    assert.equal(clip.killTimeline.length, 2);
    assert.equal(clip.killTimeline[0].tick, 1100);
    assert.deepEqual(clip.killTimeline[0].flags, ['Wallbang']);

    const model = E.buildEditorHandoff([clip]);
    const outClip = model.clips[0];
    assert.equal(outClip.reasons[0], 'sequence: 3K sequence, fast multikill');
    assert.deepEqual(outClip.evidence, { kills: 'direct', state: 'reconstructed' });
    assert.equal(outClip.confidence, 'high');
    assert.equal(outClip.kills[0].tick, 1100);
    assert.equal(outClip.kills[0].clipTimeSec, 1.56);
    assert.equal(outClip.kills[0].demoTimeSec, 17.188);
    assert.equal(outClip.slowMoMarkers.length, 2);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('locale keys and static UI/IPC wiring for the handoff export are complete', async () => {
  const source = read('src/renderer/editor-handoff.js');
  const keys = new Set();
  for (const match of source.matchAll(/['"](editorHandoff\.[A-Za-z0-9_]+)['"]/g)) keys.add(match[1]);
  for (const match of source.matchAll(/trKey\(\s*['"]([A-Za-z0-9_.]+)['"]/g)) keys.add(match[1]);
  assert(keys.size > 10);
  for (const key of keys) {
    const entry = entries[key];
    assert(entry, `locale key ${key} exists`);
    assert(entry.en.trim().length > 0, `${key} has English`);
    assert(entry.hu.trim().length > 0, `${key} has Hungarian`);
    const placeholders = text => [...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map(m => m[1]).sort().join(',');
    assert.equal(placeholders(entry.en), placeholders(entry.hu), `${key} placeholders match`);
  }
  const tr = createTranslator({ catalog: loadCatalog(), language: 'hu' });
  assert.equal(tr.tr('Export editor handoff'), 'Szerkesztői átadás exportálása');
  assert.equal(tr.tr('Editor handoff exported · {clips} clip(s)', { clips: 3 }), 'Szerkesztői átadás exportálva · 3 klip');
  assert.equal(tr.tr('No recorded clips to export.'), 'Nincs exportálható rögzített klip.');

  const html = read('src/renderer/index.html');
  assert(html.indexOf('editor-handoff.js') > 0);
  assert(html.indexOf('editor-handoff.js') < html.indexOf('src="app.js"'));
  const clipsUi = read('src/renderer/clips-ui.js');
  assert.ok(html.indexOf('<script src="clips-ui.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  assert.match(clipsUi, /EditorHandoffUI\.hasExportableClips/);
  assert.match(clipsUi, /EditorHandoffUI\.button\(\)/);
  const preload = read('src/preload.js');
  assert.match(preload, /exportEditorHandoff:.*clips:exportHandoff/);
  const clipsIpc = read('src/lib/clipsIpc.js');
  assert.match(clipsIpc, /handle\('clips:exportHandoff'/);
  assert.match(clipsIpc, /writeEditorHandoffBundle/);
  assert.match(source, /type: 'button'/);
  assert(!/innerHTML/.test(source));

  // Renderer module behavior in a minimal VM (button, cancel, success dialog, empty/error states).
  const calls = { toasts: [], modals: [], picked: [], exported: [], opened: [] };
  const node = (tag, attrs = {}, ...children) => ({ tag, attrs, children: children.flat() });
  const ctx = vm.createContext({
    state: { clips: [{ id: 'c', kind: 'clip' }] },
    trKey: (key, vars) => {
      let text = entries[key]?.en || key;
      if (vars) text = text.replace(/\{([A-Za-z0-9_]+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
      return text;
    },
    h: node,
    icon: () => node('svg'),
    toast: (message, kind) => calls.toasts.push({ message, kind }),
    modal: content => calls.modals.push(content),
    closeModal: () => calls.closed = true,
    api: {
      pickFolder: async title => {
        calls.picked.push(title);
        return calls.pickResult === undefined ? '/tmp/handoff-out' : calls.pickResult;
      },
      exportEditorHandoff: async (folder, opts) => {
        calls.exported.push({ folder, opts });
        if (calls.exportError) throw new Error('disk full');
        return {
          folder,
          clipCount: 2,
          totalDurationSec: 10,
          durationLabel: '10.0 s',
          fileNames: { markdown: HANDOFF_FILES.markdown, html: HANDOFF_FILES.html, json: HANDOFF_FILES.json, csv: HANDOFF_FILES.csv },
          files: {
            markdown: `${folder}/${HANDOFF_FILES.markdown}`,
            html: `${folder}/${HANDOFF_FILES.html}`,
            json: `${folder}/${HANDOFF_FILES.json}`,
            csv: `${folder}/${HANDOFF_FILES.csv}`
          }
        };
      },
      open: folder => calls.opened.push(folder)
    }
  });
  vm.runInContext(`${source}\nthis.__ui = EditorHandoffUI;`, ctx);
  const ui = ctx.__ui;
  assert.equal(ui.hasExportableClips([{ kind: 'clip' }]), true);
  assert.equal(ui.hasExportableClips([{ kind: 'montage' }]), false);
  const btn = ui.button();
  assert.equal(btn.attrs.title, 'Export an editor-oriented edit sheet + JSON/CSV handoff for the recorded clips');
  assert.equal(btn.attrs.type, 'button');

  calls.pickResult = null;
  assert.equal(await ui.runExport(), null);
  assert.equal(calls.exported.length, 0);
  calls.pickResult = '/tmp/handoff-out';
  const result = await ui.runExport();
  assert.equal(result.clipCount, 2);
  assert.equal(calls.exported.length, 1);
  assert.equal(calls.toasts.at(-1).kind, 'ok');
  assert.equal(calls.modals.length, 1);
  const modalNode = calls.modals[0];
  const flat = n =>
    Array.isArray(n)
      ? n.flatMap(flat)
      : n && typeof n === 'object'
        ? [n, ...(n.children || []).flat(Infinity).flatMap(flat)]
        : [];
  const openBtn = flat(modalNode).find(n => n.tag === 'button' && n.children.includes('Open folder'));
  assert(openBtn);
  openBtn.attrs.onclick();
  assert.deepEqual(calls.opened, ['/tmp/handoff-out']);
  calls.exportError = true;
  await ui.runExport();
  assert.equal(calls.toasts.at(-1).kind, 'error');
  assert.match(calls.toasts.at(-1).message, /disk full/);
});
