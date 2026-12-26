//! Per-map descriptor: VPK paths, lightmap/skybox/radar/overview resources, cache
//! name and the overview transform used by the HUD radar.
//!
//! Map names arriving from demo headers or `--map` are normalized to a safe
//! identifier before they are ever joined into a game path. The embedded
//! overview transforms mirror `src/renderer/radar/maps.json` (the 2D radar
//! replay metadata); maps not listed here are rejected with an explicit error
//! instead of falling back to another map's constants.

use anyhow::{Context, Result, bail, ensure};
use std::{path::PathBuf, sync::OnceLock};

/// Shared CS2 package holding materials, textures, models, sounds and HUD assets.
pub const PAK01: &str = "pak01_dir.vpk";
const MAP_NAME_MAX_LEN: usize = 64;
const MAP_NAME_CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789_-";

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RadarOverview {
    /// Upper-left corner in world units (`pos_x`, `pos_y` in the overview file).
    pub x: f32,
    pub y: f32,
    /// World units per overview pixel.
    pub scale: f32,
    /// Optional altitude below which the lower-level overview image is shown.
    pub lower_below: Option<f32>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bombsite {
    pub label: &'static str,
    /// Panel coordinates in 900p pixels, calibrated against CS2 frames.
    pub x: f32,
    pub y: f32,
}

#[derive(Debug)]
pub struct MapDescriptor {
    pub name: &'static str,
    pub title: &'static str,
    pub radar: RadarOverview,
    pub bombsites: &'static [Bombsite],
}

const DUST2_BOMBSITES: &[Bombsite] = &[
    Bombsite {
        label: "B",
        x: 55.,
        y: 31.5,
    },
    Bombsite {
        label: "A",
        x: 196.8,
        y: 42.5,
    },
];

const fn radar(x: f32, y: f32, scale: f32) -> RadarOverview {
    RadarOverview {
        x,
        y,
        scale,
        lower_below: None,
    }
}

const fn radar_lower(x: f32, y: f32, scale: f32, lower_below: f32) -> RadarOverview {
    RadarOverview {
        x,
        y,
        scale,
        lower_below: Some(lower_below),
    }
}

static MAPS: &[MapDescriptor] = &[
    MapDescriptor {
        name: "ar_baggage",
        title: "Baggage",
        radar: radar_lower(-1316., 1288., 2.539062, -5.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "ar_shoots",
        title: "Shoots",
        radar: radar(-1368., 1952., 2.6875),
        bombsites: &[],
    },
    MapDescriptor {
        name: "ar_shoots_night",
        title: "Shoots Night",
        radar: radar(-1368., 1952., 2.6875),
        bombsites: &[],
    },
    MapDescriptor {
        name: "cs_italy",
        title: "Italy",
        radar: radar(-2647., 2592., 4.6),
        bombsites: &[],
    },
    MapDescriptor {
        name: "cs_office",
        title: "Office",
        radar: radar(-1838., 1858., 4.1),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_ancient",
        title: "Ancient",
        radar: radar(-2953., 2164., 5.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_ancient_night",
        title: "Ancient Night",
        radar: radar(-2953., 2164., 5.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_ancient_v1",
        title: "Ancient v1",
        radar: radar(-2953., 2164., 5.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_anubis",
        title: "Anubis",
        radar: radar(-2796., 3328., 5.22),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_cache",
        title: "Cache",
        radar: radar(-2000., 3250., 5.5),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_dust2",
        title: "Dust II",
        radar: radar(-2476., 3239., 4.4),
        bombsites: DUST2_BOMBSITES,
    },
    MapDescriptor {
        name: "de_inferno",
        title: "Inferno",
        radar: radar(-2087., 3870., 4.9),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_mirage",
        title: "Mirage",
        radar: radar(-3230., 1713., 5.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_nuke",
        title: "Nuke",
        radar: radar_lower(-3453., 2887., 7., -495.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_overpass",
        title: "Overpass",
        radar: radar(-4831., 1781., 5.2),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_train",
        title: "Train",
        radar: radar_lower(-2308., 2078., 4.082077, -50.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "de_vertigo",
        title: "Vertigo",
        radar: radar_lower(-3168., 1762., 4., 11700.),
        bombsites: &[],
    },
    MapDescriptor {
        name: "rush_001",
        title: "Rush",
        radar: radar(-11240., 9944., 18.910156),
        bombsites: &[],
    },
];

/// All maps with a descriptor (embedded overview data + generic world/lighting rules).
pub fn descriptors() -> &'static [MapDescriptor] {
    MAPS
}

/// Normalize a demo header or `--map` map name into a safe lowercase identifier.
/// Accepts an optional path prefix and `.vpk`/`.vmap`/`.bsp` suffix, but rejects
/// traversal components and characters that could escape the game folder.
pub fn normalize_name(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        bail!("Map name is empty. Pass --map <name> (for example --map de_dust2).");
    }
    if trimmed.contains('\0') {
        bail!("Invalid map name (NUL byte).");
    }
    let unified = trimmed.replace('\\', "/");
    let components: Vec<&str> = unified.split('/').filter(|c| !c.is_empty()).collect();
    if unified.starts_with('/')
        || unified.contains(':')
        || components.is_empty()
        || components
            .iter()
            .any(|c| *c == "." || *c == ".." || c.len() > MAP_NAME_MAX_LEN)
    {
        bail!("Invalid map name \"{raw}\". Expected a map identifier such as \"de_dust2\".");
    }
    let last = components.last().copied().unwrap_or_default();
    let mut name = last.to_ascii_lowercase();
    for suffix in [".vpk", ".vmap", ".bsp", ".dem"] {
        if let Some(stripped) = name.strip_suffix(suffix) {
            name = stripped.to_owned();
            break;
        }
    }
    if name.is_empty()
        || name.len() > MAP_NAME_MAX_LEN
        || !name.bytes().all(|b| MAP_NAME_CHARS.contains(&b))
    {
        bail!(
            "Invalid map name \"{raw}\". Expected lowercase letters, digits, '_' or '-' (max {MAP_NAME_MAX_LEN} chars)."
        );
    }
    Ok(name)
}

/// Resolve a map name (normalized first) to its descriptor, or report the supported set.
pub fn descriptor(raw: &str) -> Result<&'static MapDescriptor> {
    let name = normalize_name(raw)?;
    MAPS.iter().find(|m| m.name == name).with_context(|| {
        format!(
            "Unsupported map \"{name}\". Supported maps: {}.",
            MAPS.iter().map(|m| m.name).collect::<Vec<_>>().join(", ")
        )
    })
}

/// A skybox prefab referenced by `skybox_reference.targetMapName` (`.vmap`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PrefabRef {
    /// Package path, e.g. `maps/prefabs/de_dust2/de_dust2_skybox.vpk`.
    pub vpk: String,
    /// Resource root inside the package, e.g. `maps/prefabs/de_dust2/de_dust2_skybox`.
    pub root: String,
}

impl PrefabRef {
    pub fn world_resource(&self) -> String {
        format!("{}/world.vwrld", self.root)
    }
    pub fn entities_resource(&self) -> String {
        format!("{}/entities/default_ents.vents", self.root)
    }
    pub fn default_node_prefix(&self) -> String {
        format!("{}/worldnodes/node000", self.root)
    }
}

/// Parse `skybox_reference.targetMapName` into a safe prefab VPK path and root.
pub fn parse_prefab_ref(target_map: &str) -> Result<PrefabRef> {
    let normalized = target_map.trim().replace('\\', "/");
    ensure!(
        normalized.starts_with("maps/prefabs/"),
        "Unsupported skybox prefab \"{target_map}\": expected a path under maps/prefabs/"
    );
    let stem = normalized
        .strip_suffix(".vmap")
        .with_context(|| format!("Skybox prefab \"{target_map}\" is not a .vmap path"))?;
    let components: Vec<&str> = stem.split('/').collect();
    ensure!(
        components.len() >= 4
            && components.iter().all(|c| !c.is_empty()
                && *c != "."
                && *c != ".."
                && c.len() <= MAP_NAME_MAX_LEN
                && c.bytes().all(|b| MAP_NAME_CHARS.contains(&b) || b == b'/')),
        "Unsafe skybox prefab path \"{target_map}\""
    );
    ensure!(
        stem.len() <= 512,
        "Skybox prefab path is too long: \"{target_map}\""
    );
    Ok(PrefabRef {
        vpk: format!("{stem}.vpk"),
        root: stem.to_owned(),
    })
}

impl MapDescriptor {
    /// Map package path relative to the game `csgo` folder.
    pub fn vpk_path(&self) -> String {
        format!("maps/{}.vpk", self.name)
    }
    pub fn world_resource(&self) -> String {
        format!("maps/{}/world.vwrld", self.name)
    }
    pub fn default_node_prefix(&self) -> String {
        format!("maps/{}/worldnodes/n0", self.name)
    }
    pub fn entities_resource(&self) -> String {
        format!("maps/{}/entities/default_ents.vents", self.name)
    }
    pub fn lightmap_root(&self) -> String {
        format!("maps/{}", self.name)
    }
    /// Overview metadata path inside `pak01_dir.vpk` (diagnostic; the transform
    /// is embedded above from the committed 2D radar metadata).
    pub fn overview_resource(&self) -> String {
        format!("resource/overviews/{}.txt", self.name)
    }
    /// Radar image candidates inside `pak01_dir.vpk`, in preference order.
    pub fn radar_texture_paths(&self) -> [String; 2] {
        [
            format!(
                "panorama/images/overheadmaps/{}_radar_psd.vtex_c",
                self.name
            ),
            format!(
                "panorama/images/overheadmaps/{}_radar_tga.vtex_c",
                self.name
            ),
        ]
    }
    pub fn lower_radar_texture_paths(&self) -> [String; 2] {
        [
            format!(
                "panorama/images/overheadmaps/{}_lower_radar_psd.vtex_c",
                self.name
            ),
            format!(
                "panorama/images/overheadmaps/{}_lower_radar_tga.vtex_c",
                self.name
            ),
        ]
    }
    /// Per-map mesh cache file name under the replay cache directory.
    pub fn cache_file_name(&self) -> String {
        format!("{}-mesh.lz4", self.name)
    }
}

/// Replay cache root (`DUST_REPLAY_CACHE_DIR`, else OS cache directory for DustReplay).
pub fn cache_dir() -> Option<PathBuf> {
    static CACHE_DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    CACHE_DIR
        .get_or_init(|| {
            if let Some(dir) = std::env::var_os("DUST_REPLAY_CACHE_DIR").filter(|v| !v.is_empty()) {
                return Some(PathBuf::from(dir));
            }
            directories::ProjectDirs::from("", "", "DustReplay")
                .map(|dirs| dirs.cache_dir().to_path_buf())
        })
        .clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_normalized_and_traversal_is_rejected() {
        for (raw, want) in [
            ("de_dust2", "de_dust2"),
            ("  DE_DUST2  ", "de_dust2"),
            ("de_inferno.vpk", "de_inferno"),
            ("maps\\de_cache.vpk", "de_cache"),
            ("maps/de_ancient.bsp", "de_ancient"),
            ("cs_italy.VMAP", "cs_italy"),
            ("maps/de_dust2", "de_dust2"),
        ] {
            assert_eq!(normalize_name(raw).unwrap(), want, "{raw}");
        }
        // Path prefixes are reduced to their last component (still validated as a safe id).
        assert_eq!(normalize_name("de/dust2").unwrap(), "dust2");
        for bad in [
            "",
            " ",
            "../de_dust2",
            "maps/../de_dust2.vpk",
            "/etc/passwd",
            "de dust2",
            "de.dust2",
            "de_dust2!",
            "a_de_dust2_name_that_is_far_longer_than_sixty_four_characters_total_limit",
        ] {
            assert!(normalize_name(bad).is_err(), "accept {bad:?}");
        }
    }

    #[test]
    fn descriptors_expose_per_map_paths_and_overview_data() {
        let dust2 = descriptor("maps/de_dust2.vpk").unwrap();
        assert_eq!(dust2.name, "de_dust2");
        assert_eq!(dust2.vpk_path(), "maps/de_dust2.vpk");
        assert_eq!(dust2.world_resource(), "maps/de_dust2/world.vwrld");
        assert_eq!(
            dust2.entities_resource(),
            "maps/de_dust2/entities/default_ents.vents"
        );
        assert_eq!(dust2.lightmap_root(), "maps/de_dust2");
        assert_eq!(dust2.cache_file_name(), "de_dust2-mesh.lz4");
        assert_eq!(dust2.overview_resource(), "resource/overviews/de_dust2.txt");
        assert_eq!(
            dust2.radar_texture_paths(),
            [
                "panorama/images/overheadmaps/de_dust2_radar_psd.vtex_c",
                "panorama/images/overheadmaps/de_dust2_radar_tga.vtex_c"
            ]
        );
        assert_eq!(
            dust2.radar,
            RadarOverview {
                x: -2476.,
                y: 3239.,
                scale: 4.4,
                lower_below: None
            }
        );
        assert_eq!(dust2.bombsites.len(), 2);

        let inferno = descriptor("DE_INFERNO").unwrap();
        assert_eq!(inferno.title, "Inferno");
        assert_eq!(inferno.vpk_path(), "maps/de_inferno.vpk");
        assert_eq!(inferno.cache_file_name(), "de_inferno-mesh.lz4");
        assert_eq!(
            inferno.radar,
            RadarOverview {
                x: -2087.,
                y: 3870.,
                scale: 4.9,
                lower_below: None
            }
        );
        assert!(inferno.bombsites.is_empty());

        let nuke = descriptor("de_nuke").unwrap();
        assert_eq!(nuke.radar.lower_below, Some(-495.));
        assert_eq!(
            nuke.lower_radar_texture_paths()[0],
            "panorama/images/overheadmaps/de_nuke_lower_radar_psd.vtex_c"
        );
        assert_ne!(dust2.cache_file_name(), inferno.cache_file_name());
        assert_ne!(dust2.radar, inferno.radar);
    }

    #[test]
    fn unsupported_maps_report_the_supported_set() {
        let err = descriptor("de_nonexistent").unwrap_err().to_string();
        assert!(err.contains("de_nonexistent"));
        assert!(err.contains("de_dust2"));
        assert!(err.contains("de_inferno"));
        assert!(descriptor("de_nonexistent").is_err());
        assert!(descriptor("de_dust2").is_ok());
    }

    #[test]
    fn all_descriptors_are_safe_and_unique() {
        let mut names = std::collections::HashSet::new();
        for map in descriptors() {
            assert_eq!(normalize_name(map.name).unwrap(), map.name);
            assert!(names.insert(map.name), "duplicate {}", map.name);
            assert!(!map.title.is_empty());
            assert!(map.radar.scale.is_finite() && map.radar.scale > 0.);
            assert!(map.radar.x.is_finite() && map.radar.y.is_finite());
            if let Some(lower) = map.radar.lower_below {
                assert!(lower.is_finite());
            }
            assert_eq!(map.vpk_path(), format!("maps/{}.vpk", map.name));
        }
        assert!(descriptors().len() >= 5);
    }

    #[test]
    fn skybox_prefab_references_are_parsed_and_confined() {
        let prefab = parse_prefab_ref("maps/prefabs/de_inferno/inferno_skybox.vmap").unwrap();
        assert_eq!(prefab.vpk, "maps/prefabs/de_inferno/inferno_skybox.vpk");
        assert_eq!(prefab.root, "maps/prefabs/de_inferno/inferno_skybox");
        assert_eq!(
            prefab.world_resource(),
            "maps/prefabs/de_inferno/inferno_skybox/world.vwrld"
        );
        assert_eq!(
            prefab.default_node_prefix(),
            "maps/prefabs/de_inferno/inferno_skybox/worldnodes/node000"
        );
        for bad in [
            "",
            "maps/de_dust2/de_dust2_skybox.vmap",
            "maps/prefabs/../de_dust2/de_dust2_skybox.vmap",
            "/maps/prefabs/de_dust2/de_dust2_skybox.vmap",
            "maps/prefabs/de_dust2/de_dust2_skybox.bsp",
            "maps/prefabs/De_Dust2/de_dust2_skybox.vmap",
            "maps/prefabs/de_dust2/.vmap",
        ] {
            assert!(parse_prefab_ref(bad).is_err(), "accept {bad:?}");
        }
    }
}
