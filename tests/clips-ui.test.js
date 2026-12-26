const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'src', 'renderer', 'clips-ui.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');

function loadClipsUi() {
  const ctx = vm.createContext({
    HighlightRating: { starsForScore: score => (score >= 80 ? 5 : score >= 60 ? 4 : score >= 40 ? 3 : score >= 20 ? 2 : 1) },
    UI_LOCALE: 'en-GB'
  });
  // Only definition-time globals are needed: top-level code defines helpers/consts, no DOM calls.
  vm.runInContext(
    `${source}\nthis.__clips = { loadClipCount, loadClips, mainWeapon, clipTime, clipStars, clipDayLabel, renderClips, clipCard, playClip, deleteClip, montageBar, pickMontageSize, makeMontage };`,
    ctx
  );
  return ctx.__clips;
}

test('clips-ui.js exposes the clips page helpers after app.js without touching DOM at load', () => {
  assert.ok(html.indexOf('<script src="clips-ui.js"></script>') > html.indexOf('<script src="app.js"></script>'));
  const clips = loadClipsUi();
  for (const name of [
    'loadClipCount',
    'loadClips',
    'mainWeapon',
    'clipTime',
    'clipStars',
    'clipDayLabel',
    'renderClips',
    'clipCard',
    'playClip',
    'deleteClip',
    'montageBar',
    'pickMontageSize',
    'makeMontage'
  ])
    assert.equal(typeof clips[name], 'function', `${name} is a global function`);
});

test('clip presentation helpers pick the dominant weapon, rating and calendar-day label', () => {
  const clips = loadClipsUi();
  assert.equal(clips.mainWeapon({ weapons: ['AK-47', 'AK-47', 'AWP'] }), 'AK-47');
  assert.equal(clips.mainWeapon({ killWeapons: ['M4A4'], weapons: ['AWP'] }), 'M4A4');
  assert.equal(clips.mainWeapon({ weapons: [] }), null);

  assert.equal(clips.clipStars({ kind: 'clip', score: 85 }), 5);
  assert.equal(clips.clipStars({ kind: 'montage', score: 85 }), 0);
  assert.equal(clips.clipStars({ kind: 'clip' }), 0);

  const now = new Date(2026, 11, 26, 12);
  assert.equal(clips.clipDayLabel(0, now), 'Unknown date');
  assert.equal(clips.clipDayLabel(new Date(2026, 11, 26, 9).getTime(), now), 'Today');
  assert.equal(clips.clipDayLabel(new Date(2026, 11, 25, 9).getTime(), now), 'Yesterday');
  const weekAgo = new Date(2026, 11, 20, 9).getTime();
  assert.match(clips.clipDayLabel(weekAgo, now), /^Sunday.*20.*Dec$/);
  assert.match(clips.clipDayLabel(new Date(2024, 0, 2, 9).getTime(), now), /^Tuesday.*2.*January.*2024$/);
  assert.equal(clips.clipTime({ createdAt: '2026-01-02T10:00:00Z', matchDate: 123 }), Date.parse('2026-01-02T10:00:00Z'));
  assert.equal(clips.clipTime({ matchDate: 123 }), 123);
  assert.equal(clips.clipTime({}), 0);
});
