mod actors;
mod anim;
mod demo;
mod glow;
mod grenades;
mod hudinfo;
mod impacts;
mod map;
mod models;
mod render;
mod smoke;
mod sound;
mod surfaces;
mod viewer;
mod world;

use anyhow::{Context, Result};
use demo::Demo;
use eframe::egui::{self, Color32, RichText};
use heatel::locate::{Os, libraries, steam_roots as heatel_steam_roots};
use map::MapDescriptor;
use render::Renderer;
use std::{
    path::{Path, PathBuf},
    sync::{Arc, mpsc},
    time::Instant,
};
use viewer::Viewer;
use world::World;

fn find_cs2_dirs(roots: &[PathBuf], map: &MapDescriptor) -> Vec<PathBuf> {
    let mut seen = Vec::new();
    let mut found = Vec::new();
    for root in roots {
        for library in libraries(root) {
            let key = std::fs::canonicalize(&library).unwrap_or_else(|_| library.clone());
            if seen.contains(&key) {
                continue;
            }
            seen.push(key);
            let dir = library.join("steamapps/common/Counter-Strike Global Offensive/game/csgo");
            if dir.join(map.vpk_path()).is_file() && !found.contains(&dir) {
                found.push(dir)
            }
        }
    }
    found
}

fn steam_library_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(dir) = std::env::var_os("DEMOLAB_STEAM_DIR").filter(|v| !v.is_empty()) {
        roots.push(PathBuf::from(dir))
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    let mut registered = Vec::new();
    if cfg!(windows) {
        for name in ["ProgramFiles(x86)", "ProgramFiles"] {
            if let Some(base) = std::env::var_os(name) {
                registered.push(PathBuf::from(base).join("Steam"))
            }
        }
    }
    roots.extend(heatel_steam_roots(
        Os::current(),
        home.as_deref(),
        &registered,
    ));
    if cfg!(windows) {
        for drive in 'C'..='Z' {
            roots.push(PathBuf::from(format!("{drive}:/SteamLibrary")))
        }
    }
    roots
}

/// Find a game `csgo` folder containing the requested map's VPK (pak01_dir.vpk is
/// checked separately at load time so partial installs can still validate geometry).
fn locate(file: &Path, map: &MapDescriptor) -> Result<PathBuf> {
    let configured = std::env::var_os("CS2_GAME_DIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from);
    let mut candidates = Vec::new();
    if let Some(dir) = &configured {
        candidates.push(dir.clone())
    }
    candidates.extend(file.ancestors().map(Path::to_owned));
    candidates.extend(find_cs2_dirs(&steam_library_roots(), map));
    if let Some(dir) = candidates
        .into_iter()
        .find(|d| d.join(map.vpk_path()).is_file())
    {
        return Ok(dir);
    }
    if let Some(dir) = configured {
        anyhow::bail!(
            "{} was not found in CS2_GAME_DIR {} (map {}). Select the CS2 game/csgo folder containing maps/{}.vpk.",
            map.vpk_path(),
            dir.display(),
            map.name,
            map.name
        );
    }
    anyhow::bail!(
        "Could not find {} for map {}. Select the CS2 game/csgo folder containing maps/{}.vpk or set CS2_GAME_DIR.",
        map.vpk_path(),
        map.name,
        map.name
    )
}

type Load = Result<(
    Demo,
    &'static MapDescriptor,
    Option<(World, viewer::RadarImages)>,
)>;
struct App {
    file: Option<PathBuf>,
    dir: Option<PathBuf>,
    map_override: Option<String>,
    job: Option<mpsc::Receiver<Load>>,
    error: Option<String>,
    renderer: Option<Arc<Renderer>>,
    loaded_map: Option<&'static MapDescriptor>,
    radar: Option<viewer::RadarImages>,
    view: Option<Viewer>,
    benchmark: bool,
    started: Instant,
    /// Tick and player (SteamID64 or name) to open the first demo at, from --tick / --player.
    start: Option<(Option<f32>, Option<String>)>,
}
impl App {
    fn open(&mut self, path: PathBuf, ctx: &egui::Context) {
        if self.job.is_some() {
            return;
        }
        self.file = Some(path.clone());
        self.error = None;
        sound::stop();
        self.view = None;
        self.started = Instant::now();
        let map = match Demo::resolve_map(&path, self.map_override.as_deref()) {
            Ok(map) => map,
            Err(e) => {
                self.error = Some(format!("{e:#}"));
                return;
            }
        };
        let dir = match self
            .dir
            .clone()
            .filter(|d| d.join(map.vpk_path()).is_file())
        {
            Some(dir) => dir,
            None => match locate(&path, map) {
                Ok(dir) => dir,
                Err(e) => {
                    self.error = Some(format!("{e:#}"));
                    return;
                }
            },
        };
        self.dir = Some(dir.clone());
        let need_map = self.renderer.is_none() || self.loaded_map.map(|m| m.name) != Some(map.name);
        let benchmark = self.benchmark;
        let (tx, rx) = mpsc::channel();
        self.job = Some(rx);
        let ctx = ctx.clone();
        std::thread::spawn(move || {
            let load = || -> Load {
                let (d, w) = rayon::join(
                    || {
                        hudinfo::load(path.clone());
                        Demo::load_for(&path, map)
                    },
                    || {
                        if need_map {
                            let world = {
                                sound::init(dir.clone(), benchmark);
                                viewer::init_hud(dir.clone());
                                World::load(&dir, map)
                            }
                            .with_context(|| format!("Reading the local {} map", map.name))?;
                            let radar = viewer::load_radar(&dir, map);
                            Ok::<_, anyhow::Error>(Some((world, radar)))
                        } else {
                            Ok(None)
                        }
                    },
                );
                Ok((d?, map, w?))
            };
            let _ = tx.send(load());
            ctx.request_repaint();
        });
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &egui::Context, frame: &mut eframe::Frame) {
        if let Some(rx) = &self.job {
            let result = match rx.try_recv() {
                Ok(r) => Some(r),
                Err(mpsc::TryRecvError::Disconnected) => {
                    Some(Err(anyhow::anyhow!("The decoder exited unexpectedly")))
                }
                _ => None,
            };
            if let Some(r) = result {
                self.job = None;
                match r.and_then(|(demo, map, world)| {
                    if let Some((w, radar)) = world {
                        self.renderer = Some(Renderer::upload(
                            frame.gl().context("OpenGL is unavailable")?,
                            w,
                        )?);
                        self.loaded_map = Some(map);
                        self.radar = Some(radar);
                    }
                    let radar = self.radar.clone().unwrap_or_default();
                    let mut view = Viewer::new(demo, self.benchmark, map, radar);
                    if let Some(renderer) = &self.renderer {
                        view.prepare_scene(renderer);
                    }
                    if let Some((tick, player)) = self.start.take() {
                        view.start_at(tick, player.as_deref())
                    }
                    ctx.send_viewport_cmd(egui::ViewportCommand::Title(format!(
                        "{}  /  Replay",
                        map.title
                    )));
                    Ok(view)
                }) {
                    Ok(view) => {
                        self.view = Some(view);
                        eprintln!("Ready in {:.2?}", self.started.elapsed())
                    }
                    Err(e) => {
                        eprintln!("{e:#}");
                        self.error = Some(format!("{e:#}"))
                    }
                }
            }
        }
        let mut browse = ctx.input(|i| i.modifiers.command && i.key_pressed(egui::Key::O));
        let mut change_dir = false;
        if let (Some(v), Some(r)) = (&mut self.view, &self.renderer) {
            browse |= v.ui(ctx, r);
        } else {
            egui::CentralPanel::default().show(ctx, |ui| {
                ui.vertical_centered(|ui| {
                    ui.add_space(ui.available_height() * 0.32);
                    ui.label(
                        RichText::new("3D REPLAY")
                            .strong()
                            .size(28.)
                            .color(viewer::ACCENT),
                    );
                    ui.add_space(16.);
                    if self.job.is_some() {
                        ui.spinner();
                        ui.label("Reading match and loading the local map…");
                    } else {
                        if let Some(e) = &self.error {
                            ui.colored_label(Color32::LIGHT_RED, e);
                        }
                        ui.label("Drop a CS2 .dem file here");
                        ui.add_space(12.);
                        browse |= ui.button("  Open demo…  ").clicked();
                        change_dir = ui.link("Choose game/csgo folder").clicked();
                    }
                });
            });
            if self.error.is_some() && self.benchmark {
                ctx.send_viewport_cmd(egui::ViewportCommand::Close)
            }
        }
        if self.job.is_none() {
            if change_dir && let Some(dir) = rfd::FileDialog::new().pick_folder() {
                self.dir = Some(dir);
                self.error = None;
                if let Some(file) = self.file.clone() {
                    self.open(file, ctx)
                }
            }
            let drop = ctx.input(|i| i.raw.dropped_files.first().and_then(|f| f.path.clone()));
            let file = if browse {
                rfd::FileDialog::new()
                    .add_filter("CS2 demo", &["dem"])
                    .pick_file()
            } else {
                drop
            };
            if let Some(file) = file {
                self.open(file, ctx)
            }
        }
    }
}

fn check_map_cli(name: &str, dir: Option<&Path>) -> Result<()> {
    let map = map::descriptor(name)?;
    let dir = match dir {
        Some(dir) => {
            if !dir.join(map.vpk_path()).is_file() {
                anyhow::bail!(
                    "Map package missing: {} (looked in {}). Choose the CS2 game/csgo folder containing maps/{}.vpk.",
                    map.vpk_path(),
                    dir.display(),
                    map.name
                );
            }
            dir.to_path_buf()
        }
        None => find_cs2_dirs(&steam_library_roots(), map)
            .into_iter()
            .next()
            .with_context(|| {
                format!(
                    "Could not find {} in Steam libraries. Pass --csgo <game/csgo>.",
                    map.vpk_path()
                )
            })?,
    };
    let report = World::check(&dir, map)?;
    println!(
        "Map: {} ({}) — {} (present={})",
        report.map,
        map.title,
        dir.join(&report.vpk).display(),
        report.vpk_present
    );
    println!(
        "pak01_dir.vpk: {}",
        if report.pak_present {
            "present"
        } else {
            "missing (geometry-only fallbacks)"
        }
    );
    println!(
        "Geometry: {} vertices, {} indices ({} triangles), {} batches, {} textures ({} skipped models, {} fallback materials)",
        report.vertices,
        report.indices,
        report.triangles,
        report.batches,
        report.textures,
        report.skipped_models,
        report.fallback_materials
    );
    if let Some(file) = &report.cache_file {
        println!(
            "Mesh cache: {} (hit={}, key={:016x}, verified={})",
            file.display(),
            report.cache_hit,
            report.cache_key.unwrap_or(0),
            report.cache_hit || report.cache_roundtrip
        );
    } else {
        println!("Mesh cache: unavailable (no cache directory or map metadata)");
    }
    println!(
        "Entities: {}",
        if report.entities_ok {
            "ok"
        } else {
            "missing (fallback lighting)"
        }
    );
    if report.lightmap_errors.is_empty() {
        println!("Lightmaps: irradiance + direct_light_shadows ok");
    } else {
        println!("Lightmaps: errors: {:?}", report.lightmap_errors);
    }
    match &report.skybox {
        Some(skybox) => println!("Skybox prefab: {} (ok={})", skybox, report.skybox_ok),
        None => println!("Skybox prefab: none referenced (sky cube/procedural fallback)"),
    }
    println!(
        "Sky material: {:?} (cube ok={})",
        report.sky_material, report.sky_cube_ok
    );
    println!(
        "Radar overview: transform x={} y={} scale={} lower_below={:?}; overview metadata {}; image {:?}",
        report.radar.x,
        report.radar.y,
        report.radar.scale,
        report.radar.lower_below,
        report.overview_resource,
        report.radar_image
    );
    for warning in &report.warnings {
        println!("warning: {warning}");
    }
    Ok(())
}

fn main() -> eframe::Result {
    let mut file = None;
    let mut dir = None;
    let mut map_override = None;
    let mut check_map = None;
    let mut list_maps = false;
    let mut benchmark = false;
    // --window-pos X,Y (or DUST_REPLAY_POS) places the window, e.g. on a second monitor.
    let mut pos = std::env::var("DUST_REPLAY_POS").ok();
    let (mut tick, mut player, mut size) = (None, None, None);
    let mut args = std::env::args_os().skip(1);
    while let Some(a) = args.next() {
        if a == "--csgo" {
            dir = args.next().map(PathBuf::from)
        } else if a == "--map" {
            map_override = args.next().and_then(|v| v.into_string().ok())
        } else if a == "--check-map" {
            check_map = Some(
                args.next()
                    .and_then(|v| v.into_string().ok())
                    .unwrap_or_default(),
            )
        } else if a == "--list-maps" {
            list_maps = true
        } else if a == "--tick" {
            tick = args.next().and_then(|v| v.to_str()?.parse::<f32>().ok())
        } else if a == "--player" {
            player = args.next().and_then(|v| v.into_string().ok())
        } else if a == "--window-pos" {
            pos = args.next().and_then(|v| v.into_string().ok())
        } else if a == "--size" {
            // --size WxH: inner window size in points.
            size = args.next().and_then(|v| {
                let (w, h) = v.to_str()?.split_once(['x', 'X'])?;
                Some([w.trim().parse::<f32>().ok()?, h.trim().parse::<f32>().ok()?])
            })
        } else if a == "--benchmark" {
            benchmark = true
        } else {
            file = Some(PathBuf::from(a))
        }
    }
    if list_maps {
        for map in map::descriptors() {
            println!("{}\t{}", map.name, map.title);
        }
        return Ok(());
    }
    if let Some(name) = check_map {
        if let Err(e) = check_map_cli(&name, dir.as_deref()) {
            eprintln!("{e:#}");
            std::process::exit(1);
        }
        return Ok(());
    }
    if let Some(raw) = &map_override {
        match map::normalize_name(raw) {
            Ok(name) => map_override = Some(name),
            Err(e) => {
                eprintln!("{e:#}");
                std::process::exit(2);
            }
        }
    }
    let mut viewport = egui::ViewportBuilder::default()
        .with_drag_and_drop(true)
        .with_inner_size(size.unwrap_or([1440., 900.]))
        .with_min_inner_size([940., 580.])
        .with_active(
            !benchmark
                && std::env::var_os("DUST_AUTOPLAY").is_none()
                && std::env::var_os("DUST_SHOTS").is_none(),
        );
    if let Some((x, y)) = pos.as_deref().and_then(|p| p.split_once(','))
        && let (Ok(x), Ok(y)) = (x.trim().parse::<f32>(), y.trim().parse::<f32>())
    {
        viewport = viewport.with_position([x, y]);
    }
    let opts = eframe::NativeOptions {
        renderer: eframe::Renderer::Glow,
        depth_buffer: 24,
        vsync: !benchmark,
        viewport,
        ..Default::default()
    };
    eframe::run_native(
        "3D Replay",
        opts,
        Box::new(move |cc| {
            let ctx = &cc.egui_ctx;
            ctx.set_visuals(egui::Visuals::dark());
            ctx.style_mut(|s| {
                s.visuals.panel_fill = Color32::from_rgb(16, 21, 29);
                s.visuals.widgets.inactive.bg_fill = Color32::from_rgb(33, 43, 56);
                s.visuals.selection.bg_fill = Color32::from_rgb(33, 82, 91);
                s.visuals.override_text_color = Some(Color32::from_rgb(225, 232, 238));
                s.spacing.button_padding = egui::vec2(9., 6.);
            });
            let mut app = App {
                file: None,
                dir,
                map_override,
                view: None,
                renderer: None,
                loaded_map: None,
                radar: None,
                job: None,
                error: None,
                benchmark,
                started: Instant::now(),
                start: Some((tick, player)),
            };
            if let Some(path) = file {
                app.open(path, ctx)
            }
            Ok(Box::new(app))
        }),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir()
                .join(format!("dust-replay-{name}-{}-{nonce}", std::process::id()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fake_cs2(csgo: &Path, map: &str) {
        fs::create_dir_all(csgo.join("maps")).unwrap();
        fs::write(csgo.join(format!("maps/{map}.vpk")), b"").unwrap();
    }

    #[test]
    fn linux_snap_steam_is_discovered() {
        let home = TempDir::new("snap-home");
        let steam = home.0.join("snap/steam/common/.local/share/Steam");
        let csgo = steam.join("steamapps/common/Counter-Strike Global Offensive/game/csgo");
        let dust2 = map::descriptor("de_dust2").unwrap();
        fake_cs2(&csgo, dust2.name);
        let roots = heatel_steam_roots(Os::Linux, Some(&home.0), &[]);
        assert!(roots.contains(&steam));
        assert_eq!(find_cs2_dirs(&roots, dust2), vec![csgo.clone()]);
        // Map discovery checks the requested map VPK, not a fixed map or pak01_dir.vpk.
        let inferno = map::descriptor("de_inferno").unwrap();
        assert!(find_cs2_dirs(&roots, inferno).is_empty());
        fake_cs2(&csgo, inferno.name);
        assert_eq!(find_cs2_dirs(&roots, inferno), vec![csgo.clone()]);
        // Missing pak01_dir.vpk does not hide a partial/geometry-only install.
        assert!(!csgo.join(map::PAK01).is_file());
    }

    #[test]
    fn linux_libraryfolders_are_followed() {
        let tmp = TempDir::new("library");
        let steam = tmp.0.join("Steam");
        let library = tmp.0.join("Second Library");
        let csgo = library.join("steamapps/common/Counter-Strike Global Offensive/game/csgo");
        let map = map::descriptor("de_dust2").unwrap();
        fake_cs2(&csgo, map.name);
        fs::create_dir_all(steam.join("steamapps")).unwrap();
        let path = library.to_string_lossy().replace('\\', "\\\\");
        fs::write(
            steam.join("steamapps/libraryfolders.vdf"),
            format!(
                "\"libraryfolders\"\n{{\n\t\"0\"\n\t{{\n\t\t\"path\"\t\t\"{path}\"\n\t}}\n}}\n"
            ),
        )
        .unwrap();
        assert_eq!(find_cs2_dirs(&[steam], map), vec![csgo]);
        let nuke = map::descriptor("de_nuke").unwrap();
        assert!(find_cs2_dirs(&[tmp.0.join("Steam")], nuke).is_empty());
    }
}
