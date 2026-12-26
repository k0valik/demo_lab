const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const i18next = require('i18next');
const { loadCatalog, flattenCatalog, buildLookup, resolveLanguage, pickSystemLocale, createTranslator } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const catalog = loadCatalog();
const entries = flattenCatalog(catalog);
const placeholders = text =>
  [...String(text).matchAll(/\{([A-Za-z0-9_]+)\}/g)]
    .map(match => match[1])
    .sort()
    .join(',');

test('the bilingual catalog is complete, consistent and keeps Hunglish CS2 terms', () => {
  assert.equal(typeof catalog._readme, 'string');
  assert(Array.isArray(catalog._glossary) && catalog._glossary.length > 0);
  assert(Object.keys(entries).length > 1000);
  for (const [key, entry] of Object.entries(entries)) {
    assert.equal(typeof entry.en, 'string', `${key} en`);
    assert(entry.en.trim().length > 0, `${key} has an English source`);
    assert.equal(typeof entry.hu, 'string', `${key} hu`);
    assert(entry.hu.trim().length > 0, `${key} has a Hungarian translation`);
    assert.equal(placeholders(entry.en), placeholders(entry.hu), `${key} placeholders match`);
    assert(!/kuplung|tengelykapcsol/i.test(entry.hu), `${key} keeps Clutch untranslated`);
  }
  const duplicates = buildLookup(entries).duplicates;
  for (const [en, firstKey, otherKey] of duplicates) {
    assert.equal(entries[firstKey].hu, entries[otherKey].hu, `duplicate English "${en}" has one translation`);
  }
  assert.equal(entries['nav.highlights'].hu, 'Highlights');
  assert(catalog._glossary.some(item => /Clutch/.test(item.term) && /Clutch/.test(item.hu)));
});

test('first-run language follows the OS locale and explicit settings win', () => {
  assert.equal(resolveLanguage('', 'hu-HU'), 'hu');
  assert.equal(resolveLanguage('', 'hu_HU'), 'hu');
  assert.equal(resolveLanguage('', 'hu'), 'hu');
  assert.equal(resolveLanguage('', 'en-US'), 'en');
  assert.equal(resolveLanguage('', 'de-DE'), 'en');
  assert.equal(resolveLanguage(undefined, 'hu-HU'), 'hu');
  assert.equal(resolveLanguage('en', 'hu-HU'), 'en');
  assert.equal(resolveLanguage('hu', 'en-US'), 'hu');
  assert.equal(pickSystemLocale(['hu-HU', 'en-US'], 'en-US'), 'hu-HU');
  assert.equal(pickSystemLocale([], 'hu_HU'), 'hu_HU');
  assert.equal(pickSystemLocale(undefined, undefined), 'en-US');
  assert.equal(resolveLanguage('', pickSystemLocale(['hu-HU'], 'en-US')), 'hu');
});

test('translation lookup handles exact strings, whitespace, interpolation and template specificity', () => {
  const tr = createTranslator({ catalog, language: 'hu' });
  assert.equal(tr.tr('Overview'), 'Áttekintés');
  assert.equal(tr.tr(' Cancel '), ' Mégse ');
  assert.equal(tr.tr('{n} weapons', { n: 12 }), '12 fegyver');
  assert.equal(tr.tr('12 weapons'), '12 fegyver');
  assert.equal(tr.tr('2 pp lower'), '2 pp alacsonyabb');
  assert.equal(tr.tr('median of 60 player-matches'), '60 játékos-meccs mediánja');
  assert.equal(tr.tr('Roy (point of view)'), 'Roy (POV)');
  assert.equal(tr.tr('Point of view'), 'POV');
  assert.equal(tr.tr('Queued'), 'Queue-ban');
  assert.equal(tr.tr('Below typical'), 'Tipikus alatt');
  assert.equal(tr.tr('Round won'), 'Round megnyerve');
  assert.equal(tr.tr('Highlights on this map'), 'Highlights ezen a térképen');
  assert.equal(tr.tr('5s long'), '5s hosszú');
  assert.equal(tr.tr('Customize overview'), 'Áttekintés testreszabása');
  // A generic plural template used to turn any two-word phrase ending in "s" into a singular one.
  assert.equal(tr.tr('T / CT sides'), 'T / CT oldalak');
  assert.equal(tr.tr('Habits & records'), 'Szokások és rekordok');
  assert.equal(tr.tr('unknown string'), 'unknown string');
  assert.equal(tr.tr('hello {name}', { name: 'Roy' }), 'hello Roy');
  assert.equal(tr.language, 'hu');
  tr.setLanguage('en');
  assert.equal(tr.language, 'en');
  assert.equal(tr.tr('Overview'), 'Overview');
  assert.equal(tr.tr('{n} weapons', { n: 12 }), '12 weapons');
  tr.setLanguage('hu');
  assert.equal(tr.tr('Overview'), 'Áttekintés');
});

test('renderer localization matches the main-process catalog behavior', () => {
  const context = vm.createContext({
    i18next,
    document: { documentElement: {}, querySelectorAll: () => [] }
  });
  vm.runInContext(
    `${fs.readFileSync(require.resolve('../src/renderer/i18n.js'), 'utf8')}\nthis.__i18n = { I18n, trText, trKey };`,
    context
  );
  const { I18n, trText, trKey } = context.__i18n;
  assert.equal(I18n.resolveLanguage('', 'hu-HU'), 'hu');
  assert.equal(I18n.resolveLanguage('', 'en-US'), 'en');
  assert.equal(I18n.resolveLanguage('en', 'hu-HU'), 'en');
  assert.equal(I18n.init(catalog, { language: 'hu', locale: 'hu-HU' }), 'hu');
  assert.equal(trKey('nav.overview'), 'Áttekintés');
  assert.equal(trText('12 weapons'), '12 fegyver');
  assert.equal(trText('5s long'), '5s hosszú');
  assert.equal(I18n.setLanguage('en'), 'en');
  assert.equal(trKey('nav.overview'), 'Overview');
  assert.equal(trText('12 weapons'), '12 weapons');
});

test('main-process notification, dialog and error strings are translated', () => {
  const tr = createTranslator({ catalog, language: 'hu' });
  assert.equal(tr.tr('Win'), 'Győzelem');
  assert.equal(tr.tr('Loss'), 'Vereség');
  assert.equal(tr.tr('Draw'), 'Döntetlen');
  assert.equal(tr.tr('new demo read'), 'új demo beolvasva');
  assert.equal(tr.tr('rating {rating}', { rating: '1.23' }), 'rating 1.23');
  assert.equal(tr.tr('{n} highlights to clip', { n: 3 }), '3 highlight klippelhető');
  assert.equal(tr.tr('{n} highlight to clip', { n: 1 }), '1 highlight klippelhető');
  assert.equal(tr.tr('{n} of {total} deaths: {hint}', { n: 2, total: 5, hint: tr.tr('died alone') }), '2 / 5 halál: egyedül halt meg');
  assert.equal(tr.tr('Open it in DemoLab'), 'Nyisd meg a DemoLabban');
  assert.equal(tr.tr('Diagnostics copied'), 'Diagnosztika másolva');
  assert.notEqual(
    tr.tr(
      'The recording engine sidecar does not support Slice 6 camera playback (camera.phases, per-insert speed) (features: record, effects.v2). Update the FragLight sidecar.'
    ),
    'The recording engine sidecar does not support Slice 6 camera playback (camera.phases, per-insert speed) (features: record, effects.v2). Update the FragLight sidecar.'
  );
  assert.notEqual(
    tr.tr(
      'The recording engine sidecar does not support the Slice 6 clean-plate HUD mode (hud: "none") (features: record, camera.v2). Update the FragLight sidecar.'
    ),
    'The recording engine sidecar does not support the Slice 6 clean-plate HUD mode (hud: "none") (features: record, camera.v2). Update the FragLight sidecar.'
  );
  assert.equal(tr.tr('Demo parser warning'), 'Demó parser figyelmeztetés');
  assert.equal(
    tr.tr('A demo may not have been read correctly. Check the parser warning in the top bar.'),
    'Lehet, hogy egy demót nem sikerült megfelelően beolvasni. Nézd meg a parser figyelmeztetést a felső sávban.'
  );
  for (const code of [
    'missing_map',
    'no_players',
    'no_rounds',
    'no_kills',
    'missing_events',
    'missing_event_fields',
    'no_damage',
    'no_shots',
    'missing_event_shape',
    'missing_kill_fields',
    'missing_round_fields',
    'missing_rosters',
    'missing_player_fields'
  ]) {
    assert(entries[`parserHealth.${code}`], `parser health issue ${code} is localized`);
  }
  for (const hint of [
    'died alone',
    'not traded',
    'died with grenades',
    'caught off guard',
    'entries without utility',
    'fought on low HP'
  ]) {
    assert.notEqual(tr.tr(hint), hint, `death hint "${hint}" is translated`);
  }
});

test('static HTML labels and literal trKey calls exist in the catalog', () => {
  const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');
  for (const match of html.matchAll(/data-i18n(?:-title|-placeholder|-aria-label)?="([^"]+)"/g)) {
    assert(entries[match[1]], `static key ${match[1]} exists`);
  }
  for (const key of [
    'nav.filters',
    'nav.overview',
    'nav.highlights',
    'nav.settings',
    'language.english',
    'language.hungarian',
    'language.toggleTitle',
    'settings.languageSystem'
  ]) {
    assert(entries[key], `keyed string ${key} exists`);
  }
  for (const file of ['app.js', 'ui-kit.js', 'format.js', 'i18n.js', 'parserHealth.js', 'dependencies-preflight.js', 'recording-ui.js', 'editor-handoff.js', 'themes.js', 'settings-ui.js']) {
    const source = fs.readFileSync(path.join(root, 'src', 'renderer', file), 'utf8');
    for (const match of source.matchAll(/trKey\(\s*['"]([^'"]+)['"]/g)) {
      assert(entries[match[1]], `${file} key ${match[1]} exists`);
    }
  }
});
