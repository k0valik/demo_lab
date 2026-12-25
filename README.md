<p align="center">
  <img src="build/icon.png" width="96" alt="DemoLab logo">
</p>

<h1 align="center">CS2 DemoLab</h1>

<p align="center">
  <b>Statisztikák, 2D replay-k, tréning, lineupok és highlight-klipek a CS2-demóidból.</b>
</p>

<p align="center">
  <b>Fejleszti és karbantartja: <a href="https://github.com/k0valik">k0valik</a></b>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6?logo=windows&logoColor=white" alt="Windows 10 | 11">
  <img src="https://img.shields.io/badge/Counter--Strike%202-demos-F5A623?logo=counterstrike&logoColor=white" alt="Counter-Strike 2">
  <img src="https://img.shields.io/badge/Electron-app-47848F?logo=electron&logoColor=white" alt="Electron">
  <img src="https://img.shields.io/badge/demo%20analysis-local-2fd8a4" alt="Helyi demóelemzés">
</p>

<p align="center">
  <a href="https://github.com/k0valik/demo_lab/releases"><b>Kiadások</b></a> ·
  <a href="#funkciok">Funkciók</a> ·
  <a href="#telepites">Telepítés</a> ·
  <a href="#highlight-studio">Highlight Studio</a> ·
  <a href="#klipkeszites">Klipkészítés</a> ·
  <a href="#hibaelharitas">Hibaelhárítás</a> ·
  <a href="#motor">A motor működése</a>
</p>

**Angol változat: [README_en.md](README_en.md).**

<p align="center">
  <img src="docs/screenshots/overview.jpg" alt="A DemoLab Áttekintés oldala" width="100%">
</p>

A DemoLab minden demót egyszer dolgoz fel, és áttekintő statisztikákat, meccsenkénti részleteket, heatmap-eket meg 2D replay-t készít belőle. A Highlight Studio ezekből jelölteket állít össze az érdekes pillanatokból – multi-killek, clutchok, no-scope-ok, wallbangok és hasonlók –, mégpedig nem csak a saját killjeidből, hanem a meccsen részt vevő barátaid killjeiből is. A válogatás után a kiválasztott pillanatokat a program HLAE segítségével klipként rögzíti, miközben nyugodtan használhatod a gépedet.

Az elemzés helyben, a saját gépeden történik, előfizetés nélkül. A demóid és az elemzések nem kerülnek fel az internetre; külső tárhelyre csak akkor kerül sor, ha te osztasz meg egy klipet, egy lineup-képet vagy egy rövid kódot.

A felület angolul és magyarul is használható. Első indításkor a Windows nyelvét követi: magyar rendszeren magyarul indul, más rendszeren angolul. Később a Beállításokban vagy a felső sáv EN/HU gombjával válthatsz.

A **Dust II 3D replay** egy különálló, Rustban írt megjelenítő. Indítsd el a `Start 3D Replay.bat` fájllal, vagy húzz rá egy Dust II-s demót. A megjelenítő a textúrákat és a beépített világítást a helyi CS2-telepítésből olvassa, és CS2 vagy Electron nélkül játssza vissza a meccset.

<a id="funkciok"></a>

## ✨ Funkciók

| Funkció                    | Mit kapsz                                                                                                                                                 |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 📊 **Áttekintés**          | Testreszabható kezdőlap: ≈ HLTV 2.0 rating, statisztikai hisztogramok, forma, nyitó párbajok, clutchok, térképek, fegyverek és csapattársak               |
| 📡 **Élő Economy**         | Önálló Economy fül és mindig felülúszó pop-out: helyi GSI gazdasági állapot provenienciával/bizalmassággal, kézi felülírások, buy/force/drop javaslatok, ellenfél-becslések/priors, round ledger/előzmények és session replay (Gegenschlag sidecar) |
| 🧾 **Meccsoldalak**        | Szűrhető meccslista; minden meccshez scoreboard, párbajok, gazdaság, halálok, aim, fegyverek, heatmap, 2D replay és integrity ellenőrzés                  |
| 🎥 **2D replay**           | Minden round játékosokkal, nézési iránnyal, utilityval, bombával és kill feeddel                                                                          |
| 🗺️ **Térképek**            | Nagyítható heatmap-ek a killekről, halálokról, lövésekről, sebzésről és gránátokról az adott térkép összes meccsén                                        |
| 💀 **Halálok elemzése**    | Minden halál elemzése: egyedül haltál meg, nem trade-eltek ki, gránát maradt a kézben, készületlenül értek és hasonlók                                    |
| ⚖️ **Összehasonlítás**     | Összevetés bármely demóbeli játékossal vagy a lobbyid mediánjával                                                                                         |
| 📈 **Befektetések**        | Mennyit fizettél a skinjeidért, és mennyit érnek most az eladási díj levonása után. Steam Market- és CS2-store-import                                     |
| 💰 **Inventory**           | Steam Market- vagy Skinport-árak a saját pénznemedben, float, minta, matricák, trade-védelem, storage unitok és értékelőzmények                           |
| 🎯 **Tréning**             | 100 beépített gyakorlat 10 térképen, saját forgatókönyvek botokkal, Aim Botz bemelegítés, procedurális gyakorlótér és munkamenet-eredmények               |
| 💨 **Utility**             | A gránát-lineupjaid a Tréning alatt, gyakorló kvízzel és megosztható kódokkal, képernyőképekkel                                                           |
| ⭐ **Highlights**          | Highlight Studio: minden beolvasott meccs térképképpel és adatokkal, meccs- és játékosnavigáció, fegyver/térkép/killtípus/csillag szűrők és felvételi sor |
| 🎬 **Klipek és montázsok** | Háttérbeli felvétel, célfájlméret választása, montázsok és megosztható highlights-oldal                                                                   |
| 📥 **Letöltések**          | Steam-meccsek letöltése a Steam Communityből és a Valve-tól (Premier, Competitive, Wingman, Scrimmage, Rush)                                              |
| 🎨 **Témák**               | Neon csapatlogók és térképi hátterek a saját CS2-telepítésedből                                                                                           |

<a id="kepernyokepek"></a>

## 📸 Képernyőképek

A képek a jelenlegi asztali felületről készültek. A játékoskártya a jobb felső sarokban nyitja meg a **Témát**, a **Beállításokat** és az **Áttekintés testreszabását**; a lineup-könyvtár a **Tréning → Utility** alatt található.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/highlights.jpg" alt="Highlight stúdió szűrőkkel és felvételi sorral"><p align="center"><b>Highlight stúdió</b>: jelöltek átnézése és felvételi sor</p></td>
    <td width="50%"><img src="docs/screenshots/highlights-stack.jpg" alt="Stack kiválasztása a Highlight stúdióban"><p align="center"><b>Stack kiválasztása</b>: meccsenkénti stack és közös jelöltek</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/matches.jpg" alt="Meccsek oldal és meccselemzés"><p align="center"><b>Meccsek</b>: meccslista és elemzési fülek</p></td>
    <td width="50%"><img src="docs/screenshots/map-detail.jpg" alt="Térkép részletei heatmap-pel és oldalstatisztikákkal"><p align="center"><b>Térkép részletei</b>: heatmap és oldalankénti statisztikák</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/match-replay.jpg" alt="2D replay egy roundból"><p align="center"><b>2D replay</b>: minden round, utility és kill feed</p></td>
    <td width="50%"><img src="docs/screenshots/match-deaths.jpg" alt="Halálok fül elemző címkékkel"><p align="center"><b>Halálok</b>: minden halál elemzése címkékkel</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/match-weapons.jpg" alt="Fegyverek fül kill- és pontossági adatokkal"><p align="center"><b>Fegyverek</b>: killek, sebzés és pontosság</p></td>
    <td width="50%"><img src="docs/screenshots/maps.jpg" alt="Térképek oldal térképkártyákkal"><p align="center"><b>Térképek</b>: az összes térkép és az eredményeid</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/training.jpg" alt="Tréning központ"><p align="center"><b>Tréning</b>: Utility, forgatókönyvek, bemelegítés és procedurális térkép</p></td>
    <td width="50%"><img src="docs/screenshots/aim.jpg" alt="Aim oldal"><p align="center"><b>Aim</b>: pontosság, reakcióidő és találati eloszlás</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/settings.jpg" alt="Beállítások oldal"><p align="center"><b>Beállítások</b>: felvétel, demó mappák, kimenet és frissítések</p></td>
    <td width="50%"><img src="docs/screenshots/themes.jpg" alt="Témák oldal"><p align="center"><b>Témák</b>: csapat- és térképi hátterek a CS2-telepítésedből</p></td>
  </tr>
</table>

<a id="telepites"></a>

## 🚀 Telepítés

### Telepítővel (ajánlott)

1. Töltsd le a legfrissebb Windows-telepítőt a [k0valik/demo_lab kiadásai](https://github.com/k0valik/demo_lab/releases/latest) oldalról (az első kiadás a [v1.0.0](https://github.com/k0valik/demo_lab/releases/tag/v1.0.0)). A telepítő csak a saját Windows-fiókodhoz telepít, rendszergazdai jog nélkül, és az alkalmazást, a rögzítési oldalcart, a segédet valamint a rögzített eszközmanifesztet tartalmazza; a HLAE és az FFmpeg nem része a telepítőnek, hanem a beállításokból telepíthető. Ha mégis forrásból indítanád, használd a lentebbi útmutatót.
2. Nyisd meg a jobb felső sarokban a **játékoskártyát → Beállítások → Felvétel**, és a **Felvételi komponensek** részben kattints a **Felvételi komponensek telepítése / frissítése** gombra. A DemoLab az ellenőrzött, rögzített HLAE-t és FFmpeg-et a kezelt alkalmazásadat-mappájába tölti le és ellenőrzi (méret és SHA-256), majd a következő felvétel azonnal ezeket használja.
3. A felső sáv állapotjelzőivel ellenőrizd, hogy a **CS2**, az **ffmpeg** és a **Recorder** (HLAE) rendben van-e. A CS2 sárga lehet, ha telepítve van, de éppen nem fut; az ffmpeg és a Recorder legyen zöld. Linuxos fejlesztői builden a Recorder helyett a **Parser** állapotjelző látható.

> [!NOTE]
> A **Steam**, a **CS2** és a [Visual C++ Redistributable x64](https://aka.ms/vs/17/release/vc_redist.x64.exe) is szükséges. A Steam-játékok általában már telepítik a Visual C++ futtatót. A telepített DemoLab magától frissül.

> [!TIP]
> A HLAE beinjektálja magát a CS2-be, ezért egyes vírusirtók karanténba tehetik. Ilyenkor állítsd vissza, vagy vegyél fel kizárást a `%APPDATA%\cs2-demolab\hlae` mappára.

### Forrásból

<details>
<summary>Követelmények és lépések</summary>

<br>

Szükséged lesz:

- **Windows 10/11 (64-bit)**, **Steam** és **CS2** (indítsd el egyszer a CS2-t, hogy létrejöjjenek a mappái)
- **[Node.js](https://nodejs.org) 22.12+** (LTS) és **pnpm** (`corepack enable`, vagy [pnpm telepítése](https://pnpm.io/installation))
- **ffmpeg** és **HLAE** a **Beállítások → Felvétel → Felvételi komponensek** részből telepíthető/ellenőrizhető (a rögzített, ellenőrzött verziók a `vendor/recording-assets/PIN.json` manifesztből). Forrásból indítva a DemoLab a `PATH`-t és a fejlesztői `build/ffmpeg` / `tools/hlae` mappákat is használhatja; normál felhasználói útvonal-felülírás nincs.
- A **[Visual C++ Redistributable x64](https://aka.ms/vs/17/release/vc_redist.x64.exe)**, amelyet a demóparser használ.

Ezután:

1. Kattints duplán a **`Start DemoLab.bat`** fájlra. Az első indítás `pnpm install`-t futtat, és letölti az Electront, ami néhány percet vehet igénybe. (Vagy futtasd kézzel a `pnpm install`, majd a `pnpm start` parancsot.)
2. A **Beállítások → Felvétel → Felvételi komponensek** részből telepítsd a rögzített HLAE-t és FFmpeg-et, a fenti útmutató szerint.

Saját Windows-telepítő készítéséhez: `pnpm run dist`. A program a rögzített FragLight sidecart és az opcionális felvételi segédet állítja össze (a `vendor/recording-assets/**` manifesztet és licenceket az app-fájlok közé teszi), **nem** csomagol HLAE-t vagy FFmpeg-et és build időben nem tölti le őket; ezeket a sidecar futásidőben, explicit felhasználói telepítéskor/frissítéskor tölti le a kezelt mappába. Az `electron-builder` verziója szintén rögzítve van a `devDependencies` listában.

**Linuxos ellenőrző build:** `pnpm install`, majd `pnpm start` (vagy `pnpm run dist` AppImage-hez, illetve `pnpm run dist -- --dir` a `dist/linux-unpacked` mappához). Linuxon a program felismeri a natív, Flatpak és Snap Steam/CS2-telepítéseket, vagy beállíthatod a **Beállítások → Counter-Strike 2 → CS2 mappa** mezőt. A demóbeolvasás, az elemzés, a 2D replay, a Highlights, a klipkönyvtár, a montázs és a Steam Communityből való letöltés használható. A HLAE-felvétel, a Valve meccslista, a 3D megjelenítő, az önfrissítés és a Steam storage unitok csak Windowson érhetők el.

**Képernyőképes ellenőrzés Linuxon:** a `pnpm run screenshots` felépíti a `dist/linux-unpacked` verziót, fej nélküli módban elindítja a `demos/` mappával, és a verziókezelésből kizárt `screenshots/<timestamp>/` mappába menti a képeket, a `manifest.json`-t és a naplókat. A `--no-build` újrahasználja a jelenlegi buildet, a `--pages overview,highlights,settings` kiválasztja az oldalakat, a `--lang hu` magyar felületet kér, a `--size 1920x1080` (vagy `2560x1440` / `1100x680`) beállítja az ablakméretet, a `--fresh` pedig törli a mentett alkalmazásadatok gyorsítótárát. Az opcionális oldalak közé tartoznak a Highlight Studio változatai (`highlights-by-match`, `highlights-queued`, `highlights-stack`, `highlights-map`, `highlights-match`), a meccsfülek (`match-deaths`, `match-aim`, `match-weapons`, `match-heatmap`, `match-replay`, `match-highlights`), valamint az `overview-edit`, `utility`, `inventory` és `investments` oldalak; a teljes listát a `--help` mutatja.

</details>

> [!NOTE]
> A DemoLab korábban **CS2 ClipMaker** néven futott. Első indításakor a `%APPDATA%\cs2-clipmaker` mappát `%APPDATA%\cs2-demolab` névre nevezi át, így a feldolgozott demók, a beállítások, a HLAE, a Steam-bejelentkezés és a lineupok megmaradnak.

<a id="highlight-studio"></a>

## 🎯 Highlight Studio

A **Highlights** oldal – a felületen **Highlight stúdió** – a klipválogatás fő helye. Minden beolvasott meccsen az összes résztvevőhöz készít jelölteket, nem csak a bejelentkezett fiókhoz. Így egy baráti meccs összes jó pillanata egy helyen jelenik meg, és nem kell minden játékos nézetét külön végigböngészned.

A stúdió tetején a **Tartalék játékos** (Fallback player) adja meg, kinek a highlightjait mutassa a program azoknál a meccseknél, amelyekhez még nincs elmentett stack. Ez nem korlátozza a többieket: minden meccsnél külön kiválaszthatod, kik alkották a stacket.

- A **Stack erre a meccsre** sávban a meccs résztvevőiből bejelölheted, kik játszottak együtt. A **Javasolt stack** a csapattársaid alapján egy kattintással kiválasztja a szokásos kört: azokat, akik a meccseid legalább három alkalmával az oldaladon voltak. A **Csak én** beállítja, hogy csak a saját highlightjaid látszódjanak.
- A stack kiválasztása a meccshez mentődik, így legközelebb is ugyanazt a kört látod.
- Kereshetsz áldozat, fegyver, térkép vagy meccs alapján; szűrhetsz ratingre (1–5 csillag), fegyverre, killtípusra, oldalra és térképre, valamint bekapcsolhatod, hogy csak a még fel nem vett pillanatok jelenjenek meg.
- A kártyákon látszik a játékos, a round, a fegyver, az áldozat, a pillanat címkéi és a **jelölés indoklása** is (például gyors reakció, fejlövés vagy clutch). A címkék és a rangsor magyarázata a kártyán és az egérrel a címkék fölé mozdulva olvasható.
- A **Hozzáadás a sorhoz** gombbal kerülnek a kiválasztott pillanatok a **klipsorba**. A **Sor felvétele** csak a te kattintásodra indul, és csak azokat a pillanatokat veszi fel, amelyeket betettél a sorba.

> [!IMPORTANT]
> Semmi nem kerül felvételre automatikusan. A program jelöl, rangsorol és magyaráz; a válogatás és a döntés a tiéd.

Egy meccs **Highlights & klipek** fülében ugyanezek a jelöltek jelennek meg a kiválasztott POV-játékoshoz; ott alapból be vannak jelölve az erősnek jelölt, még fel nem vett pillanatok, de bármelyiket kiveheted vagy hozzáadhatod.

A generált indoklások és rangsor-szövegek egy része egyelőre angolul jelenik meg.

<a id="klipkeszites"></a>

## 🎬 Klipkészítés

1. Töltsd le a meccseidet CS2-ben (**Watch → Your Matches**), vagy használd a **Letöltések** oldalt. A DemoLab a CS2 `replays` mappáját automatikusan figyeli; további mappákat a **Beállítások → Demó mappák** részben adhatsz hozzá (lásd [Demó mappák](#demomappak)).
2. **Zárd be a CS2-t.** A felvételhez saját, HLAE-n keresztül indított CS2-munkamenetre van szükség.
3. Nyisd meg a **Highlights** oldalt, válaszd ki a meccset és a stackjét, szűrj, majd tedd a kiválasztott pillanatokat a klipsorba. Vagy nyiss meg egy meccset, és a **Highlights & klipek** fülön jelöld ki a felvenni kívánt részeket.
4. Indítsd el a klipsort a **Sor felvétele** gombbal, vagy kattints a meccsen a **Felvétel** gombra. Válaszd a **Legjobb minőség** lehetőséget, vagy adj meg egy célfájlméretet MB-ban. A CS2 megnyílik egy ablakban, és lejátssza a demót. **Közben használhatod a gépedet**: letakarhatod más ablakokkal, vagy minimalizálhatod (minimalizálva kicsit lassabban renderel). Ha végzett, magától bezáródik.
5. A klipek a **Klipek** oldalon és a `Videos\CS2 Clips` mappában jelennek meg. Kattints rájuk a kívánt sorrendben, majd a **Montázs készítése** gombra az összefűzéshez.

A **Klipek** oldalon a **Highlights oldalam** funkcióval közzétehetsz kiválasztott klipeket, kiemelhetsz egy kedvencet, és egyetlen linket másolhatsz a barátaidnak. A közzétett klipek és képek a qu.ax-ra kerülnek, a rövid oldallinkek pedig a catbox.moe-t használják. Az oldal böngészőben nyílik meg, és az egyes klipeket külön-külön is megoszthatod Discordban.

### HLAE és a felvétel biztonsága

A felvételhez a DemoLab az explicit telepített/frissített, rögzített és ellenőrzött **HLAE**-t használja és elindítja, amely beinjektálja magát a CS2-be, és közvetlenül a játék motorjából rögzíti a képet és a hangot. Ezért nem képernyőfelvételt készít, hanem a játékmotorból menti a képkockákat; a felvétel akkor is rendesen lefut, ha a CS2-ablak nincs előtérben.

> [!WARNING]
> A felvétel alatt a CS2 **`-insecure`** kapcsolóval indul, így nem lehet VAC-védett szerverekre csatlakozni vele. **Soha ne menj online meccsre** ebből a munkamenetből, és ne használd online játékra a CS2-t, amíg a DemoLab felvételhez indította.

- A felvétel előtt egy külön megerősítő ablak figyelmeztet a HLAE használatára.
- A felvétel közben megnyílik egy CS2-ablak, de nem kell az előtérben tartanod: más ablakokkal letakarhatod, vagy minimalizálhatod. (Minimalizálva lassabban renderel, de működik.)
- A klipfelvétel végén a program **automatikusan bezárja a CS2-t**: akkor is, ha minden sikerült, ha hiba történt, és akkor is, ha te megszakítottad a felvételt. Ha viszont a program vagy a Windows összeomlik, ez a takarítás nem garantált, ezért ilyenkor ellenőrizd, hogy a CS2 valóban bezáródott-e.
- A **Megtekintés CS2-ben** (Watch in CS2) külön funkció: megnyitja a demót a CS2-ben HLAE-n keresztül, és szándékosan nyitva hagyja, amíg be nem zárod. Utána zárd be, és soha ne csatlakozz vele online meccshez.
- A HLAE verziójának illeszkednie kell a telepített CS2 verziójához. CS2-frissítés után előfordulhat, hogy a felvétel csak a HLAE frissítése után működik; ezt a **Beállítások → Felvétel** részben tudod ellenőrizni és frissíteni.
- A HLAE injektálása miatt egyes vírusirtók tévesen karanténba tehetik. Ilyenkor állítsd vissza, vagy adj hozzá kizárást a `%APPDATA%\cs2-demolab\hlae` mappához.

### Alapértelmezett felvételi beállítások

| Beállítás   | Alapérték                      | Hol módosítható                                          |
| ----------- | ------------------------------ | -------------------------------------------------------- |
| Felbontás   | **1920 × 1080**                | Beállítások → Felvétel → Felbontás                       |
| Képsebesség | **60 fps**                     | Beállítások → Felvétel → Képsebesség                     |
| Videó kodek | H.264                          | A hardver alapján automatikus (NVENC / AMF / QSV / x264) |
| Hang        | AAC, 192 kbps, 48 kHz, sztereó | A DemoLab kezeli                                         |
| Kimenet     | `Videos\CS2 Clips`             | Beállítások → Kimenet → Klipek mentése ide               |

A felbontás 720p, 1080p és 1440p közül választható, a képsebesség 30, 60 vagy 120 fps lehet. Az alapértelmezett 1080p60 hétköznapi klipekhez a legbiztosabb választás. A 1440p60 vagy a nagyobb képsebesség csak akkor éri meg, ha a géped bírja; a magasabb fps lassításnál ad folyamatosabb mozgást, de a CS2 szimulációjának tickrate-jét nem növeli.

A felvétel előtt megjelenő **Videó méret** ablakban klipenként beállíthatod a célfájlméretet, a bitrátát, a felbontást és a képsebességet, vagy hagyhatod az automatikus, illetve a **Legjobb minőség** értéket. A felbontás és a képsebesség itt legfeljebb az alapértelmezett felvételi beállításig növelhető; ha kisebbet választasz, a program utólag kicsinyíti a felvételt, ami nem tud új részletet visszaadni. Ugyanez az ablak a montázs összeállításakor is megjelenik, ott a teljes montázsra vonatkozik.

<a id="mi-van-a-programban"></a>

## 🔎 Mi van a programban

<details>
<summary><b>Áttekintés</b>: a kezdőlapod</summary>

<br>

- **Bal oldalon:** a ≈ HLTV 2.0 ratinged bontása (győzelmi arány, K/D, ADR, KAST, HS%), valamint az utolsó 10 eredményed. Az ADR az egy roundra jutó átlagos sebzésed, a HS% a fejlövések aránya, a KAST pedig azt mutatja, a roundok hány százalékában voltál killben, asszisztban, túlélőként vagy trade-elve.
- **Jobb oldalon:** tizenkét statisztikai csempe (K/D, ADR, KAST, HS%, kill/round, halál/round, megnyert nyitó párbajok, multi-kill roundok, reakcióidő, time to damage, utility sebzés, elvakított ellenfelek). Mindegyikhez hisztogram tartozik a meccseidről: a szaggatott vonal a teljes kijelölést, a folytonos vonal az utolsó 10 meccsedet jelöli. A fő érték zöld, ha egy tipikus játékos referenciaértéke fölött van, fehér, ha közel van hozzá, és piros, ha alatta; a haláloknál és az időméréseknél az alacsonyabb a jobb. Az egeret a szám fölé mozdítva látod a referenciaértéket és a semleges sávot. A K/D, az ADR és a fejlövés-arány referenciaértékei a [CStrike](https://cstrike.gg/cs2-stats) által közzétett mediánokon alapulnak; a többi érték a program becslése, nem mért globális átlag. Ezek a referenciák nem az utolsó 10 meccsedből számolódnak, és nem igazodnak a rankhez vagy a játékmódhoz.
- **Alatta:** rating meccsenként, legutóbbi meccsek, clutchok (1v1…1v5), nyitó párbajok, oldalanként nyert roundok és multi-killek. Térképeket, fegyvereket, csapattársakat és további modulokat az **Áttekintés testreszabása** menüben adhatsz hozzá.
- Szűrhetsz módra (5v5, Wingman, Rush), térképre és időszakra. Egy eredményre vagy egy diagram pontjára kattintva megnyílik a meccs.
- Az **Áttekintés testreszabása** (az Áttekintésen a játékosneved mellett, illetve a játékoskártya menüjében) szerkesztővé alakítja az oldalt. A szekciókat, a bennük lévő modulokat és az egyes statisztikacsempéket áthúzással rendezheted át (vagy egy fogantyúra fókuszálva a nyilakkal mozgathatod). A szem gomb elrejt egy elemet. A rejtett szekciók a **Rejtett szekciók** tálcán várnak; a rejtett modulok és statisztikák a szekciójuk vagy a Statisztika áttekintés mellett **+** gombként jelennek meg. Húsz további modul adható hozzá: aim időzítés, fejlövések, utility, hatás roundonként, négy **Térképek** modul (térképkészlet, rating térképenként, legjobb oldal térképenként, legjobb és legrosszabb térkép), három **Fegyverek** modul, két **Csapat** modul (leggyakoribb csapattársak, legjobb párosok) és hét **Szokások és rekordok** modul (sorozatok, egyéni csúcsok, rating eloszlás, szoros meccsek, napszak, hét napjai, játékmódok). A térköz és a hisztogramok élőben frissülnek. Az **Elrendezés mentése** ezen a gépen minden játékos Áttekintés oldalán megőrzi a beállítást. A szekciók és modulok szélei húzással átméretezhetők; a méretező fogantyú dupla kattintása visszaállítja az alapméretet. A **Mégse** (vagy az Esc) eldobja a szerkesztést, a **Visszaállítás alapértelmezettre** pedig visszaállítja az eredeti elrendezést; hogy megmaradjon, utána mentsd el.

Az **Összehasonlítás** oldal bármely demóbeli játékossal összevet, vagy a **saját lobbyid** mediánjához hasonlít (az összes demódban szereplő játékos mediánja). Minden statisztikánál látszik, hogy a lobbyid hány játékos-meccsénél jobb: például az 1.10-es rating azt jelenti, hogy „a lobbyid 68%-ánál jobb”. A **Csak a közös meccsetek** két játékost ugyanazokon a meccseken hasonlít össze, ami igazságosabb összehasonlítás.

</details>

<details>
<summary><b>Meccsoldalak</b>: scoreboard, párbajok, gazdaság, heatmap, 2D replay, integrity</summary>

<br>

A **Meccsek vagy térképek keresése** mező melletti **Szűrők** gombbal az eredmény, térkép, mód, időszak, rating, highlightok és forrás szerint szűrhetsz. Egy meccs megnyitásakor az elemzési fülei között válthatsz:

| Fül                     | Mit mutat                                                                                                                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Scoreboard**          | K/D/A, ADR, HS%, KAST és **≈ HLTV Rating 2.0** minden játékosnak. A **Részletes** nézet hozzáadja a nyitó killeket és halálokat, a multi-killeket, a clutchokat, a trade-eket, a utility sebzést és a flash asszisztokat |
| **Párbajok**            | Ki ölte meg kit: minden kill, vagy csak az adott round nyitó párbaja                                                                                                                                                     |
| **Gazdaság**            | Roundonkénti pénz, felszerelés és buy típusok mindkét csapatnak                                                                                                                                                          |
| **Halálok**             | A halálaid ebben a meccsben, a [halál-elemzés](#halal-elemzes) címkéivel, a gyilkossal, a fegyverrel és a callouttal                                                                                                     |
| **Aim**                 | Reakcióidő, sebzésig eltelt idő és crosshair placement a mérhető összecsapásokból                                                                                                                                        |
| **Fegyverek**           | Fegyverenkénti killek, sebzés, pontosság, fejlövések és találati helyek                                                                                                                                                  |
| **Heatmap**             | Killek, halálok, lövések, sebzés és gránátok oldal szerint. Ez a meccs vagy az adott térkép összes meccse. Szintváltó Nuke, Train és Vertigo térképeken                                                                  |
| **2D Replay**           | Játékosok, nézési irányok, HP, fegyverek, smoke-ok, tüzek, flashek, HE-k, bomba és kill feed. `Space` indítás/szünet · `←/→` 5 mp · `↑/↓` round                                                                          |
| **Integrity**           | Gyanús jelek játékosonként, a mögöttük lévő pillanatokkal ([részletek](#integrity-ellenorzes))                                                                                                                           |
| **Highlights & klipek** | A felvehető pillanatok                                                                                                                                                                                                   |

A rating a közösség által használt HLTV 2.0-rekonstrukció, mert a HLTV nem publikálja a képletét; általában körülbelül ±0.02-vel tér el a HLTV saját számától. Kattints egy oszlopfejre a rendezéshez, vagy egy játékosra, hogy az ő POV-jából nézd meg a meccset. Dupla kattintással vagy a ceruza gombbal átnevezheted a meccset a DemoLabban; a fájl neve nem változik.

</details>

<details>
<summary><b>Térképek</b> és <b>Aim</b></summary>

<br>

A **Térképek** oldal felsorolja az összes térképet, amelyről demód van, az eredményeddel együtt. Nyiss meg egy térképet, hogy az összes meccsét egyetlen radaron lásd: killek, halálok, lövések, sebzés és gránátok, **neked** vagy **mindenkinek**, oldal szerint. A **Pöttyök** nézet minden pozíciót mutat, a **Dobási vonalak** összekötik a gránátot a dobás helyével (lineupokhoz hasznos). Mellette látszik a győzelmi arány, a rating, a K/D, az ADR és az oldalankénti roundgyőzelmi arány. A fejléc **Highlights ezen a térképen** gombja az adott térkép highlightjaival nyitja meg a Highlight stúdiót.

Az **Aim** oldal a meccs **Fegyverek** fülének összesítése az összes meccsedre: killek, HS%, sebzés, pontosság, killtípusok és a találatok testtáj szerinti eloszlása fegyverenként. Szűrhetsz módra, térképre, időszakra, oldalra és fegyvertípusra.

Minden radar nagyítható az **egérgörgővel**, húzással mozgatható, dupla kattintással vagy a ⤢ gombbal pedig visszaállítható.

</details>

<details id="halal-elemzes">
<summary><b>Halálok elemzése</b>: mit jelentenek a címkék</summary>

<br>

Nyisd meg egy meccs **Halálok** fülét, hogy átnézd a halálaidat és címkékre szűrj. Minden halál megnyitható a meccs 2D replay-ében vagy a CS2-ben, a halál pillanatában megállítva.

| Címke                                                                              | Jelentése                                                                                                                          |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Egyedül halt meg**                                                               | Nem voltál trade-elve, és 1 100 egységen belül nem volt olyan élő csapattárs, aki visszaüthetett volna                             |
| **Nincs trade-elve**                                                               | Volt elég közeli csapattárs, de senki sem ölte meg a gyilkosodat 5 másodpercen belül                                               |
| **Kihasználatlan gránátok**                                                        | Gránátokkal a kezedben haltál meg                                                                                                  |
| **Entry utility nélkül**                                                           | Egy T-oldali round első halála úgy, hogy közvetlenül előtte nem landolt csapat-flash, smoke, molotov vagy HE a harc közelében      |
| **Váratlanul ért**                                                                 | A gyilkos úgy került látótérbe, hogy a crosshair legalább 15°-kal elállt a fejétől, ő talált előbb és megölt. Csak mért meccsekben |
| **Alacsony HP-n harcolt** · **Vakon halt meg** · **Csapat flash** · **Round után** | A nevüknek megfelelően (a _Round után_ azt jelenti, hogy a round vége után haltál meg, pedig megmenthettél volna egy fegyvert)     |

Leíró címkék: **Alulmaradtál aimban** (a crosshair közel volt a fejükhöz, de ők találtak előbb), **Kereszttűz** (két vagy több ellenfél sebzett az utolsó 4 másodpercben), **Sosem látta őket** (a gyilkos soha nem került a látóteredbe: hátulról, füstön vagy falon át jött), **Előbb talált, mégis veszített** (előbb találtad el a gyilkosodat, és mégis elvesztetted a párbajt) és **Nyitó halál** (a round első halála).

A küszöbértékeket 14 meccs 1 015 halálán ellenőrizték. A szükséges pozíciókat meccsenként egyszer olvassa be a program (körülbelül egy másodperc); a régebbi demók ezeket a háttérben kapják meg.

</details>

<details>
<summary><b>Tréning</b>: bemelegítés, forgatókönyvek és munkamenet-eredmények</summary>

<br>

A **Tréning** oldalon négyféleképpen gyakorolhatsz: **Utility**, **Saját forgatókönyveim**, **Bemelegítés** és **Procedurális térkép**. Előtte zárd be a normál CS2-t, és telepítsd a HLAE-t a **Beállítások → Felvétel** részben.

- A **Bemelegítés** az Aim Botzot nyitja meg privát szerveren. Ha még nincs meg, kattints a **Feliratkozás a Workshopon** gombra, várd meg, amíg a Steam letölti, majd válaszd az **Indítás CS2-ben** lehetőséget. A botokat és a fegyvereket a térkép saját gombjaival állíthatod be.
- A **Procedurális térkép** a SCOPE.GG gyakorlópályáját nyitja meg, minden futásnál új szobaelrendezéssel. Előbb iratkozz fel a Workshopon a gombbal, majd a CS2-ben állítsd be a térkép beállításait.
- A **Saját forgatókönyveim** funkcióval ismételhető botos harcokat építhetsz: a botok ott állnak és arra néznek, amerre te megadod. Beállíthatod a fegyvereiket és a viselkedésüket, a saját felszerelésedet, az időkorlátot, valamint az ismétlésszámot vagy az első elért pontszámot.
- A **Utility** a lineup-könyvtáradat és a gyakorló kvízt nyitja meg.

A munkamenetet a **Befejezés** gombbal vagy a CS2-ben az `F3` billentyűvel fejezheted be. A DemoLab felveszi és beolvassa a demót, majd elmenti az eredményt: pontszám, killek, halálok és a rendelkezésre álló aim- és összecsapás-mutatók. A legutóbbi munkamenetek, a legjobb pontszámok és a fejlődés a Tréning oldalon láthatók; nyiss meg egy munkamenetet a részletes eredményekért. A tréninges demók külön maradnak a meccsdemóktól.

**Forgatókönyv készítése:** a **Saját forgatókönyveim → Új forgatókönyv** útvonalon válassz térképet, majd válaszd a **Felvétel a CS2-ben** vagy a 2D szerkesztő lehetőséget. Felvétel közben állj oda, ahol egy botnak állnia kell, célozz arra, amerre néznie kell, és nyomd meg az `F5`-öt; a saját kezdőhelyedet az `F6`-tal rögzítheted. Az `F7` eltávolítja az utolsó botot, az `F8` kipróbálja a kezdőhelyedet, az `F3` pedig befejezi a felvételt, hogy szerkeszthesd és mentsd. Minden botnál rögzül, hogy guggol-e, és milyen fegyver van nála.

A 2D szerkesztőben ugyanezeket a pontokat a radaron is elhelyezheted és módosíthatod. A magasságok a letöltött térképgeometriából vagy a beolvasott meccseidből származnak; ha szükséges, nyisd meg egy meccs **Integrity** fülét, ott letölti a geometriát. Az alkalmazás **100 beépített forgatókönyvet** tartalmaz **10 térképen**; ezek egyenként vagy térkép-mixekben is játszhatók. A beépített forgatókönyvek nem szerkeszthetők és nem törölhetők; a sajátjaidat továbbra is szerkesztheted és törölheted.

A **Megosztás** és az **Importálás** gombokkal `DLS2-` kódként (vagy hosszabb `DLS1-` tartalékként) cserélhetsz forgatókönyveket.

</details>

<details>
<summary><b>Utility</b>: lineupok és megosztási kódok</summary>

<br>

A **Tréning → Utility** oldal azokat a gránát-lineupokat tárolja, amelyeket meg akarsz jegyezni: hova kell állni, hova célozni, hogyan dobni, képekkel és gyakorló kvízzel. A **Megosztás** gombbal egy lineupot (vagy az adott térkép listáját) rövid kódként másolhatsz, például `DLU2-a1b2c3` formában, amelyet Discordba is beilleszthetsz: ilyenkor a lineupok egy kis fájlként a catbox.moe-n vannak, a kód pedig a fájl neve. Ha a catbox nem érhető el, hosszabb `DLU1-` kódot kapsz, amely magában hordozza az adatokat (körülbelül 250 karakter lineuponként). A **Kód beolvasása** megmutatja a tartalmat, mielőtt bármit hozzáadna, és kihagyja azokat a lineupokat, amelyek már megvannak. A lineup-képek biztonsági másolatként a qu.ax-ra kerülnek, és a linkjeik a kóddal együtt utaznak, így importáláskor visszakaphatók a képernyőképek. A megosztáshoz internetkapcsolat kell.

</details>

<details>
<summary><b>Témák</b></summary>

<br>

A **Téma** (a neved alatti menüben, a jobb felső sarokban) megváltoztatja a színeket és a görgetésre mozgó hátteret:

- **Csapatok**: a HLTV ranglista első 15 csapata (Spirit, Vitality, MOUZ, FURIA, Falcons, Aurora, Legacy, G2, FUT, NAVI, PARIVISION, MIBR, BetBoom, Astralis, FaZe), majd a The MongolZ, Liquid, paiN, 3DMAX, Virtus.pro, HEROIC, NiP, Fnatic, ENCE, Cloud9, Eternal Fire, TYLOO. A logó neonfeliratként jelenik meg egy minta fölött.
- **Térképek**: Dust II, Mirage, Inferno, Nuke, Ancient, Anubis, Overpass, Vertigo, Train, Cache, Office, Italy. A térkép képernyőképe csúszik és elmosódik görgetéskor; a CS2-ben található 4–6 nézet közül választhatsz.
- **DemoLab**: a program saját színei finom mintával.
- **Saját**: tetszőleges színek, térképkép vagy a CS2-ben található körülbelül 145 csapatlogó, valamint minta.

A logók és a képernyőképek a helyi CS2-telepítésből származnak (`pak01_dir.vpk`, lásd `src/lib/themeArt.js`), és a `%APPDATA%\cs2-demolab\theme-art` mappában tárolódnak. Semmit nem tölt le hozzá a program.

A felület az ablakhoz igazodik (2560 × 1440-en körülbelül 30%-kal nagyobb, 3840 × 2160-on 80%-kal), és a kártyák kitöltik a plusz helyet. A **Téma → Megjelenítés** részben kézzel is beállíthatod a méretet.

</details>

<details>
<summary><b>Automatikus meccsletöltés</b></summary>

<br>

A **Letöltések** oldal összegyűjti a meccseidet a Steamből, és az új demókat a CS2 `replays` mappájába menti:

1. **Steam Community meccstörténet** (a saját privát Personal Game Data oldalaid). Ez az **egyetlen** hely, ahol a **Scrimmage** és **Rush** replayek is szerepelnek. Kattints egyszer a **Bejelentkezés a Steambe** gombra: a Steam saját bejelentkező ablaka nyílik meg külön ablakban, így a program soha nem látja a jelszavadat. A **Kijelentkezés** törli a bejelentkezést.
2. **A Valve legutóbbi meccseinek listája** a már futó Steam-kliensen keresztül, hasonlóan a CS2 Watch füléhez. Csak akkor működik, ha a CS2 zárva van; az ellenőrzés alatt a Steam körülbelül 5 másodpercig úgy mutatja, hogy CS2-ben játszol.

- Az ellenőrzés 30 percenként történik, vagy azonnal az **Ellenőrzés most** gombbal.
- A már más néven meglévő demókat felismeri (térkép, roundok és játékosok alapján), így nem tölti le őket kétszer.
- Egy törölt vagy áthelyezett demót a program soha nem tölt le újra automatikusan (a **Letöltés újra** gomb továbbra is működik).
- A Valve néhány hét után törli a replayeket, ezért csak a közelmúlt meccseit tudod letölteni.

> A Rush demók nem támogatottak a demóparserben, még akkor sem, ha a Steam listázza őket.

</details>

<details id="demomappak">
<summary><b>Demó mappák</b>: további helyek a demóknak</summary>

<br>

A DemoLab alapból a CS2 saját `replays` mappáját figyeli. Ha más helyen is tartasz demókat (például scrimmeket, community szerveres meccseket vagy régebbi meccseket külső merevlemezen), a **Beállítások → Demó mappák** részben a **Mappa hozzáadása** gombbal adhatsz hozzá további mappákat.

- A program a hozzáadott mappákat is átnézi az új demók után, és amíg a DemoLab fut, az új `.dem` fájlokat is figyeli bennük.
- A beállítás elmentődik, és a program újraindítása után is megmarad.
- A demókat nem a fájlnevük, hanem a tartalmuk alapján azonosítja a program (méret és az első/utolsó 256 KB hash-e), ezért átnevezés, áthelyezés vagy másolás után általában nem kell újraolvasni őket.
- Ha ugyanazt a demót két mappában is megtartod, a lista külön fájlként is mutathatja őket, de a feldolgozott elemzést közösen használják.
- Külső meghajtón lévő mappánál a meghajtónak csatlakozva és elérhetőnek kell lennie, amikor a program be akarja olvasni. Ha futás közben kihúzod és visszadugod, a legbiztosabb újraindítani a DemoLabot.

</details>

<details>
<summary><b>Új meccsek</b>: automatikus feldolgozás</summary>

<br>

Egy új demót – akár a Letöltésekből, a CS2 Watch füléről vagy egy demó mappába másolva érkezik – a program azonnal beolvas és elemez. Windowson egy értesítés is megjelenik, amely összegzi: pontszám, a saját K–D-d, rating és ADR, a klippelhető highlightok és a leggyakoribb halálhibád. Az értesítésre kattintva megnyílik a meccs. Amíg a CS2 fut, ez alacsonyabb prioritással, kevesebb magon történik. A **Beállítások → Új meccsek** részben bármelyik funkció kikapcsolható.

</details>

<a id="hibaelharitas"></a>

## 🧰 Hibaelhárítás

| Probléma                                                             | Megoldás                                                                                                    |
| -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| „A CS2 már normál módban fut”                                        | Zárd be teljesen a CS2-t (a Steamben is ellenőrizd, hogy nem fut), majd kattints újra a **Felvétel** gombra |
| A CS2 megnyílik, de nem vesz fel, vagy CS2-frissítés után összeomlik | Frissítsd a HLAE-t a **Beállítások → Felvétel** részben                                                     |
| Az első klip közvetlenül a CS2 megnyílása után hibás lesz            | Növeld a **CS2 indítási várakozás** értékét a **Beállítások → Haladó időzítés és parancsok** részben        |
| „A HLAE nem készített videofájlt”                                    | Ellenőrizd/telepítsd a felvételi komponenseket a **Beállítások → Felvétel** részben                          |
| A felvétel hosszú szüneteket vág ki a clutchok közben                | Növeld a **Hosszabb szünetek kivágása, mint** értékét a **Beállítások → Highlights** részben (pl. 60 s)     |
| A Steam Community bejelentkezés nem marad meg                        | Nézd meg a `%APPDATA%\cs2-demolab\demolab.log` fájlt                                                        |
| Egy demó nem olvasható                                               | Lehet, hogy olyan játékmódból származik, amelyet a demóparser még nem ismer                                 |

<a id="motor"></a>

## ⚙️ A motor működése

<details>
<summary><b>Hogyan működik a felvétel</b></summary>

<br>

- A CS2 HLAE-n keresztül, ablakban, `-insecure` (nincs VAC-szerver) és `-afxFixNetCon` kapcsolóval indul, és a program a konzolportján keresztül vezérli. A CS2-nek nem kell fókuszban lennie.
- A HLAE `mirv_streams` része közvetlenül a motortól veszi a képkockákat rögzített képsebességgel (alapból 60 fps), és ffmpeg-gel kódolja őket; a `mirv_cmd` a pontos demótickre indítja és állítja le a felvételt.
- A felvétel végén a CS2 **mindig bezáródik**. Soha ne használj HLAE-s vagy `-insecure` CS2-munkamenetet online meccshez.
- A HLAE-nek illeszkednie kell a telepített CS2 verziójához. A DemoLab a `vendor/recording-assets/PIN.json` manifesztben rögzített, ellenőrzőösszeggel védett HLAE-kiadást használja; ha CS2-frissítés után újabb kiadás kell, a maintainer frissíti a manifesztet egy új DemoLab-kiadásban, a felhasználó pedig a **Beállítások → Felvétel** részben frissít.
- A HLAE-t a kezelt `%APPDATA%\cs2-demolab\hlae` mappában keresi és oda telepíti a program; forrásból indítva a projekt `tools\hlae` / `build\hlae` mappái lehetnek fejlesztői fallbackek. Normál felhasználói Tallózás/útvonal-felülírás nincs.

</details>

<details id="integrity-ellenorzes">
<summary><b>Integrity ellenőrzés</b></summary>

<br>

Az Integrity oldal nem bizonyíték, hanem átnézésre érdemes pillanatok gyűjteménye; mindegyik megnyitható a 2D replay-ben vagy a CS2-ben az adott játékos POV-jából. Az „ismeretlen” ellenfél olyan, aki a fal mögött van, a csapatból senki sem látta, a radaron sem jelent meg 2 másodpercig, és csendben van (nem hallatszik lépte vagy lövés a hallótávolságon belül).

- **No-mouse aim**: a nézet ráugrik egy ellenségre, és a játékos lő, miközben a rögzített egérmozgás nem magyarázza az elfordulást.
- **Fal mögötti követés**: a crosshair követ egy ismeretlen, fal mögötti ellenséget.
- **Fal mögé célzás**: milyen gyakran áll a crosshair ismeretlen, fal mögötti ellenségen a lobbyhoz képest.
- **Előre odatartott crosshair**: milyen gyakran van már a crosshair az ismeretlen ellenségen abban a pillanatban, amikor láthatóvá válik.
- **Falon át mért találatok**: találatok fal mögötti ismeretlen ellenségen.

A küszöbértékek 532 játékos-meccs alapján lettek meghatározva; a normál játékosok közül nagyjából minden 70. kap „szokatlan” jelzést. A látótér-számítás minden térkép collision meshét használja a [awpy-data](https://github.com/pnxenopoulos/awpy-data) projektből (47 MB, egyszer letöltve, a rögzített kiadás SHA-256 ellenőrzőösszegével). Enélkül a játék radarja által jelzett láthatóság számít, amely elmarad a gyors peekektől. A smoke-okat és az ajtókat nem veszi figyelembe. Amikor egy meccs Integrity füle először megnyílik, a program végigolvassa az összes ticketet (kevesebb mint egy perc). A csak információt adó csalások (például radarhackek) egyetlen meccsben általában nem mutatkoznak.

</details>

<details>
<summary><b>Minden demót csak egyszer olvasunk be</b></summary>

<br>

A demókat a tartalmuk alapján azonosítja a program (méret, valamint az első és az utolsó 256 KB hash-e), nem a fájlnevük alapján. Ezért az átnevezés, áthelyezés vagy másolás soha nem kényszeríti újraolvasásra a DemoLabot. Az eredmények a `%APPDATA%\cs2-demolab\demo-data` mappában vannak. Ezek nyers tények (killek, sebzés, lövések, gránátok pozícióval), a statisztikák pedig megjelenítéskor számítódnak ki, így az új statisztikák vagy képletváltozások nem igényelnek újraolvasást. A demókat csak akkor olvassa be újra a program, ha egy frissítés megváltoztatja, mit kell kiolvasni belőlük.

A radarképek a CS2 fájljaiból származnak, és a `src/renderer/radar` mappában vannak csomagolva. Miután a Valve megváltoztat egy térképet, regenerálhatod őket a `node scripts/extract-radars.js <Source2Viewer-CLI.exe> <...gamecsgo>` paranccsal (a Source2Viewer `cli-windows-x64.zip` csomagja [a Source2Viewer kiadásai oldaláról](https://github.com/ValveResourceFormat/ValveResourceFormat/releases) tölthető le).

</details>

<details>
<summary><b>A Highlight Studio működése</b></summary>

<br>

A Highlight Studio nem egyszerű videóvágó. A demókból kiolvasott nyers tényekből először közös jelöltlistát készít minden résztvevőnek, majd a kiválasztott stack szerint rangsorolja és jeleníti meg őket. A jelöltek lehetnek egyedi killek vagy összetartozó sorozatok is, így egy roundból több klipjavaslat is származhat.

A feldolgozás rétegei:

```text
.dem fájl
  → egyszeri beolvasás és gyorsítótár
  → nyers játéktények
  → killek és környezeti információk
  → pillanat- és sorozatjelöltek
  → rangsorolt, magyarázható Highlight Studio lista
  → kézzel kiválasztott felvételi sor
  → HLAE/CS2 + ffmpeg
  → helyi klipkönyvtár
```

A jelöltek pontosan tárolják, melyik demóhoz, játékoshoz, roundhoz és időpillanathoz tartoznak. A rangsorolás súlyai és küszöbértékei finomíthatók anélkül, hogy minden demót újra kellene olvasni. A cél nem az, hogy a program eldöntse, mi kerüljön a végső videóba, hanem hogy a manuális átnézés és válogatás lényegesen gyorsabb legyen.

</details>

<details>
<summary><b>Demo parser (rögzített build)</b></summary>

<br>

A DemoLab Windows x64 és Linux x64 NAPI buildet szállít a `vendor/demoparser2/` mappában, a rögzített upstream [LaihoE/demoparser](https://github.com/LaihoE/demoparser) `857808f` commitjából (`vendor/demoparser2/BASE_COMMIT`). Ezek tartalmazzák a legújabb CS2-demójavításokat (köztük a build 14197 `fixed8` encoderét), és a GitHub Actions `windows-latest` és `ubuntu-latest` futtatóin készülnek a `.github/workflows/parser.yml` segítségével; a SHA-256 hash-eiket a `vendor/demoparser2/SHA256SUMS` tartalmazza. A Rush-specifikus parserjavítások kikerültek; a Rush demók nem támogatott parser-célpontok.

A `src/lib/parser.js` betölti a platformhoz illeszkedő mellékelt binárist, és ha az nem tölthető be (például a Visual C++ futtatókörnyezet hiányában), visszaesik az npm-csomagra; a `DEMOLAB_PARSER=npm` a visszaesést kényszeríti ki. Azokat a demókat, amelyeket a parser korábban elutasított, a `BASE_COMMIT` változásakor újra próbálja. A `Parser` workflow ellenőrzi az upstream commitot, a rögzített Rust `1.100.1` verzióval épít, összeállítja az addont, és feljegyzi a SHA-256 hash-ét; a mellékelt binárisok és az ellenőrzőösszeg frissítéséhez töltsd le a workflow artifactjait.

</details>

<details>
<summary><b>Frissítések és kiadások</b></summary>

<br>

A legfrissebb kiadás a [k0valik/demo_lab Releases](https://github.com/k0valik/demo_lab/releases/latest) oldalon érhető el; az első kiadás a **v1.0.0**. A telepített DemoLab induláskor és 6 óránként új [GitHub-kiadást](https://github.com/k0valik/demo_lab/releases) keres, letölti a háttérben (a GitHub SHA-256 hash-ével ellenőrizve), és egy **Frissítés** gombot jelenít meg a felső sávban; erre kattintva újraindul a frissített verzióval. Egyébként a DemoLab bezárásakor települ. A meccsek, a beállítások, a lineupok és a telepítési mappa megmaradnak. A **Beállítások → Frissítések** részben megtalálod a kiadási megjegyzéseket, az „Ellenőrzés most” gombot és a be- és kikapcsolót. Forrásból futtatva a DemoLab csak jelzi az új kiadásokat (`git pull` a frissítéshez).

Kiadás publikálásához emeld meg a `version` értékét a `package.json` fájlban, commitolj és pusholj a `main` ágra, majd futtasd a `pnpm run release` parancsot. Ez létrehozza és pusholja a `v<version>` taget; a GitHub Actions **Release** workflow Windowson felépíti a telepítőt, ellenőrzi a rögzített binárisokat, attestationnel látja el, és publikálja a GitHub kiadást. Előbb száraz futást is indíthatsz: **Actions → Release → Run workflow**.

</details>

<details>
<summary><b>Projekt felépítése</b></summary>

<br>

```text
src/main.js                         Electron főfolyamat és IPC
src/preload.js                      A felület felé szóló biztonságos API
src/lib/demo.js                     Demó → roundok, játékosok, killek, sebzés, lövések, gránátok
src/lib/store.js                    Tartalom alapú demóazonosítók, gyorsítótár és egyéni nevek
src/lib/stats.js                    Scoreboard, KAST, ≈Rating 2.0, trade-ek, clutchok és párbajok
src/lib/heat.js                     Heatmap pontok játékosonként (vagy mindenkihez), gránátok dobáshellyel
src/lib/profile.js                  Meccsenkénti összegzés az Áttekintéshez és a Térképekhez
src/lib/rounds.js                   Pénz, felszerelés és calloutok roundonként; pozíciók és gránátok killenként
src/lib/deaths.js                   Halál-elemzés és címkék
src/lib/aim.js / weapons.js         Aim-, fegyver- és találati statisztikák
src/lib/highlightCandidates.js      Pillanat- és sorozatjelöltek
src/lib/highlightAnalysis.js        Közös jelöltlista és stack szerinti rangsorolás
src/lib/highlightRanking.js         Magyarázható pontozás és küszöbértékek
src/lib/highlightSnapshots.js       Nyers játékosállapot a killtickekben
src/lib/matchStacks.js              Meccsenként mentett stackek
src/lib/integrity.js                Aim- és láthatósági anomáliák játékosonként
src/lib/geometry.js / sight.js      Térkép collision mesh (awpy-data) és látótér-számítás
src/lib/parser.js                   A mellékelt demóparser betöltése
src/lib/hlae.js                     HLAE fájlok/verzió/CS2 processzek helyi segédei
src/lib/recordingAssetPins.js       Ellenőrzött HLAE/FFmpeg manifeszt betöltése és célfordítása
src/lib/ffmpeg.js                   Mux, összefűzés, montázs, miniatűrök
src/lib/matches.js / gcWorker.js    Meccsletöltés (Valve és Steam Community)
src/lib/training.js                 HLAE-s tréningmunkamenetek és forgatókönyv-felvétel
src/lib/drills.js / scenarios.js    Gyakorlatok, forgatókönyvek és megosztási kódok
src/lib/botBrains.js                Botviselkedés gyakorlatokhoz és forgatókönyvekhez
src/lib/drillStats.js               Tréningdemók elemzése és pontozása
src/lib/track.js                    2D replay-hez mintavételezett játékospozíciók
src/lib/utility.js / lineupImages.js Utility lineupok, megosztási kódok, képek mentése
src/lib/inventory.js / investments.js Inventory, árazás és befektetések
src/lib/gallery.js                  Közzétett highlights-oldalak és klipfeltöltések
src/lib/steam.js / steamClient.js   Steam, CS2 és a bejelentkezett fiók felismerése
src/lib/updater.js                  DemoLab-frissítések a GitHub kiadásaiból
src/renderer/                       Felület (radar/: beépített radarképek és koordináták)
scripts/extract-radars.js           Radarképek újragenerálása CS2-telepítésből
scripts/dist.js                     Telepítő készítése (pnpm run dist)
scripts/release.js                  Kiadás tagelése (pnpm run release → Release workflow)
scripts/screenshots.js              Képernyőképes ellenőrzés Linuxon
```

</details>

---

<sub>_Nyílt forráskódú megjegyzés: ez a projekt a [Ze-Chr0ME/demo_lab](https://github.com/Ze-Chr0ME/demo_lab) különálló, teljesen leválasztott forkja (hard detached fork). Nem követi az upstream kiadásokat, és nem nyújt upstream támogatást vagy kompatibilitást; a forkot [k0valik](https://github.com/k0valik) tartja karban._</sub>
