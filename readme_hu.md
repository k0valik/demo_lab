<p align="center">
  <img src="build/icon.png" width="96" alt="DemoLab logo">
</p>

<h1 align="center">CS2 DemoLab</h1>

<p align="center">
  <b>Statisztikák, 2D replay-k, edzések, utility line-ok és highlight klipek a CS2 demóidból.</b>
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
  <a href="#klipkeszites">Klipkészítés</a> ·
  <a href="#hibaelharitas">Hibaelhárítás</a> ·
  <a href="#motor">A program motorjában</a>
</p>

**English version: [README.md](README.md).**

<p align="center">
  <img src="docs/screenshots/overview.jpg" alt="DemoLab áttekintő oldal" width="100%">
</p>

A DemoLab minden demót egyszer olvas be, majd statisztikai áttekintőt, meccsrészleteket,
heatmap-eket és 2D replay-t készít belőlük. A legjobb pillanatait — multikill, clutch,
noscope, wallbang és hasonlók — felismeri, és a kiválasztott részeket
[HLAE](https://www.advancedfx.org/) segítségével klipként felveszi, miközben te közben
használhatod a gépedet. Az elemzés a gépeden fut, előfizetés nélkül.

A felület **angol és magyar** nyelvű. Első induláskor a rendszer nyelvét követi, később
a Beállításokban vagy a felső sáv **EN/HU** gombjával válthatsz. A klip, lineup-kép vagy
rövid kód megosztásával online tárhelyet használ; a demóelemzés maga helyben marad.

**[Dust II 3D replay](replay/README.md)** különálló Rust megjelenítő. A
`Start 3D Replay.bat` indítja el, vagy egy Dust II demót rá is ejthetsz. A textúrákat és
a beépített világítást a helyi CS2 telepítésből olvassa, és CS2 vagy Electron nélkül
játszik vissza a meccset.

<a id="fontos"></a>

## Fontos tudnivalók az első használat előtt

### 1. A demók nem csak a CS2 mappájából jöhetnek

A **Beállítások → Demó mappák** részben a **Mappa hozzáadása** gombbal bármennyi további
mappát megadhatsz. Például egy külső merevlemezre tett, régebbi demókat tartalmazó mappát is.

- A CS2 saját `replays` mappáját a program mindig megkeresi.
- A hozzáadott mappák szintén beolvasásra kerülnek, és új `.dem` fájlokért is figyeli őket.
- A beállítás mentődik, újraindítás után is megmarad.
- A demót a tartalma azonosítja, nem a fájl neve vagy helye. Áthelyezés, átnevezés vagy
  másolás után ezért általában nem kell újraolvasnia.
- Ha ugyanazt a demót két mappában is eltárolod, a lista két külön fájlként is
  megjelenítheti, de a már elkészült elemzést megosztja.

Külső meghajzónál a meghajzónak csatlakozva és elérhetőnek kell lennie a beolvasáskor.
Ha használat közben kihúztad és visszadugod, a legbiztosabb újraindítani a DemoLabot.

### 2. A Highlight Studio a csapatod fraghíréhez készült

A **Highlights** oldal nem csak a saját killjeidet gyűjti össze. Minden feldolgozott
meccshez létrejön egy közös jelöltlista az összes résztvevő számára.

Minden meccsnál külön kiválaszthatod, hogy melyik stack játszott. A program elmenti ezt
a választást ahhoz a meccshoz, és a **Javasolt stack** gomb a többi meccsed alapján
javasolhat partyt. A stack szerint szűrhető a lista, de a végleges döntést
mindig te hozod: **semmi nem kerül felvételre automatikusan**.

A stúdióban:

- meccsek és pályák között navigálhatsz;
- szűrhetsz fegyverre, oldalra, killtípusra és csillagértékelésre;
- láthatod a játékost, kört, fegyvert, áldozatot, tageket és a jelölés indoklását;
- több játékos klipjét is egyetlen felvételi sorba teheted;
- a kész klipek visszakerülnek a helyi **Klipek** könyvtárba.

A Highlight Studio célja, hogy ne kelljen minden demót végigböngészned: először a
jelölteket nézed meg, kiválasztod a jókat, és csak azokat veszed fel.

### 3. HLAE miatt kerül a CS2-be, és mit érdemes tudni róla

A felvételhez a DemoLab letölti és elindítja a **HLAE**-t, amely a CS2-be injektál.
Ennek köszönhetően nem asztali képerősítővel rögzít, hanem közvetlenül a játékmotorból
vesz fel képeket és hangot.

A biztonsági viselkedés:

- A felvétel előtt külön megerősítő ablak figyelmeztet a HLAE használatára.
- A CS2 egy **`-insecure`** munkamenetben indul, amely nem csatlakozhat VAC-védett
  szerverekhez. Ebből a munkamenetből **soha ne menj online meccsre**.
- A felvétel nem igazi headless mód: megnyílik egy CS2 ablak, de nem kell ráklikkelned,
  fedheted más ablakkal, vagy minimalizálhatod.
- A klipfelvétel végén a program **mindig bezárja a CS2-t**, sikeres művelet,
  hibás művelet és lemondás esetén is. Ha a rendszer vagy a program összeomlik, ez a
  takarítás nem garantált.
- A külön **Megtekintés CS2-ben** funkció viszont nyitva hagyhatja a HLAE-munkamenetet. Ezt
  érdemes használat után bezárni, és soha ne online játékra használni.

A HLAE injektálása miatt egyes vírusirtók tévesen karantánba helyezhetik. Ilyenkor a
`%APPDATA%\cs2-demolab\hlae` mappát kell visszaállítani vagy kizárni a vírusirtóban.
A HLAE verziójának egyeznie kell a telepített CS2 verziójával.

### 4. Alapértelmezett felvételi beállítások

| Beállítás   | Alapérték                      | Hol módosítható                      |
| ----------- | ------------------------------ | ------------------------------------ |
| Felbontás   | **1920 × 1080**                | Beállítások → Felvétel → Felbontás   |
| Képsebesség | **60 fps**                     | Beállítások → Felvétel → Képsebesség |
| Videó kodek | H.264                          | Automatikusan a hardver alapján      |
| Hang        | AAC, 192 kbps, 48 kHz, sztereó | A program kezeli                     |
| Kimenet     | `Videos\CS2 Clips`             | Beállítások → Kimenet                |

A felbontás választható **720p, 1080p és 1440p** érték között, a képsebesség
**30, 60 és 120 fps** között. Az alapértelmezett 1080p60 mindennapi kliphez megfelelő.
Magasabb minőséghez 1440p60, lassításnál 1440p120 is beállítható, de a gépednek ezt
probléma nélkül teljesítenie.

A felvétel előtti **Videó méret** ablak a kész felvétel további méretének vagy minőségének
beállítására szolgál. Ha ott kisebb felbontást vagy képsebességet választasz, az
csak csökkenti az eredeti felvételt — nem tud új részletet létrehozni.

<a id="gyors"></a>

## Gyors munkafolyamat

1. Töltsd le a meccseidet CS2-ben (**Watch → Your Matches**), vagy használd a
   **Letöltések** oldalt. Ha más mappában tárolsz demókat, add hozzá a **Demó mappák** részben.
2. Várd meg, amíg a DemoLab beolvassa és elemzi a demókat.
3. Nyisd meg a **Highlights** oldalt, válassz meccset és stacket, majd nézd át a jelölteket.
4. Tedd a jó pillanatokat a felvételi sorba, vagy nyiss meg egy meccset, és használd a
   **Highlights & klipek** fület.
5. **Zárd be a CS2-t**, majd indítsd el a felvételt. A CS2 újra megnyílik HLAE-n
   keresztül, a demó a háttérben lejátszódik, a program pedig felveszi a kiválasztott részeket.
6. A klipek a **Klipek** oldalon és a `Videos\CS2 Clips` mappában találhatók. A
   **Montázs készítése** gombbal összefűzheted őket.

<a id="funkciok"></a>

## ✨ Funkciók

| Funkció                    | Mit ad                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 📊 **Áttekintés**          | Testreszabható panel ≈ HLTV 2.0 ratinggel, hisztogramokkal, formával, nyitóduellel, clutchekkel, pályákkal, fegyverekkel és csapattársakkal |
| 🧾 **Meccsoldalak**        | Szűrhető meccslista; scoreboard, duel, economy, deaths, aim, weapons, heatmap, 2D replay és integrity ellenőrzés                            |
| 🎥 **2D replay**           | Minden kör játékosokkal, nézetiránnyal, utilityval, bombával és killfeed-del                                                                |
| 🗺️ **Térképek**            | Nagyítható heatmap-ek az adott pályán játszott összes meccsedről                                                                            |
| 💀 **Death review**        | Minden halálért felelős tényezők: egyedül haltál meg, nem lettél trade-elve, nem használtál gránátot…                                       |
| ⚖️ **Összehasonlítás**     | Önmagad bármely demóbeli játékossal, vagy a lobbyk mediánjával összehasonlítva                                                              |
| 📈 **Befektetések**        | Mennyit fizettél a skinjeidért, és mennyit érnek most az eladási díj levonása után; Steam Market és CS2 store import                        |
| 💰 **Inventory**           | Steam Market vagy Skinport árak a saját pénznemedben, float, pattern, matrica, trade-lock, storage unit és érték előzmények                 |
| 🎯 **Tréning**             | 100 beépített scenarió 10 pályán, saját botmeccsek, Aim Botz warm-up, procedurális pálya és munkamenet-eredmények                           |
| 💨 **Utility**             | A grenade line-jaid a Tréning alatt, gyakorló kvízzel és képes megosztási kódokkal                                                          |
| ⭐ **Highlights**          | Highlight Studio: minden feldolgozott meccs, pályaképek, stackválasztás, szűrők és felvételi sor                                            |
| 🎬 **Klipek és montázsok** | Háttérben felvétel, célméret választás, montázs és megosztható highlights oldal                                                             |
| 📥 **Letöltések**          | Steam-meccsek, beleértve a Scrimmage demókat, Steam Community és Valve forrásból                                                            |
| 🎨 **Themes**              | Csapatlogók és pályaháttérek a saját CS2 telepítésedből                                                                                     |

## 📸 Képernyőképek

A képernyőképek az asztali felületről készültek. A jobb felső játékoskártya menüjében a
**Theme**, a **Beállítások** és a **Testreszabás** található. A lineup-könyvtár a
**Tréning → Utility** alatt van.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/match.jpg" alt="Meccs scoreboard"><p align="center"><b>Meccsoldal</b> körtörténettel</p></td>
    <td width="50%"><img src="docs/screenshots/replay.jpg" alt="2D replay"><p align="center"><b>2D replay</b> minden körről</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/maps.jpg" alt="Pálya heatmap"><p align="center"><b>Térképek</b>: heatmap az összes meccsedről</p></td>
    <td width="50%"><img src="docs/screenshots/deaths.jpg" alt="Halál elemzés"><p align="center"><b>Death review</b>: mi okozza a halálodat</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/clips.jpg" alt="Highlights böngésző szűrőkkel és felvételi sorral"><p align="center"><b>Highlights</b>: jelöltek böngészése és sorba állítása</p></td>
    <td width="50%"><img src="docs/screenshots/utility.jpg" alt="Utility lineup könyvtár"><p align="center"><b>Tréning → Utility</b>: lineup könyvtár</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/training.jpg" alt="Tréning központ"><p align="center"><b>Tréning</b>: scenariók, warm-up és eredmények</p></td>
    <td width="50%"><img src="docs/screenshots/aim.jpg" alt="Aim statisztikák"><p align="center"><b>Aim</b>: fegyverstatisztika és találati eloszlás</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/investments.jpg" alt="Befizetett és jelenlegi érték"><p align="center"><b>Befektetések</b>: befizetett érték, jelenlegi ár, profit</p></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/themes.jpg" alt="Csapattémák"><p align="center"><b>Csapattémák</b>: neon logók</p></td>
    <td width="50%"><img src="docs/screenshots/theme-map.jpg" alt="Pályatéma"><p align="center"><b>Pályatémák</b>: görgetésre mozgó háttér</p></td>
  </tr>
</table>

<a id="telepites"></a>

## 🚀 Telepítés

### Telepítővel — ajánlott

1. A k0valik kiadásai a [k0valik/demo_lab Releases oldalon](https://github.com/k0valik/demo_lab/releases)
   jelennek meg. Ha még nincs ott telepítő, a forrásból történő indítás alább ismertetve van.
   A Windows telepítő csak a felhasználód számára telepít, rendszergazdai jog nélkül, és
   tartalmazza az ffmpeg-et.
2. A **játékoskártya → Beállítások → Felvétel** részben kattints a
   **Frissítések keresése → HLAE telepítése** gombra.
3. A felső sáv állapotpontjainak fölé visszelve ellenőrizd a **CS2**, az **ffmpeg** és a
   **Recorder** (HLAE) állapotát. A CS2 sárga lehet, ha telepítve van, de zárva; az ffmpeg
   és a Recorder zöldnek kell lennie.

> [!NOTE]
> A **Steam**, a **CS2** és a [Visual C++ Redistributable x64](https://aka.ms/vs/17/release/vc_redist.x64.exe)
> is szükséges. A Steam-játékok általában már telepítik a Visual C++ futtatót.

> [!TIP]
> A HLAE injektálása miatt egyes vírusirtók karantánba tehetik. Ilyenkor állítsd vissza,
> vagy adj kizárást a `%APPDATA%\cs2-demolab\hlae` mappának.

### Forrásból

<details>
<summary>Követelmények és lépések</summary>

Szükséges:

- **Windows 10/11 (64-bit)**, **Steam** és **CS2**. Indítsd el egyszer a CS2-t, hogy létrejöjjenek a mappái.
- **[Node.js](https://nodejs.org) 22.12+** (LTS) és **pnpm** (`corepack enable`, vagy a
  [pnpm telepítési oldala](https://pnpm.io/installation)).
- **ffmpeg**, például a [gyan.dev essentials build](https://www.gyan.dev/ffmpeg/builds/),
  vagy `winget install Gyan.FFmpeg`. A DemoLab a `PATH`-ot, a `C:\ffmpeg\bin`-t és a
  `C:\ffmpeg` mappát nézi. Más helyen állítsd be a **Beállítások → Kimenet → ffmpeg** alatt.
- A [Visual C++ Redistributable x64](https://aka.ms/vs/17/release/vc_redist.x64.exe),
  amelyet a demóparser használ.

Lépések:

1. Kattints duplán a **`Start DemoLab.bat`** fájlra. Az első indulás `pnpm install`-t
   futtat, és letölti az Electront; ez eltarthat néhány percet. Vagy futtasd kézzel a
   `pnpm install`, majd a `pnpm start` parancsot.
2. Telepítsd a HLAE-t a **Beállítások → Felvétel** részben, a fenti útmutató szerint.

Saját Windows telepítő készítéséhez: `pnpm run dist`. A program ellenőrzi és kicsomagolja
a rögzített FFmpeg archívumot a `vendor/ffmpeg` mappából (SHA-256 ellenőrzéssel; lásd
`vendor/ffmpeg/PIN.json`), és a `dist\` mappába írja a telepítőt. Az `electron-builder`
verziója szintén rögzített a `devDependencies`ben.

**Linuxos ellenőrző build:** `pnpm install`, majd `pnpm start` (vagy `pnpm run dist`
AppImage-hez, illetve `pnpm run dist -- --dir` a `dist/linux-unpacked` mappához). Linuxon
a program felismeri a natív, Flatpak és Snap Steam/CS2 telepítéseket, vagy beállíthatod a
**Beállítások → Counter-Strike 2 → CS2 mappa** mezőt. A demóbeolvasás, elemzés, 2D replay,
Highlights, klipkönyvtár, montázs és Steam Community letöltés használható. A HLAE-felvétel,
a Valve GC meccslista, a 3D megjelenítő, az önfrissítés és a Steam storage unit csak
Windowson érhető el.

**Képernyőképes ellenőrzés Linuxon:** a `pnpm run screenshots` felépíti a
`dist/linux-unpacked` verziót, fej nélkül elindítja a `demos/` mappa ellenében, és a
a verziókezelésből kizárt `screenshots/<timestamp>/` mappába menti a képeket, a `manifest.json`-t és a
naplókat. A `--no-build` újrahasználja a jelenlegi buildet, a `--pages overview,highlights,settings`
kiválaszt oldalakat, a `--size 1920x1080` (vagy `2560x1440` / `1100x680`) méretet állít be,
a `--fresh` pedig törli a mentett alkalmazásadatok gyorsítótárát.

</details>

> [!NOTE]
> A DemoLab korábban **CS2 ClipMaker** néven futott. Első induláskor a
> `%APPDATA%\cs2-clipmaker` mappát `%APPDATA%\cs2-demolab` névre nevezi át, így a feldolgozott
> demók, beállítások, HLAE, Steam-bejelentkezés és lineup-ek megmaradnak.

<a id="klipkeszites"></a>

## 🎬 Klipkészítés

1. Töltsd le a meccseidet CS2-ben (**Watch → Your Matches**), vagy a **Letöltések**
   oldalról. A DemoLab automatikusan megjeleníti őket.
2. **Zárd be a CS2-t.** A felvételhez saját, HLAE-n keresztül indított CS2 munkamenet kell.
3. Nyisd meg a **Highlights** oldalt, böngészd át a feldolgozott meccseket, szűrj, és
   add a sorhoz a kívánt pillanatokat. Egy meccs **Highlights & klipek** fülében a
   legalább 2 csillagos jelöltek alapértelmezetten be vannak jelölve.
4. Vidd végre a sort, vagy kattints a meccs **Felvétel** gombjára. Válaszd a
   **Legjobb minőség** opciót, vagy adj meg célméretet MB-ban.
   A CS2 megnyílik, és visszajátssza a demót. **Közben használhatod a gépedet**: fedheted
   vagy minimalizálhatod a CS2-t, bár minimalizálva lassabban renderel. Ha kész, bezárja magát.
5. A klipek a **Klipek** oldalon és a `Videos\CS2 Clips` mappában találhatók. Kattints
   egymás után rájuk, majd a **Montázs készítése** gombra.

A **Klipek** oldal **My highlights page** funkcióval közzéteheted a kiválasztott klipeket,
kijelölhetsz egy kiemelt klipet, és egy linket másolhatsz ki a barátaidnak. A közzétett
klipjeket és képeket a qu.ax tárolja, a rövid oldallinkekhez a catbox.moe szolgál. Az oldal
böngészőben nyílik, az egyes kliplinkek pedig Discordban is megoszthatók.

## 🔎 Mi található a programban

<details>
<summary><b>Áttekintés</b>: a saját dashboardod</summary>

<br>

- **Bal oldal:** ≈ HLTV 2.0 ratinged a bontásával (győzelmi arány, K/D, ADR, KAST, HS%),
  és az utolsó 10 eredményed.
- **Jobb oldal:** tizenkét statisztikai kártya (K/D, ADR, KAST, HS%, kill/halál körönként,
  nyitóduel, multikill körök, reakcióidő, sebzési idő, utility sebzés, villantott ellenfelek).
  Minden kártyán hisztogram látható: a szaggatott vonal a teljes kijelölését, a teljes
  az utolsó 10 meccsedet jelöli. A fő szám zöld egy tipikus játékos referenciaszint felett,
  fehér a közelében, piros alatta; halál és időmérésnél az alacsonyabb érték a jobb.
- **Lentebb:** meccsenkénti rating, utolsó meccsek, clutch-ek (1v1…1v5), nyitóduellek,
  oldalankénti körgyőzelmek és multikill-ek. Pályákat, fegyvereket, csapattársakat és
  további modulokat a **Testreszabás** menüben adhatsz hozzá.
- Szűrés módra (5v5, Wingman), pályára és időszakra. Egy eredményre vagy hisztigrampontra
  kattintva megnyílik a meccs.
- A **Testreszabás** szerkesztőben áthúzhatod a szekciókat, modulokat és statisztikákat.
  A szem elrejt egy elemet, a rejtett tartalom a **Hidden** tálcában vár. A szekciók és
  modulok szélei is átméretezhetők. A **Mentés** a beállítást minden játékos áttekintőjére
  elmenti, a **Mégsem** eldobja, az **Alapértelmezés** visszaállítja.

A **Összehasonlítás** oldal bármely demóbeli játékossal összevet, vagy a **saját lobbyid** mediánjával
használható. Minden statisztika megmutatja, hány lobbybeli játékos-meccset előz meg. A
**Csak közös meccsek** két játékost ugyanazon meccsek alapján hasonlít össze.

</details>

<details>
<summary><b>Meccsoldalak</b>: scoreboard, duel, economy, heatmap, replay, integrity</summary>

<br>

A kereső melletti tölcsérrel szűrhetsz eredményre, pályára, módra, időszakra, ratingre,
highlightsre és forrásra. Egy meccsben a következő fülek találhatók:

| Fül                     | Mit mutat                                                                                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Scoreboard**          | K/D/A, ADR, HS%, KAST és ≈ HLTV Rating 2.0 minden játékosnak. A **Részletes** nézet nyitókill/halál, multikill, clutch, trade, utility sebzés és flash assist adatokat ad |
| **Párbajok**            | Ki ölte meg kit, minden killre vagy csak a körök nyitódueljére szűrve                                                                                                     |
| **Economy**             | Pénz, felszerelés és buy típus körönként, mindkét csapatnak                                                                                                               |
| **Halálozások**         | A halálaid a death review tagekkel, gyilkos, fegyver és callout információval                                                                                             |
| **Aim**                 | Reakcióidő, sebzési idő és crosshair placement a mérhető összecsapásokból                                                                                                 |
| **Fegyverek**           | Kill, sebzés, accuracy, headshot és találati hely fegyverenként                                                                                                           |
| **Heatmap**             | Kill, halál, lövés, sebzés és gránát oldalanként; ebből a meccsből vagy az adott pálya összes meccséből                                                                   |
| **2D Replay**           | Játékosok, nézetirány, élet, fegyver, smoke, fire, flash, HE, bomba és killfeed. `Space` szünet/lejátszás · `←/→` 5 mp · `↑/↓` kör                                        |
| **Integrity**           | Gyanús pillanatok játékosonként, a mögötte lévő eseményekkel                                                                                                              |
| **Highlights & klipek** | A felvehető pillanatok                                                                                                                                                    |

A rating a közösségi HLTV 2.0 rekonstrukcióját használja; általában kb. ±0.02 különbséggel
a HLTV számához képest. Kattints egy oszlopra a rendezéshez, vagy egy játékosra, hogy abból
a nézőpontból nézd meg a meccset. Dupla kattintással vagy a ceruzával át is nevezheted a
meccset a DemoLabban; a fájl neve változatlan marad.

</details>

<details>
<summary><b>Térképek</b> és <b>Aim</b></summary>

<br>

A **Térképek** oldal felsorolja az összes pályát, amelyről van demód, és megmutatja az
eredményedet. Egy pályán belül minden meccs egy radaron látható: kill, halál, lövás,
sebzés és gránát, **neked** vagy **mindenkinek**, oldalanként. A **Pontok** nézet minden
pozíciót mutat, az **Dobásvonalak** összeköti a gránátot a dobás helyével.

Az **Aim** oldal a meccs **Fegyverek** fülének több meccses összesítése: kill, HS%,
sebzés, accuracy, killtípus és testrégió fegyverenként. Szűrés módra, pályára, időszakra,
oldalra és fegyvertípusra.

A radarok az egérgörgővel nagyíthatók, húzhatók, dupla kattintással vagy a ⤢ gombbal
visszaállíthatók.

</details>

<details id="halal-elemzes">
<summary><b>Halálozások elemzése</b>: mit jelent egy-egy tag</summary>

<br>

A meccs **Halálozások** fülében szűrhetsz a tagekre. Minden halál megnyitható a 2D
replay-ben, vagy CS2-ben a halál pillanatában megállítva.

| Tag                                                                                              | Jelentése                                                                                                   |
| ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| **Egyedül haltál meg**                                                                           | Nem lettél trade-elve, és 1100 egységen belül nem élt élő csapattárs, aki trade-olhatott volna              |
| **Nem lettél trade-elve**                                                                        | Volt közel csapattárs, de senki sem ölte meg a gyilkost 5 másodperc alatt                                   |
| **Nem használtál gránátot**                                                                      | Gránátot a kezedben tartva haltál meg                                                                       |
| **Utility nélküli entry**                                                                        | T-oldali kör első halála, anélkül hogy csapatgránát esett volna a harc közelében                            |
| **Kiszúrtak**                                                                                    | A gyilkos akkor került elő, amikor a crosshair legalább 15°-kal elállt a fejétől, ő lőtt elsőként és megölt |
| **Alacsony élettel harcoltál** · **Vakón haltál meg** · **Csapattárs villantott** · **Kör után** | Ahogy a nevük mutatja; a kör utáni eset egy megmentett fegyver elvesztése                                   |

Leíró tagek: **Túl lassú voltál**, **Crossfire**, **Nem láttad**, **Előbb lőtt, de elvesztedted**
és **Nyitóhalál**.

</details>

<details>
<summary><b>Tréning</b>: warm-up, scenariók és eredmények</summary>

<br>

A **Tréning** oldal négy gyakorlási módot kínál: **Utility**, **Saját scenariók**,
**Warm-up** és **Procedurális pálya**. Előtte zárd be a normál CS2 munkameneted, és telepítsd
a HLAE-t a **Beállítások → Felvétel** részben.

- A **Warm-up** Aim Botzot nyit személyes szerveren. Ha nincs telepítve, kattints a
  **Feliratkozás a Workshophoz** gombra, várd meg a Steam letöltését, majd indítsd CS2-ben.
- A **Procedurális pálya** a SCOPE.GG edzőpályáját nyitja, minden alkalommal más
  szobaelrendezéssel.
- A **Saját scenariók** ismételhető botharcokat tesz lehetővé: te választod a helyeket,
  szögeket, fegyvereket, viselkedést, timer és ismétlésszámot.
- Az **Utility** a lineup-könyvtárat és gyakorló kvízt nyitja.

A munkamenetet **Befejezés** gombbal vagy CS2-ben `F3`-mal fejezheted be. A DemoLab
felveszi és beolvassa a demót, majd elmenti az eredményt: pontszám, kill, halál és az
elérhető aim/engagement adatok. A legutóbbi munkamenetek, legjobb pontszámok és fejlődés
a Tréning oldalon láthatók. Az edződemók külön maradnak a meccsdemóktól.

</details>

<details>
<summary><b>Utility</b>: lineup-ok és megosztási kódok</summary>

<br>

A **Tréning → Utility** oldal a megjegyzendő grenade line-okat tárolja: hova állni, hová
célozni, hogyan dobni, képekkel és gyakorló kvízzel. A **Megosztás** rövid kódot másol,
például `DLU2-a1b2c3`, amelyet Discordra is beilleszthetsz. A line-ok egy kis fájl a
catbox.moe szolgáltatásán, a kód a fájl neve. Ha a catbox nem elérhető, hosszabb `DLU1-`
kód kapod, amely magában hordozza az adatokat. A **Importálás** megmutatja a tartalmat,
mielőtt bármit hozzáadna, és kihagyja a már meglévő lineup-okat. A megosztáshoz internet kell.

</details>

<details>
<summary><b>Themes</b></summary>

<br>

A név mellemenü **Theme** része változtatja a színeket és a görgetésre mozgó hátteret:

- **Teams**: csapatlogó, neon mintával.
- **Térképek**: Dust II, Mirage, Inferno, Nuke, Ancient, Anubis, Overpass, Vertigo, Train,
  Cache, Office és Italy; a CS2-ben elérhető különböző szögekből.
- **DemoLab**: a program saját színei és finom mintája.
- **Saját**: tetszőleges színek, pályakép vagy a CS2-ben található csapatlogó.

A logók és képernyőképek a helyi CS2 telepítésből olvasódnak, és a
`%APPDATA%\cs2-demolab\theme-art` mappában cache-elődnek. Nem töltődnek le hozzájuk
külső adatok. A **Theme → Megjelenítés** részben kézzel is beállítható a felület mérete.

</details>

<details>
<summary><b>Automatikus meccsletöltés</b></summary>

<br>

A **Letöltések** oldal a Steamről gyűjti a meccseidet, és az új demókat a CS2 `replays`
mappájába menti:

1. **Steam Community meccselőzmények** a saját privát Personal Game Data oldalaidon.
   Itt találhatók a **Scrimmage** demók is. A **Steam-bejelentkezés** egyszeri
   megnyitásával a Steam saját bejelentkezőablaka nyílik; a DemoLab nem látja a jelszavadat.
2. **Valve legutóbbi meccslistája** a már futó Steam kliensen keresztül, hasonlóan a CS2
   Watch füléhez. Csak akkor működik, ha a CS2 zárva van.

Az ellenőrzés 30 percenként vagy a **Most ellenőrzöm** gombbal történik. A már más néven
meglévő demókat felismeri, és nem tölti le őket újra. A Valve néhány hét után törli a
replay-ket, ezért csak a közelmúlt meccseit tudod letölteni.

> A Rush demók jelenleg nem támogatottak a demóparser oldalon, még ha a Steam-forrás
> listázza is őket.

</details>

<details>
<summary><b>Új meccsek</b>: automatikus feldolgozás</summary>

<br>

Egy új demót — letöltésből, CS2 Watchből vagy másolt mappából — a program hamar beolvas
és elemzi. Windows értesítésben összefoglalja a pontszámot, K/D-t, ratinget, ADR-t, a
highlights jelölteket és a leggyakoribb halálhibát. Rákattintva megnyílik a meccs.
A **Beállítások → Új meccsek** részben ezek külön ki-, illetve bekapcsolhatók.

</details>

<a id="hibaelharitas"></a>

## 🧰 Hibaelhárítás

| Probléma                                                             | Megoldás                                                                                       |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| „A CS2 már normál módban fut”                                        | Zárd be teljesen a CS2-t, ellenőrizd a Steamben, hogy nem fut, majd indítsd újra a felvételt   |
| A CS2 megnyílik, de nem vesz fel, vagy CS2-frissítés után összeomlik | Frissítsd a HLAE-t a **Beállítások → Felvétel** részben                                        |
| Az első klip közvetlenül a CS2 indulása után hibás                   | Növeld a **CS2 indulási várakozását** a **Beállítások → Haladó időzítés és parancsok** részben |
| „A HLAE nem készített videofájlt”                                    | Ellenőrizd az ffmpeg elérési útját a **Beállítások → Kimenet** részben                         |
| A Steam Community bejelentkezés nem marad meg                        | Nézd meg a `%APPDATA%\cs2-demolab\demolab.log` fájlt                                           |
| Egy demó nem olvasható                                               | Lehet, hogy a játékmód újabb a parser támogatottnál; a demó újraszűrése sem feltétlenül segít  |

<a id="motor"></a>

## ⚙️ A program motorjában

<details>
<summary><b>Hogyan működik a felvétel</b></summary>

<br>

- A CS2 HLAE-n keresztül, `-insecure` kapcsolóval indul, így nem léphet VAC-védett
  szerverekre. A parancsok a helyi konzolporton keresztül érkeznek, nem kell fókuszálni az ablakot.
- A HLAE `mirv_streams` része közvetlenül a motortól veszi a képeket, rögzített
  képsebességgel — alapértelmezetten 60 fps-mal — és ffmpeg-del kódolja őket.
  A `mirv_cmd` pontos demótick-re indítja és állítja le a felvételt.
- A felvétel végén a CS2 **mindig bezárásra kerül**. A HLAE vagy `-insecure` munkamenetet
  soha ne használd online meccsra.
- A HLAE-nek egyeznie kell a CS2 verziójával. A program rögzített, SHA-256-tal ellenőrzött
  HLAE kiadást használ; CS2-frissítés után szükség lehet új verzióra.
- A HLAE-t először a `%APPDATA%\cs2-demolab\hlae`, majd a projekt `tools\hlae` mappájában
  keresi. A **Tallózás** gommal más mappát is kiválaszthatsz.

</details>

<details>
<summary><b>A demókat egyszer olvassuk be</b></summary>

<br>

A demókat a tartalmuk azonosítja: méretükből és az első és utolsó 256 KB SHA-1 ujjlenyomatából
álló azonosítót számol. Ezért átnevezés, áthelyezés vagy másolás után sem kell újraolvasnia.
Az eredmények a `%APPDATA%\cs2-demolab\demo-data` mappában tárolódnak. A nyers tényeket —
kill, sebzés, lövés, gránát és pozíció — egyszer menti el, a statisztikákat pedig szükség
szerint számolja újra. Ha egy frissítés megváltoztatja, mit kell kiolvasni, akkor újraolvashat
néhány demót.

A radar képek a CS2 fájljaiból származnak, és a `src/renderer/radar` mappában vannak
csomagolva. Pályaváltozás után a `node scripts/extract-radars.js <Source2Viewer-CLI.exe> <...gamecsgo>`
paranccsal regenerálhatók.

</details>

<details>
<summary><b>Highlight Studio a motorjában</b></summary>

<br>

A Highlight Studio nem egyszerű videóvágó. A demókból kiolvasott nyers tényekből külön
jelöltlistát készít minden játékosnak, majd a kiválasztott stackre rendezve mutatja meg.
A jelöltek tartalmazhatnak egyedi killt és összetartozó sorozatot is, így egy körből több
klipjavaslat is származhat.

A feldolgozás rétegei:

```text
.dem fájl
  → egyszeri beolvasás és cache
  → nyers játéktények
  → killjelek és környezeti információk
  → pillanat- és sorozatjelöltek
  → rangsorolt, magyarázható Highlight Studio lista
  → kézzel kiválasztott felvételi sor
  → HLAE/CS2 + ffmpeg
  → helyi klipkönyvtár
```

A jelöltek pontosan tárolják, melyik demóhoz, játékoshoz, körhöz és időpillanathoz tartoznak.
A rangsorolás súlyait és küszöbértékeit lehet finomítani anélkül, hogy minden demót újra
kellene olvasni. A cél nem az, hogy a program döntse el, mi kerüljön a végső filmbe, hanem
hogy a manuális átnézés és kiválasztás lényegesen gyorsabb legyen.

</details>

<details>
<summary><b>Integrity ellenőrzés</b></summary>

<br>

Az Integrity oldal nem bizonyíték, hanem átnézésre érdemes pillanatokat mutat. Minden
jelzés megnyitható a 2D replay-ben vagy CS2-ben az adott játékos szemszögéből.

- **No-mouse aim:** a nézet hirtelen az ellenségre ugrik, és a játékos lő, miközben a
  rögzített egérmozgás nem magyarázza az elforgatást.
- **Fal mögötti követés:** a crosshair egy ismeretlen, fal mögötti ellenséget követ.
- **Fal mögötti célzás:** ahányszor pihen a crosshair ismeretlen, fal mögötti ellenségeken,
  a lobbyhoz képest.
- **Előre célzott megjelenés:** ahányszor van a crosshair az ellenségen már akkor, amikor
  megjelenik.
- **Falon át találatok:** találatok ismeretlen, fal mögötti ellenségeken.

A vonalak és füstök nem minden esetben szerepelnek a láthatósági számításban. A geomében
használt map collision mesh egyszer letöltődik, és ellenőrzött kiadásból származik. Az
információs cheat-ek, például radarhack-ek, egyetlen meccsből gyakran nem láthatók.

</details>

<details>
<summary><b>Demo parser</b></summary>

<br>

A DemoLab Windows x64 és Linux x64 NAPI buildet szállít a `vendor/demoparser2/` mappából,
a rögzített [LaihoE/demoparser](https://github.com/LaihoE/demoparser) alapján. A buildelési
commit és SHA-256 ellenőrző összegek a `vendor/demoparser2/BASE_COMMIT` és
`vendor/demoparser2/SHA256SUMS` fájlokban találhatók. A GitHub Actions `windows-latest` és
`ubuntu-latest` futtatókon építi a binárisokat.

A parser frissítése után a régi, sikertelenül feldolgozott demók újra próbálhatók. Ha a
telepített CS2 új demóformátumot használ, a támogatáshoz frissíteni kell a parser buildjét
is.

</details>

<details>
<summary><b>Frissítések és kiadások</b></summary>

<br>

A telepített DemoLab a k0valik/demo_lab GitHub kiadásait ellenőrzi, és elérhető új
verziót felajánl. A frissítés megőrzi a meccseket, beállításokat, lineup-okat és a
telepítés helyét. Forrásból futó változat esetén a frissítés a projekten belül, például
`git pull`-al történik.

</details>

<details>
<summary><b>Projekt felépítése</b></summary>

<br>

```text
src/main.js                 Electron főfolyamat és IPC
src/lib/demo.js             Demó → körök, játékosok, kill, sebzés, lövés, gránát
src/lib/store.js            Tartalom alapú demóazonosító, cache és egyéni nevek
src/lib/stats.js            Scoreboard, KAST, ≈Rating 2.0, trade, clutch és duel
src/lib/profile.js          Saját meccsösszesítés az Áttekintéshez és Térképekhez
src/lib/deaths.js           Halálozások elemzése és tagek
src/lib/highlightCandidates.js  Pillanat- és sorozatjelöltek
src/lib/highlightAnalysis.js    Közös jelöltpool és stack alapján rangsorolás
src/lib/highlightRanking.js     Magyarázható pontozás és küszöbértékek
src/lib/highlightSnapshots.js   Nyers játékosállapot a killtickekben
src/lib/matchStacks.js      Meccsenkénti mentett stack
src/lib/hlae.js             CS2 indítása HLAE-n keresztül és HLAE-frissítés
src/lib/recorder.js         Demólejátszás és felvétel vezérlése
src/lib/ffmpeg.js           Mux, montázs, miniatűr, méretezés
src/lib/matches.js          Meccsletöltések
src/lib/inventory.js        Inventory, árak és Steam értékesítések
src/lib/gallery.js          Közzétett highlights oldalak és klipfeltöltések
src/lib/steam.js            Steam, CS2 és bejelentkezett fiók felismerése
src/lib/updater.js          DemoLab frissítések a GitHub kiadásokból
src/renderer/              Felület; a radar/ mappa a beépített radar képeket tartalmazza
scripts/extract-radars.js   Radarképek regenerálása CS2 telepítésből
scripts/dist.js             Telepítő/build készítése (pnpm run dist)
scripts/release.js          GitHub Release publikálása (pnpm run release)
```

</details>
