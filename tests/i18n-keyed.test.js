const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const i18next = require('i18next');
const { loadCatalog, flattenCatalog, buildLookup, createTranslator } = require('../src/lib/i18n');

const root = path.join(__dirname, '..');
const catalog = loadCatalog();
const entries = flattenCatalog(catalog);

class FakeText {
  constructor(text, doc) {
    this.nodeType = 3;
    this.doc = doc;
    this._text = String(text);
  }
  get textContent() {
    return this._text;
  }
  set textContent(value) {
    this._text = String(value);
  }
}

class FakeElement {
  constructor(tag, doc) {
    this.tagName = tag;
    this.nodeType = 1;
    this.doc = doc;
    this.attrs = {};
    this.children = [];
    this.className = '';
    this.dataset = {};
    this.style = { setProperty: (key, value) => ((this.style.vars ||= {})[key] = value) };
    this.listeners = new Map();
    this._innerHTML = '';
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.classList = { toggle() {}, add() {}, remove() {}, contains: () => false };
  }
  setAttribute(key, value) {
    this.attrs[key] = String(value);
  }
  getAttribute(key) {
    return key in this.attrs ? this.attrs[key] : null;
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node && typeof node === 'object') node.parent = this;
      this.children.push(node);
    }
  }
  prepend(...nodes) {
    this.children.unshift(...nodes);
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
    this.replaced = (this.replaced || 0) + 1;
  }
  replaceWith(node) {
    this.replacedWith = node;
  }
  querySelectorAll() {
    return [];
  }
  querySelector() {
    return null;
  }
  contains(node) {
    return node === this || this.children.some(child => child === node);
  }
  get firstChild() {
    return this.children[0] || null;
  }
  set innerHTML(value) {
    this._innerHTML = value;
    this.children = [];
    const tag = /^<([a-z]+)/i.exec(value)?.[1] || 'div';
    const child = new FakeElement(tag, this.doc);
    child._innerHTML = value;
    this.children.push(child);
  }
  get innerHTML() {
    return this._innerHTML;
  }
  cloneNode() {
    const clone = new FakeElement(this.tagName, this.doc);
    clone._innerHTML = this._innerHTML;
    return clone;
  }
  remove() {
    this.removed = true;
  }
  focus() {}
}

function makeDocument() {
  const registry = new Map();
  const doc = {
    documentElement: {},
    createElement: tag => new FakeElement(tag, doc),
    createTextNode: text => new FakeText(text, doc),
    querySelector: sel => {
      if (!registry.has(sel)) registry.set(sel, new FakeElement('div', doc));
      return registry.get(sel);
    },
    querySelectorAll: () => [],
    addEventListener() {},
    body: new FakeElement('body', null)
  };
  doc.body.doc = doc;
  return { doc, registry };
}

function loadKeyedKit() {
  const { doc } = makeDocument();
  const context = vm.createContext({ i18next, document: doc, setTimeout: () => 0, clearTimeout() {} });
  vm.runInContext(
    `${fs.readFileSync(path.join(root, 'src', 'renderer', 'i18n.js'), 'utf8')}\nthis.__i18n = { I18n, loc, locFn, trKey, trText };`,
    context
  );
  vm.runInContext(
    `${fs.readFileSync(path.join(root, 'src', 'renderer', 'ui-kit.js'), 'utf8')}\nthis.__kit = { h, hL, renderContent, renderKeyedContent, toast, sideTag, select };`,
    context
  );
  const { I18n, loc, locFn, trKey, trText } = context.__i18n;
  I18n.init(catalog, { language: 'en', locale: 'en-US' });
  vm.runInContext(
    `${fs.readFileSync(path.join(root, 'src', 'renderer', 'format.js'), 'utf8')}\nthis.__fmt = { tagLabelLoc, tagTitleLoc, highlightReasonText, highlightReasonListNode, highlightReasonListText };`,
    context
  );
  return { context, doc, I18n, loc, locFn, trKey, trText, ...context.__kit, ...context.__fmt };
}

const textOf = node => (node.nodeType === 3 ? node.textContent : node.children.map(textOf).join(''));

test('hL/descriptor localization resolves keys directly, binds nodes and leaves raw text alone', () => {
  const { hL, loc, locFn, trKey, I18n, doc } = loadKeyedKit();
  const node = hL(
    'div',
    { title: loc('highlights.search_highlights'), 'aria-label': loc('highlights.rating') },
    'Overview',
    loc('highlights.highlight_studio'),
    loc('highlights.var_rounds', { n: 2 }),
    locFn(() => trKey('common.you')),
    'user content'
  );
  assert.equal(node.attrs.title, 'Search highlights');
  assert.equal(node.attrs['aria-label'], 'Rating');
  assert.deepEqual(
    node.children.map(textOf),
    ['Overview', 'Highlight studio', '2 rounds', 'You', 'user content']
  );
  doc.body.append(node);
  const firstText = node.children[0];
  const boundText = node.children[1];

  // Descriptors never use the English-source reverse lookup (`tr`); plain strings in hL are raw data.
  const originalTr = I18n.tr;
  I18n.tr = () => {
    throw new Error('reverse lookup used');
  };
  const keyed = hL('span', { title: loc('highlights.rating') }, loc('highlights.clip_queue'), locFn(() => trKey('common.you')));
  assert.equal(textOf(keyed), 'Clip queueYou');
  assert.equal(keyed.attrs.title, 'Rating');
  I18n.tr = originalTr;

  I18n.setLanguage('hu');
  assert.equal(textOf(node), 'OverviewHighlight stúdió2 roundTeuser content');
  assert.equal(node.attrs.title, 'Highlightok keresése');
  assert.equal(node.attrs['aria-label'], 'Rating');
  assert.equal(node.children[0], firstText, 'raw text node is untouched');
  assert.equal(node.children[1], boundText, 'keyed text node updates in place');
  assert.equal(boundText.textContent, 'Highlight stúdió');

  // The same loc descriptor can be reused in attributes/children; a new nested loc var resolves on refresh.
  const nested = hL(
    'button',
    {
      'aria-label': loc('highlights.var_clip_queue_var_round_var_var', {
        action: loc('highlights.add_to'),
        map: 'Mirage',
        round: 3,
        player: 'Roy'
      })
    },
    loc('highlights.var_clip_queue_var_round_var_var', {
      action: loc('highlights.add_to'),
      map: 'Mirage',
      round: 3,
      player: 'Roy'
    })
  );
  doc.body.append(nested);
  I18n.setLanguage('hu');
  assert.equal(textOf(nested), 'Hozzáadás ehhez: klipsor: Mirage, 3. round, Roy');
  assert.equal(nested.attrs['aria-label'], 'Hozzáadás ehhez: klipsor: Mirage, 3. round, Roy');
  I18n.setLanguage('en');
  assert.equal(textOf(nested), 'Add to clip queue: Mirage, round 3, Roy');
  assert.equal(nested.attrs['aria-label'], 'Add to clip queue: Mirage, round 3, Roy');
});

test('h keeps the legacy English-source fallback while accepting keyed descriptors and static controls', () => {
  const { h, loc, I18n, doc } = loadKeyedKit();
  const node = h('div', { title: 'Save' }, 'Overview', loc('highlights.highlight_studio'));
  assert.equal(node.attrs.title, 'Save');
  assert.deepEqual(node.children.map(textOf), ['Overview', 'Highlight studio']);
  doc.body.append(node);
  I18n.setLanguage('hu');
  assert.equal(node.children[0].textContent, 'Overview', 'legacy plain strings are translated at render time only');
  assert.equal(node.children[1].textContent, 'Highlight stúdió');
  assert.equal(textOf(h('span', {}, 'Queued')), 'Queue-ban');
});

test('renderKeyedContent marks a page container so a language switch can refresh in place', () => {
  const { renderContent, renderKeyedContent } = loadKeyedKit();
  const el = { nodeType: 1, scrollTop: 0, scrollLeft: 0, children: [], replaceChildren(...nodes) { this.children = nodes; } };
  renderKeyedContent(el, 'hl:all', 'page');
  assert.equal(el.__i18nKeyed, true);
  renderContent(el, 'hl:all', 'page2');
  assert.equal(el.__i18nKeyed, false);
});

test('highlight tag labels, reasons and score title localize through keys (EN/HU) and refresh in place', () => {
  const { loc, I18n, hL, highlightReasonText, highlightReasonListNode, tagLabelLoc, tagTitleLoc, doc } = loadKeyedKit();
  assert.equal(highlightReasonText('sequence: 3K sequence, fast multikill'), 'sequence: 3K sequence, fast multikill');
  assert.equal(highlightReasonText('pressure: 1v2 clutch, low HP (20), bomb pressure (5s)'), 'pressure: 1v2 clutch, low HP (20), bomb pressure (5s)');
  assert.equal(highlightReasonText('impact: opening kill, round-winning kill'), 'impact: opening kill, round-winning kill');
  assert.equal(tagLabelLoc({ type: 'special', label: 'Through smoke' }, 0).__i18nKey, 'settings.through_smoke');
  assert.equal(tagLabelLoc({ type: 'clutch', label: '1v2 clutch lost' }, 0).__i18nKey, 'highlights.clutch_label_lost');
  assert.equal(tagTitleLoc({ type: 'multikill', label: 'ACE' }, 2).__i18nKey, 'highlights.killed_the_whole_enemy_team_var');

  const reasons = hL('div', {}, highlightReasonListNode(['pressure: 1v2 clutch, low HP (20)', 'impact: opening kill, round-winning kill']));
  assert.equal(textOf(reasons), 'pressure: 1v2 clutch, low HP (20) · impact: opening kill, round-winning kill');
  doc.body.append(reasons);
  I18n.setLanguage('hu');
  assert.equal(textOf(reasons), 'nyomás: 1v2 clutch, alacsony HP (20) · hatás: nyitó kill, roundot nyerő kill');
  assert.equal(highlightReasonText('sequence: 3K sequence, fast multikill'), 'szekvencia: 3K szekvencia, gyors multikill');
  assert.equal(highlightReasonText('impact: 2 surfaces penetrated, extreme-range AK-47 (25m)'), 'hatás: 2 felület átütve, extrém távolság: AK-47 (25m)');
  assert.equal(loc('highlights.var_rounds', { n: 2 }).__i18nKey, 'highlights.var_rounds');
  assert.equal(I18n.resolve(tagLabelLoc({ type: 'special', label: 'Through smoke' }, 0)), 'Füstön át');
});

test('reverse template lookup handles multiple short placeholders after the min-length fix', () => {
  const tr = createTranslator({ catalog, language: 'hu' });
  assert.equal(tr.tr('2 of 5 shown'), '2 / 5 látszik');
  assert.equal(tr.tr('3 of 12 matches parsed · Refresh to include newly parsed matches.'), '3 / 12 meccs beolvasva · Frissíts az újonnan beolvasott meccsekhez.');
  const ffmpegError =
    'FFMPEG_MISSING: FFmpeg is not installed or incomplete in C:\\Users\\Roy\\x. Click "Install recording components" in Settings → Dependencies or the recording prompt to install the pinned FFmpeg build.';
  assert.match(tr.tr(ffmpegError), /^FFMPEG_MISSING: Az FFmpeg nincs telepítve vagy hiányos itt: C:\\Users\\Roy\\x\./);
  const hlaeError =
    'HLAE_MISSING: HLAE is not installed or incomplete in /opt/hlae (missing or unreadable: bin). If it was installed before, an antivirus may have removed or locked it. Click "Install recording components" in Settings → Dependencies or the recording prompt to install the pinned HLAE build.';
  assert.match(tr.tr(hlaeError), /^HLAE_MISSING: A HLAE nincs telepítve vagy hiányos itt: \/opt\/hlae/);
});

test('priority renderer modules only reference existing catalog keys', () => {
  const files = [
    'highlights.js',
    'highlights-match.js',
    'recording-ui.js',
    'recording-director.js',
    'clip-preview.js',
    'demos-ui.js',
    'match-detail.js',
    'clips-ui.js',
    'format.js',
    'review.js',
    'ui-kit.js',
    'community-baseline.js',
    'dependencies-preflight.js'
  ];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, 'src', 'renderer', file), 'utf8');
    for (const match of source.matchAll(/\b(?:loc|trKey)\(\s*['"]([A-Za-z0-9_.]+)['"]/g)) {
      const entry = entries[match[1]];
      assert.ok(entry, `${file} key ${match[1]} exists`);
      assert.ok(entry.en.trim().length > 0 && entry.hu.trim().length > 0, `${file} key ${match[1]} has EN and HU`);
    }
  }
  for (const key of [
    'highlights.reason_sequence',
    'highlights.reason_lane_sequence',
    'highlights.reason_clutch_enemies',
    'highlights.reason_extreme_range',
    'highlights.clutch_label_lost',
    'highlights.tag_bomb_pressure',
    'clips.best_quality_chip',
    'clips.done_var_clips',
    'clips.encoding_var',
    'clips.fitting_var_var',
    'clipPreview.no_frames_generated',
    'main.hlae_missing_recording_template',
    'main.ffmpeg_missing_recording_template',
    'matches.hs_pct',
    'matches.stars3_or_better'
  ]) {
    assert.ok(entries[key], `new localized key ${key} exists`);
  }
  // New string literals must not duplicate an existing English source with a different translation.
  const duplicates = buildLookup(entries).duplicates;
  for (const [en, firstKey, otherKey] of duplicates) {
    assert.equal(entries[firstKey].hu, entries[otherKey].hu, `duplicate English "${en}" has one translation`);
  }
});

test('highlight studio renders through keyed descriptors and a language switch refreshes it in place without reverse lookup', () => {
  const { doc } = makeDocument();
  const view = new FakeElement('section', doc);
  view.querySelector = () => null;
  view.querySelectorAll = () => [];
  doc.body.append(view);
  const registry = new Map([['#view-highlights', view]]);
  doc.querySelector = sel => {
    if (!registry.has(sel)) registry.set(sel, new FakeElement('div', doc));
    return registry.get(sel);
  };
  doc.activeElement = null;
  const context = vm.createContext({
    i18next,
    document: doc,
    window: { addEventListener() {}, innerWidth: 1920, innerHeight: 1080 },
    navigator: { clipboard: { writeText: async () => {} } },
    setTimeout: () => 0,
    clearTimeout() {},
    console
  });
  const read = file => fs.readFileSync(path.join(root, 'src', 'renderer', file), 'utf8');
  vm.runInContext(`${read('i18n.js')}\nthis.__i18n = { I18n, loc, locFn, trKey, trText };`, context);
  vm.runInContext(`${read('ui-kit.js')}\nthis.__kit = { $, h, hL, loc, locFn, icon, ICONS, PICK_ICONS, toast, spinner, select, sideTag, renderKeyedContent, renderContent, rememberScroll, scrollMemory };`, context);
  vm.runInContext(`${read('format.js')}\nthis.__fmt = { mapName, mapColor, fmtShort, fmtDate, fmtDur, resultOf, stars, starRow, tagLabelLoc, tagTitleLoc, highlightReasonText, highlightReasonListNode, highlightReasonListText, clamp, highlightReasonNode };`, context);
  vm.runInContext(`${read('state.js')}\nthis.__state = state;`, context);
  const { I18n } = context.__i18n;
  I18n.init(catalog, { language: 'en', locale: 'en-US' });
  const node = () => context.__kit.hL('span', {}, 'stub');
  Object.assign(context, {
    $: context.__kit.$,
    api: { artKillIcon: async () => null, fileUrl: f => f },
    icon: context.__kit.icon,
    ICONS: { check: 'check', x: 'x', play: 'play', film: 'film', rec: 'rec', demo: 'demo' },
    PICK_ICONS: context.__kit.PICK_ICONS,
    BUY_COLS: [['Pistols', 'pistol', [['usp_silencer', 'USP-S', 200]]]],
    PLUS: '<path d="M12 5v14M5 12h14"/>',
    mapThumb: () => node(),
    mapEmblem: () => node(),
    avatar: () => node(),
    weaponIcon: () => node(),
    playerMenu: () => node(),
    PartyEstimate: { THRESHOLD: 3, forMatch: () => null },
    RecordingDirector: { DIRECTOR_ICONS: { camera: '<path d="M4 7h11v10H4z"/>' }, open() {}, queueKey: () => '', presetIdFor: () => 'pov-only' },
    ClipPreviewUI: { open() {} },
    HighlightRating: { starsForScore: score => Math.max(1, Math.round(score / 20)) },
    navConsumePendingScroll() {},
    renderDetail() {},
    showView() {},
    openDemo() {},
    modal() {},
    closeModal() {},
    toast() {}
  });
  vm.runInContext(read('highlights-match.js'), context);
  vm.runInContext(read('highlights.js'), context);
  const state = context.__state;
  state.view = 'highlights';
  state.who = null;
  state.clips = [];
  state.recording = null;
  state.recordStarting = false;
  state.hl.loading = false;
  state.hl.who = state.who;
  state.hl.request = 0;
  state.hl.parsed = 1;
  state.hl.total = 1;
  state.hl.matches = [];
  state.hl.items = [
    {
      demo: { id: 'demo-1', name: 'match730_1.dem', customName: null, date: 1767225600000, rounds: 24, mode: 'Competitive' },
      map: 'de_mirage',
      score: { mine: 13, enemy: 9 },
      player: { steamid: '76561190000000001', name: 'Roy' },
      highlight: {
        id: 'cand-1',
        round: 7,
        side: 'T',
        score: 80,
        summary: 'Test summary',
        title: 'Test highlight',
        duration: 5,
        time: 90,
        tags: [{ type: 'special', key: 'smoke', label: 'Through smoke' }],
        reasons: ['sequence: 3K sequence'],
        kills: [],
        weapons: ['ak47'],
        segmentCount: 2
      }
    }
  ];
  const originalTr = I18n.tr;
  I18n.tr = () => {
    throw new Error('reverse lookup used while rendering the keyed highlight studio');
  };
  vm.runInContext('renderHighlights(false)', context);
  I18n.tr = originalTr;
  assert.equal(view.__i18nKeyed, true, 'the highlight page is rendered as a keyed page');
  assert.equal(view.replaced, 1);
  const enText = textOf(view);
  assert.match(enText, /Highlight studio/);
  assert.match(enText, /Review, sort and queue clips across every parsed match\./);
  assert.match(enText, /Through smoke/);
  assert.match(enText, /sequence: 3K sequence/);
  assert.match(enText, /2 cuts/);
  assert.match(enText, /Test summary/);
  const pageChild = view.children[0];

  const switchedBefore = view.replaced;
  I18n.setLanguage('hu');
  const huText = textOf(view);
  assert.match(huText, /Highlight stúdió/);
  assert.match(huText, /Füstön át/);
  assert.match(huText, /szekvencia: 3K szekvencia/);
  assert.match(huText, /2 vágás/);
  assert.match(huText, /Test summary/);
  assert.doesNotMatch(huText, /Highlight studio/);
  assert.equal(view.replaced, switchedBefore, 'language switch refreshed bound nodes instead of rebuilding the page');
  assert.equal(view.children[0], pageChild, 'the page DOM is kept in place');
});
