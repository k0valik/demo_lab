/* global api, state, guard, h, icon, ICONS, row, num, text, toggle, select, pickSvg, PICK_ICONS, trKey, I18n, ClipTiming, saveLanguage, renderDependenciesSettingsCard, DependencyActions, appUpdateCard, autoProcessCard, refreshEnv, loadDemos, openDemo */
'use strict';

// Settings page + settings persistence (extracted from app.js; loaded after it): the shared save()
// helper used by feature modules and the Settings page (language, recording/assets, CS2 folder,
// demo folders, output/clip timing, performance, advanced timing). Keeps legacy global names.

// ---------- Settings ----------
async function save(patch, reanalyze = false) {
  state.settings = (await guard(() => api.setSettings(patch))) || state.settings;
  if (reanalyze) {
    state.demos.forEach(d => {
      d.summary = null;
      d.failed = false;
    });
    loadDemos();
    if (state.demo) openDemo(state.demo, state.analysis?.player?.steamid);
  }
}

function renderSettings() {
  const st = state.settings,
    e = state.env;
  const cap = e.capabilities || {};
  const sep = cap.platform === 'win32' ? '\\' : '/';
  if (typeof DependencyActions !== 'undefined' && DependencyActions?.load) DependencyActions.load();

  const systemLang = I18n.resolveLanguage('', state.i18n?.systemLocale);
  const languageCard = h(
    'div',
    { class: 'card' },
    h('h3', {}, 'Language'),
    row(
      'Interface language',
      select(
        st.language || '',
        [
          ['', `${trKey('settings.languageSystem')} (${trKey(systemLang === 'hu' ? 'language.hungarian' : 'language.english')})`],
          ['en', trKey('language.english')],
          ['hu', trKey('language.hungarian')]
        ],
        v => saveLanguage(v),
        { seg: false }
      ),
      'Follows your system language on first run: Hungarian systems start in Hungarian, others in English. The top bar EN/HU button is a quick override.'
    )
  );
  const dependenciesCard =
    typeof renderDependenciesSettingsCard === 'function'
      ? h(
          'div',
          { class: 'card', id: 'settingsDependenciesCard' },
          h('h3', {}, trKey('dependencies.settings_title')),
          h('div', { class: 'desc' }, trKey('dependencies.settings_desc')),
          renderDependenciesSettingsCard()
        )
      : null;
  const cards = [
    ...(cap.updater !== false ? [appUpdateCard()] : []),
    languageCard,
    dependenciesCard,

    cap.recording !== false
      ? h(
          'div',
          { class: 'card' },
          h('h3', {}, 'Recording'),
          h('div', { class: 'desc' }, 'CS2 runs through HLAE, which records in the background while you keep using your PC.'),
          h('div', { class: 'hint' }, trKey('dependencies.settings_recording_note')),
          row(
            'Resolution',
            select(
              `${st.hlae.width}x${st.hlae.height}`,
              [
                ['1280x720', '1280 × 720'],
                ['1920x1080', '1920 × 1080'],
                ['2560x1440', '2560 × 1440']
              ],
              v => {
                const [w, hh] = v.split('x').map(Number);
                save({ hlae: { width: w, height: hh } });
              },
              { seg: true, icon: () => pickSvg(PICK_ICONS.monitor) }
            )
          ),
          row(
            'Frame rate',
            select(
              String(st.hlae.fps),
              [
                ['30', '30 fps'],
                ['60', '60 fps'],
                ['120', '120 fps']
              ],
              v => save({ hlae: { fps: +v } }),
              { seg: true, icon: () => pickSvg(PICK_ICONS.film) }
            )
          ),
          row(
            'Lowest auto size',
            select(
              `${st.videoSize?.minHeight ?? 360}p${st.videoSize?.minFps ?? 30}`,
              [
                ['1080p60', '1080p 60'],
                ['720p60', '720p 60'],
                ['720p30', '720p 30'],
                ['540p30', '540p 30'],
                ['360p30', '360p 30 (any)']
              ],
              v => {
                const [hh, f] = v.split('p').map(Number);
                save({ videoSize: { minHeight: hh, minFps: f } });
              },
              { seg: false, icon: () => pickSvg(PICK_ICONS.monitor) }
            )
          )
        )
      : null,

    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Counter-Strike 2'),
      row(
        'CS2 folder',
        h(
          'div',
          { class: 'ctl' },
          text(st.cs2Dir || e.cs2Dir || '', v => save({ cs2Dir: v }).then(refreshEnv), {
            class: 'mono',
            placeholder: e.cs2Dir ? '' : 'Not detected'
          }),
          h(
            'span',
            { class: `pill ${st.cs2Dir || e.cs2Dir ? 'ok' : 'bad'}` },
            st.cs2Dir ? 'Custom path' : e.cs2Dir ? 'Auto-detected' : 'Not detected'
          ),
          h(
            'button',
            {
              class: 'btn',
              onclick: async () => {
                const p = await api.pickFolder('Counter-Strike Global Offensive folder');
                if (p) {
                  await save({ cs2Dir: p });
                  await refreshEnv();
                  renderSettings();
                }
              }
            },
            'Browse'
          )
        ),
        st.cs2Dir
          ? 'Custom path. Clear the field to return to automatic detection.'
          : e.cs2Dir
            ? 'Auto-detected from Steam. Leave blank to keep automatic detection.'
            : 'Choose your Counter-Strike Global Offensive folder if DemoLab cannot find it automatically.'
      ),
      row(
        'Your SteamID64',
        text(st.steamId, v => save({ steamId: v }, true).then(refreshEnv), {
          placeholder: e.steamUser ? `${e.steamUser.steamid} (${e.steamUser.name}, auto)` : '7656119…',
          class: 'mono'
        }),
        'Leave empty to use the Steam account logged in on this PC.'
      )
    ),

    autoProcessCard(),

    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Demo folders'),
      h('div', { class: 'desc' }, 'Your CS2 replays folder is always scanned. Add folders with other demos (scrims, community servers…).'),
      h(
        'div',
        { class: 'folder-list' },
        ...[e.csgoDir && `${e.csgoDir}${sep}replays`, e.csgoDir]
          .filter(Boolean)
          .map(f =>
            h(
              'div',
              { class: 'folder-item' },
              h('span', { class: 'mono' }, f),
              h('span', { class: 'hint', style: { flex: 'none' } }, 'auto')
            )
          ),
        ...st.demoFolders.map(f =>
          h(
            'div',
            { class: 'folder-item' },
            h('span', { class: 'mono' }, f),
            h(
              'button',
              {
                class: 'icon-btn',
                style: { width: '28px', height: '28px' },
                onclick: async () => {
                  await save({ demoFolders: st.demoFolders.filter(x => x !== f) });
                  renderSettings();
                  loadDemos();
                }
              },
              icon(ICONS.x)
            )
          )
        )
      ),
      h(
        'div',
        { style: { marginTop: '10px' } },
        h(
          'button',
          {
            class: 'btn',
            onclick: async () => {
              const p = await api.pickFolder('Folder with .dem files');
              if (p && !st.demoFolders.includes(p)) {
                await save({ demoFolders: [...st.demoFolders, p] });
                renderSettings();
                loadDemos();
              }
            }
          },
          icon(ICONS.folder),
          'Add folder'
        )
      )
    ),

    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Output'),
      row(
        'Save clips to',
        h(
          'div',
          { class: 'ctl' },
          h('span', { class: 'mono', style: { flex: 1 } }, e.outputDir),
          h(
            'button',
            {
              class: 'btn',
              onclick: async () => {
                const p = await api.pickFolder('Where to save clips');
                if (p) {
                  await save({ outputDir: p });
                  await refreshEnv();
                  renderSettings();
                }
              }
            },
            'Change'
          )
        )
      ),
      row(
        'Video encoder',
        select(
          st.encoder,
          [
            ['auto', `Auto (using ${e.encoder})`],
            ['libx264', 'CPU (x264)'],
            ['h264_nvenc', 'NVIDIA (NVENC)'],
            ['h264_amf', 'AMD (AMF)'],
            ['h264_qsv', 'Intel (QuickSync)']
          ],
          v => save({ encoder: v }).then(refreshEnv),
          { seg: false, icon: () => pickSvg(PICK_ICONS.chip) }
        )
      ),
      row(
        'Montage fade',
        h(
          'div',
          { class: 'ctl' },
          num(st.montage.fade, v => save({ montage: { fade: v } }), { max: 2, step: 0.05 }),
          h('span', { class: 'unit' }, 's')
        )
      ),
      row(
        'Clip timing',
        h(
          'div',
          { class: 'ctl' },
          h('span', { class: 'ctl-k' }, 'Before'),
          num(
            ClipTiming.normalize(st.clipTiming).beforeSec,
            v => save({ clipTiming: { beforeSec: ClipTiming.clampSec(v, ClipTiming.DEFAULT_SEC) } }),
            { min: ClipTiming.MIN_SEC, max: ClipTiming.MAX_SEC, step: ClipTiming.STEP_SEC }
          ),
          h('span', { class: 'unit' }, 's'),
          h('span', { class: 'ctl-k' }, 'After'),
          num(
            ClipTiming.normalize(st.clipTiming).afterSec,
            v => save({ clipTiming: { afterSec: ClipTiming.clampSec(v, ClipTiming.DEFAULT_SEC) } }),
            { min: ClipTiming.MIN_SEC, max: ClipTiming.MAX_SEC, step: ClipTiming.STEP_SEC }
          ),
          h('span', { class: 'unit' }, 's')
        ),
        'Extra footage kept before and after each moment (1.5–5 s), clamped to the round boundaries.'
      ),
      cap.recording !== false
        ? row(
            'Keep raw recordings',
            toggle('Keep', st.keepRaw, v => save({ keepRaw: v })),
            "Keeps HLAE's separate video and audio files in a _raw folder."
          )
        : null
    ),

    h(
      'div',
      { class: 'card' },
      h('h3', {}, 'Performance'),
      row(
        'Low-end PC',
        toggle('Low-end mode', st.lowEnd, v => save({ lowEnd: v })),
        'Reads demos on about 2 cores, one step at a time, using up to 40% less memory. Measuring a match then takes about 2–3 times as long, building its 2D replay about 1.7 times. Fully applies after restarting DemoLab.'
      )
    ),

    cap.recording !== false
      ? h(
          'div',
          { class: 'card' },
          h('h3', {}, 'Advanced timing & commands'),
          h(
            'div',
            { class: 'desc' },
            'Increase the startup wait if the first clip fails right after CS2 opens. Setup commands run once when CS2 starts, separated by ";".'
          ),
          row(
            'CS2 startup wait',
            h(
              'div',
              { class: 'ctl' },
              num(st.timing.startupWait, v => save({ timing: { startupWait: v } }), { max: 300 }),
              h('span', { class: 'unit' }, 's')
            )
          ),
          row(
            'Setup commands',
            text(st.commands.setup, v => save({ commands: { setup: v } }), { class: 'mono' })
          )
        )
      : null
  ];
  renderContent(
    $('#view-settings'),
    'settings',
    h('div', { class: 'page settings' }, h('div', { class: 'page-head' }, h('h2', {}, 'Settings')), ...cards.filter(Boolean))
  );
}

