//! Local-only CS2 map world geometry exporter for DemoLab clip-preview validation.
//!
//! Reads a map VPK (`maps/<map>.vpk`) from a local CS2 install or partial Steam download using
//! the pinned `heatel` crate (VPK, vwrld/vwnod KV3, vmdl_c model decoding), bakes the world-node
//! placements into one world-space triangle mesh and writes a `.glb` that FragLight's
//! `scripts/slim-map.cjs` can shrink into the compact S3D2 `map.bin` read by DemoLab.
//!
//! It never downloads anything, launches CS2/HLAE, reads the network, or writes into the game
//! directory. It deliberately reads only the map package, so it works even while the standard
//! CS2 install / `pak01_dir.vpk` material packages are still missing; materials and textures are
//! not sampled (a neutral base material is written, so `slim-map.cjs` produces neutral gray
//! vertex colors until a material-aware export is run).

use heatel::kv3::Value;
use heatel::{DirSource, Model, Resource, Vpk};
use serde_json::json;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

/// glTF/Source2Viewer coordinates are metres, Y up; Source coordinates are inches, Z up.
const INCHES_PER_METRE: f32 = 1.0 / 0.0254;
const MAP_NAME_CHARS: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789_-";
const NEUTRAL_COLOR: [f32; 4] = [1.0, 1.0, 1.0, 1.0];

type Affine = [[f32; 4]; 3];

const IDENTITY: Affine = [
    [1.0, 0.0, 0.0, 0.0],
    [0.0, 1.0, 0.0, 0.0],
    [0.0, 0.0, 1.0, 0.0],
];

fn array<'a>(value: &'a Value, key: &str) -> &'a [Value] {
    value.get(key).and_then(Value::as_array).unwrap_or_default()
}

fn valid_map_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.bytes().all(|byte| MAP_NAME_CHARS.contains(&byte))
}

/// Source-frame placement: 3 rows of 4 numbers (nested rows or a flat 12-number array), mapping a
/// Source point (inches) to `R * p + t`. Missing/short transforms fall back to identity.
fn affine(value: Option<&Value>) -> Affine {
    let Some(items) = value.and_then(Value::as_array) else {
        return IDENTITY;
    };
    let numbers: Vec<f32> = if items.first().and_then(Value::as_array).is_some() {
        items
            .iter()
            .flat_map(|row| row.as_array().unwrap_or_default())
            .map(|v| v.as_f64().unwrap_or(0.0) as f32)
            .collect()
    } else {
        items
            .iter()
            .map(|v| v.as_f64().unwrap_or(0.0) as f32)
            .collect()
    };
    if numbers.len() < 12 {
        return IDENTITY;
    }
    std::array::from_fn(|row| std::array::from_fn(|col| numbers[row * 4 + col]))
}

fn transform_point(matrix: &Affine, point: [f32; 3]) -> [f32; 3] {
    std::array::from_fn(|row| {
        matrix[row][0] * point[0]
            + matrix[row][1] * point[1]
            + matrix[row][2] * point[2]
            + matrix[row][3]
    })
}

fn normalize(vector: [f32; 3]) -> Option<[f32; 3]> {
    let length = (vector[0] * vector[0] + vector[1] * vector[1] + vector[2] * vector[2]).sqrt();
    if !length.is_finite() || length < 1e-9 {
        return None;
    }
    Some([vector[0] / length, vector[1] / length, vector[2] / length])
}

/// Rotate a Source normal by a placement (ignoring translation), returning a unit vector.
fn transform_normal(matrix: &Affine, normal: [f32; 3]) -> Option<[f32; 3]> {
    normalize([
        matrix[0][0] * normal[0] + matrix[0][1] * normal[1] + matrix[0][2] * normal[2],
        matrix[1][0] * normal[0] + matrix[1][1] * normal[1] + matrix[1][2] * normal[2],
        matrix[2][0] * normal[0] + matrix[2][1] * normal[1] + matrix[2][2] * normal[2],
    ])
}

/// glTF local vertex (metres, Y up) -> Source coordinates (inches, Z up): (z, x, y) * 1/0.0254.
fn gltf_to_source_inches(point: [f32; 3]) -> [f32; 3] {
    [
        point[2] * INCHES_PER_METRE,
        point[0] * INCHES_PER_METRE,
        point[1] * INCHES_PER_METRE,
    ]
}

/// Source world coordinates (inches, Z up) -> glTF world (metres, Y up): (y, z, x) * 0.0254.
fn source_to_gltf_metres(point: [f32; 3]) -> [f32; 3] {
    [
        point[1] / INCHES_PER_METRE,
        point[2] / INCHES_PER_METRE,
        point[0] / INCHES_PER_METRE,
    ]
}

/// glTF normal (Y up) -> Source normal (Z up).
fn gltf_to_source_normal(normal: [f32; 3]) -> [f32; 3] {
    [normal[2], normal[0], normal[1]]
}

/// Source normal (Z up) -> glTF normal (Y up).
fn source_to_gltf_normal(normal: [f32; 3]) -> [f32; 3] {
    [normal[1], normal[2], normal[0]]
}

#[derive(Clone, Copy)]
struct Placement {
    matrix: Affine,
    draw: Option<usize>,
}

struct ModelPlacements {
    model: String,
    instances: Vec<Placement>,
}

/// Collect the world node's regular scene objects and aggregate fragments in deterministic
/// encounter order (model paths grouped in first-seen order).
fn model_slot(
    out: &mut Vec<ModelPlacements>,
    index: &mut HashMap<String, usize>,
    name: &str,
) -> usize {
    if let Some(&existing) = index.get(name) {
        return existing;
    }
    let next = out.len();
    index.insert(name.to_owned(), next);
    out.push(ModelPlacements {
        model: name.to_owned(),
        instances: Vec::new(),
    });
    next
}

fn collect_placements(node: &Value) -> Vec<ModelPlacements> {
    let mut out: Vec<ModelPlacements> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for object in array(node, "m_sceneObjects")
        .iter()
        .chain(array(node, "m_aggregateSceneObjects"))
    {
        let Some(name) = object
            .get("m_renderableModel")
            .and_then(Value::as_str)
            .filter(|name| !name.is_empty())
        else {
            continue;
        };
        let group = model_slot(&mut out, &mut index, name);
        let fragments = array(object, "m_aggregateMeshes");
        if fragments.is_empty() {
            out[group].instances.push(Placement {
                matrix: affine(object.get("m_vTransform")),
                draw: None,
            });
        } else {
            let mut transforms = array(object, "m_fragmentTransforms").iter();
            for fragment in fragments {
                let matrix =
                    if fragment.get("m_bHasTransform").and_then(Value::as_bool) == Some(true) {
                        affine(transforms.next())
                    } else {
                        IDENTITY
                    };
                let draw = fragment
                    .get("m_nDrawCallIndex")
                    .and_then(Value::as_u64)
                    .map(|value| value as usize);
                out[group].instances.push(Placement { matrix, draw });
            }
        }
    }
    out
}

fn read_kv3(vpk: &Vpk, src: &DirSource, path: &str) -> Result<Value, Box<dyn std::error::Error>> {
    let bytes = vpk.read_file(src, path)?;
    let resource = Resource::parse(&bytes)?;
    Ok(resource.data().ok_or("resource has no DATA block")??)
}

struct MeshBuilder {
    positions: Vec<f32>,
    normals: Vec<f32>,
    indices: Vec<u32>,
    models_loaded: usize,
    missing_models: usize,
    decode_errors: usize,
    missing_examples: Vec<String>,
    decode_example_errors: Vec<String>,
}

impl MeshBuilder {
    fn new() -> Self {
        Self {
            positions: Vec::new(),
            normals: Vec::new(),
            indices: Vec::new(),
            models_loaded: 0,
            missing_models: 0,
            decode_errors: 0,
            missing_examples: Vec::new(),
            decode_example_errors: Vec::new(),
        }
    }

    fn add_model(&mut self, model: &Model, instances: &[Placement]) {
        for instance in instances {
            for mesh in &model.meshes {
                let draws: &[heatel::model::Primitive] = if let Some(index) = instance.draw {
                    mesh.primitives.get(index..=index).unwrap_or_default()
                } else {
                    &mesh.primitives
                };
                for draw in draws {
                    let Some(buffer) = mesh.vertices.get(draw.vertices) else {
                        continue;
                    };
                    if buffer.positions.is_empty() {
                        continue;
                    }
                    let normals = buffer
                        .normals
                        .as_ref()
                        .filter(|normals| normals.len() == buffer.positions.len())
                        .or_else(|| {
                            mesh.vertices
                                .get(draw.vertices + 1)
                                .and_then(|attrs| attrs.normals.as_ref())
                                .filter(|normals| normals.len() == buffer.positions.len())
                        });
                    let base_vertex = (self.positions.len() / 3) as u32;
                    let mut remap: HashMap<u32, u32> = HashMap::new();
                    for &source_index in &draw.indices {
                        let out_index = *remap.entry(source_index).or_insert_with(|| {
                            let vertex = source_index as usize;
                            let local = gltf_to_source_inches(buffer.positions[vertex]);
                            let world = transform_point(&instance.matrix, local);
                            let gltf = source_to_gltf_metres(world);
                            self.positions.extend_from_slice(&gltf);
                            // heatel exposes some CS2 vertex streams split across two buffers;
                            // fall back to the model's up axis when a usable normal stream is absent.
                            let source_normal = normals
                                .map(|list| gltf_to_source_normal(list[vertex]))
                                .unwrap_or([0.0, 0.0, 1.0]);
                            let normal = transform_normal(&instance.matrix, source_normal)
                                .unwrap_or([0.0, 0.0, 1.0]);
                            let gltf_normal = source_to_gltf_normal(normal);
                            self.normals.extend_from_slice(&gltf_normal);
                            (self.positions.len() / 3 - 1 - base_vertex as usize) as u32
                        });
                        self.indices.push(base_vertex + out_index);
                    }
                }
            }
        }
    }
}

fn build_glb(
    map: &str,
    positions: &[f32],
    normals: &[f32],
    indices: &[u32],
    material_color: [f32; 4],
) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let vertex_count = positions.len() / 3;
    if vertex_count == 0 || indices.len() % 3 != 0 || normals.len() != positions.len() {
        return Err("invalid mesh buffers".into());
    }
    let mut min = [f32::INFINITY; 3];
    let mut max = [f32::NEG_INFINITY; 3];
    for point in positions.chunks_exact(3) {
        for axis in 0..3 {
            min[axis] = min[axis].min(point[axis]);
            max[axis] = max[axis].max(point[axis]);
        }
    }
    let vertex_bytes: Vec<u8> = positions
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect();
    let normal_bytes: Vec<u8> = normals
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect();
    let index_bytes: Vec<u8> = indices
        .iter()
        .flat_map(|value| value.to_le_bytes())
        .collect();
    let normal_offset = vertex_bytes.len();
    let index_offset = normal_offset + normal_bytes.len();
    let mut bin = Vec::with_capacity(index_offset + index_bytes.len() + 4);
    bin.extend_from_slice(&vertex_bytes);
    bin.extend_from_slice(&normal_bytes);
    bin.extend_from_slice(&index_bytes);
    while bin.len() % 4 != 0 {
        bin.push(0);
    }
    let document = json!({
        "asset": {"version": "2.0", "generator": "DemoLab map-export (heatel 0.2.0)"},
        "scene": 0,
        "scenes": [{"name": map, "nodes": [0]}],
        "nodes": [{"name": map, "mesh": 0}],
        "meshes": [{"name": map, "primitives": [{
            "attributes": {"POSITION": 0, "NORMAL": 1},
            "indices": 2,
            "material": 0,
            "mode": 4
        }]}],
        "materials": [{
            "name": "preview-neutral",
            "pbrMetallicRoughness": {"baseColorFactor": material_color}
        }],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": vertex_count, "type": "VEC3", "min": min, "max": max},
            {"bufferView": 1, "componentType": 5126, "count": vertex_count, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5125, "count": indices.len(), "type": "SCALAR"}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": vertex_bytes.len(), "target": 34962},
            {"buffer": 0, "byteOffset": normal_offset, "byteLength": normal_bytes.len(), "target": 34962},
            {"buffer": 0, "byteOffset": index_offset, "byteLength": index_bytes.len(), "target": 34963}
        ],
        "buffers": [{"byteLength": bin.len()}]
    });
    let mut json = serde_json::to_vec(&document)?;
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    let total = 12 + 8 + json.len() + 8 + bin.len();
    let mut glb = Vec::with_capacity(total);
    glb.extend_from_slice(b"glTF");
    glb.extend_from_slice(&2u32.to_le_bytes());
    glb.extend_from_slice(&(total as u32).to_le_bytes());
    glb.extend_from_slice(&(json.len() as u32).to_le_bytes());
    glb.extend_from_slice(b"JSON");
    glb.extend_from_slice(&json);
    glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
    glb.extend_from_slice(b"BIN\0");
    glb.extend_from_slice(&bin);
    Ok(glb)
}

struct Options {
    csgo_dir: PathBuf,
    map: String,
    out: PathBuf,
}

fn parse_args(args: &[String]) -> Result<Options, String> {
    if args.iter().any(|arg| arg == "--help" || arg == "-h") || args.len() != 3 {
        return Err(
            "Usage: cargo run --release -- <csgo_dir> <map_name> <out.glb>\n\
             csgo_dir: local CS2 csgo folder containing maps/<map_name>.vpk\n\
             Example: cargo run --release -- \"$CS2/game/csgo\" de_dust2 /tmp/map-export/de_dust2/world.glb"
                .to_owned(),
        );
    }
    let map = args[1].trim().to_lowercase();
    if !valid_map_name(&map) {
        return Err(format!("Invalid map name \"{}\".", args[1]));
    }
    let csgo_dir = PathBuf::from(&args[0]);
    if !csgo_dir.is_dir() {
        return Err(format!("CS2 csgo folder not found: {}", csgo_dir.display()));
    }
    Ok(Options {
        csgo_dir,
        map,
        out: PathBuf::from(&args[2]),
    })
}

/// Reads and decodes one model from a package; `Ok(None)` means the package does not contain it.
fn decode_model(vpk: &Vpk, src: &DirSource, path: &str) -> Result<Option<Model>, String> {
    match vpk.read_file(src, path) {
        Ok(bytes) => {
            let resource = Resource::parse(&bytes).map_err(|error| error.to_string())?;
            Model::read(&resource)
                .map(Some)
                .map_err(|error| error.to_string())
        }
        Err(_) => Ok(None),
    }
}

fn export(options: &Options) -> Result<serde_json::Value, Box<dyn std::error::Error>> {
    let src = DirSource::new(&options.csgo_dir);
    let vpk = Vpk::open(&src, &format!("maps/{}.vpk", options.map))?;
    // External models (props, railings, etc.) live in pak01_dir.vpk when the full CS2 install is
    // present; try it as a read-only fallback when available.
    let pak_present = options.csgo_dir.join("pak01_dir.vpk").is_file();
    let pak = if pak_present {
        match Vpk::open(&src, "pak01_dir.vpk") {
            Ok(pak) => Some(pak),
            Err(error) => {
                eprintln!("warning: pak01_dir.vpk present but could not be opened: {error}");
                None
            }
        }
    } else {
        None
    };
    let world = read_kv3(&vpk, &src, &format!("maps/{}/world.vwrld_c", options.map))?;
    let mut builder = MeshBuilder::new();
    let mut models: HashMap<String, Option<Model>> = HashMap::new();
    let mut visited_nodes: HashSet<String> = HashSet::new();
    for world_node in array(&world, "m_worldNodes") {
        let Some(prefix) = world_node.get("m_worldNodePrefix").and_then(Value::as_str) else {
            continue;
        };
        let node_path = format!("{prefix}.vwnod_c");
        if !visited_nodes.insert(node_path.clone()) {
            continue;
        }
        let node = read_kv3(&vpk, &src, &node_path)?;
        for placements in collect_placements(&node) {
            if !models.contains_key(&placements.model) {
                let path = format!("{}_c", placements.model);
                let mut decoded = None;
                let mut decode_error = None;
                match decode_model(&vpk, &src, &path) {
                    Ok(Some(model)) => decoded = Some(model),
                    Ok(None) => {
                        if let Some(pak) = pak.as_ref() {
                            match decode_model(pak, &src, &path) {
                                Ok(Some(model)) => decoded = Some(model),
                                Ok(None) => {}
                                Err(error) => decode_error = Some(error),
                            }
                        }
                    }
                    Err(error) => decode_error = Some(error),
                }
                if decoded.is_none() {
                    if let Some(error) = decode_error {
                        builder.decode_errors += 1;
                        if builder.decode_example_errors.len() < 20 {
                            builder
                                .decode_example_errors
                                .push(format!("{}: {error}", placements.model));
                        }
                    } else {
                        builder.missing_models += 1;
                        if builder.missing_examples.len() < 20 {
                            builder.missing_examples.push(placements.model.clone());
                        }
                    }
                } else {
                    builder.models_loaded += 1;
                }
                models.insert(placements.model.clone(), decoded);
            }
            if let Some(Some(model)) = models.get(&placements.model) {
                builder.add_model(model, &placements.instances);
            }
        }
    }
    let vertex_count = builder.positions.len() / 3;
    let index_count = builder.indices.len();
    if vertex_count == 0 || index_count == 0 {
        return Err("no world geometry decoded from the map package".into());
    }
    let glb = build_glb(
        &options.map,
        &builder.positions,
        &builder.normals,
        &builder.indices,
        NEUTRAL_COLOR,
    )?;
    if let Some(parent) = options
        .out
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        fs::create_dir_all(parent)?;
    }
    fs::write(&options.out, &glb)?;
    let mut min = [f32::INFINITY; 3];
    let mut max = [f32::NEG_INFINITY; 3];
    for point in builder.positions.chunks_exact(3) {
        for axis in 0..3 {
            min[axis] = min[axis].min(point[axis]);
            max[axis] = max[axis].max(point[axis]);
        }
    }
    let mut warnings: Vec<String> = Vec::new();
    if builder.missing_models > 0 {
        warnings.push(format!(
            "{} world model(s) not found in the map VPK{} (external models may need pak01_dir.vpk / a complete CS2 install); e.g. {:?}",
            builder.missing_models,
            if pak.is_some() { " or pak01_dir.vpk" } else { "" },
            builder.missing_examples
        ));
    }
    if builder.decode_errors > 0 {
        warnings.push(format!(
            "{} world model(s) could not be decoded, e.g. {:?}",
            builder.decode_errors, builder.decode_example_errors
        ));
    }
    Ok(json!({
        "ok": true,
        "map": options.map,
        "csgoDir": options.csgo_dir.display().to_string(),
        "out": options.out.display().to_string(),
        "pak01DirFound": pak.is_some(),
        "models": builder.models_loaded,
        "missingModels": builder.missing_models,
        "decodeErrors": builder.decode_errors,
        "skippedModels": builder.missing_models + builder.decode_errors,
        "vertices": vertex_count,
        "triangles": index_count / 3,
        "indices": index_count,
        "glbBytes": glb.len(),
        "boundsGlTfMetres": {"min": min, "max": max},
        "material": "neutral (materials/textures not read)",
        "warnings": warnings
    }))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let options = match parse_args(&args) {
        Ok(options) => options,
        Err(message) => {
            eprintln!("{message}");
            std::process::exit(2);
        }
    };
    match export(&options) {
        Ok(summary) => {
            println!(
                "{}",
                serde_json::to_string(&summary).unwrap_or_else(|_| "{}".to_owned())
            );
        }
        Err(error) => {
            eprintln!("map-export failed: {error}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn map_names_are_safe_identifiers() {
        assert!(valid_map_name("de_dust2"));
        assert!(valid_map_name("workshop-map_1"));
        for bad in ["", "../de_dust2", "de/dust2", "de dust2", "DE_DUST2"] {
            assert!(!valid_map_name(bad), "reject {bad:?}");
        }
    }

    #[test]
    fn source_and_gltf_coordinates_roundtrip() {
        let gltf = [1.0_f32, 2.0, 3.0];
        let source = gltf_to_source_inches(gltf);
        assert!((source[0] - 3.0 * INCHES_PER_METRE).abs() < 0.01);
        assert!((source[1] - 1.0 * INCHES_PER_METRE).abs() < 0.01);
        assert!((source[2] - 2.0 * INCHES_PER_METRE).abs() < 0.01);
        let back = source_to_gltf_metres(source);
        for axis in 0..3 {
            assert!((back[axis] - gltf[axis]).abs() < 1e-4);
        }
        let normal = normalize(gltf_to_source_normal([0.0, 0.6, 0.8])).unwrap();
        let back_normal = source_to_gltf_normal(normal);
        assert!((back_normal[0] - 0.0).abs() < 1e-6);
        assert!((back_normal[1] - 0.6).abs() < 1e-6);
        assert!((back_normal[2] - 0.8).abs() < 1e-6);
    }

    #[test]
    fn placements_parse_flat_and_nested_affines_and_are_deterministic() {
        let flat = Value::Array(
            [
                1.0, 0.0, 0.0, 10.0, 0.0, 1.0, 0.0, 20.0, 0.0, 0.0, 1.0, 30.0,
            ]
            .into_iter()
            .map(Value::Float)
            .collect(),
        );
        let nested = Value::Array(
            [
                1.0, 0.0, 0.0, 10.0, 0.0, 1.0, 0.0, 20.0, 0.0, 0.0, 1.0, 30.0,
            ]
            .chunks(4)
            .map(|row| Value::Array(row.iter().copied().map(Value::Float).collect()))
            .collect(),
        );
        assert_eq!(
            transform_point(&affine(Some(&flat)), [1.0, 2.0, 3.0]),
            [11.0, 22.0, 33.0]
        );
        assert_eq!(affine(Some(&flat)), affine(Some(&nested)));
        assert_eq!(affine(None), IDENTITY);
        let normal = transform_normal(&affine(Some(&flat)), [0.0, 0.0, 1.0]).unwrap();
        assert_eq!(normal, [0.0, 0.0, 1.0]);
    }

    #[test]
    fn placements_keep_first_seen_model_order_and_fragments() {
        let document = heatel::kv3::parse_text(
            br#"{ m_sceneObjects = [
                { m_renderableModel = "models/b" },
                { m_renderableModel = "models/a" },
                { m_renderableModel = "models/b" }
            ] }"#,
        )
        .unwrap();
        let placements = collect_placements(&document.root);
        assert_eq!(placements.len(), 2);
        assert_eq!(placements[0].model, "models/b");
        assert_eq!(placements[0].instances.len(), 2);
        assert!(placements[0]
            .instances
            .iter()
            .all(|instance| instance.draw.is_none()));
        assert_eq!(placements[1].model, "models/a");
    }

    #[test]
    fn glb_contains_valid_json_bin_header_and_bounds() {
        let positions = [0.0_f32, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 2.0, 0.0];
        let normals = [0.0_f32, 0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0];
        let indices = [0_u32, 1, 2];
        let glb = build_glb("de_test", &positions, &normals, &indices, NEUTRAL_COLOR).unwrap();
        assert_eq!(&glb[0..4], b"glTF");
        assert_eq!(u32::from_le_bytes(glb[4..8].try_into().unwrap()), 2);
        assert_eq!(
            u32::from_le_bytes(glb[8..12].try_into().unwrap()) as usize,
            glb.len()
        );
        let json_len = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
        assert_eq!(&glb[16..20], b"JSON");
        let json: serde_json::Value = serde_json::from_slice(&glb[20..20 + json_len]).unwrap();
        assert_eq!(json["meshes"][0]["primitives"][0]["indices"], 2);
        assert_eq!(json["accessors"][0]["count"], 3);
        assert_eq!(json["accessors"][0]["min"], json!([0.0, 0.0, 0.0]));
        assert_eq!(json["accessors"][0]["max"], json!([1.0, 2.0, 0.0]));
        assert_eq!(
            json["materials"][0]["pbrMetallicRoughness"]["baseColorFactor"],
            json!([1.0, 1.0, 1.0, 1.0])
        );
        let bin_len =
            u32::from_le_bytes(glb[20 + json_len..24 + json_len].try_into().unwrap()) as usize;
        assert_eq!(&glb[24 + json_len..28 + json_len], b"BIN\0");
        assert_eq!(glb.len(), 28 + json_len + bin_len);
    }

    #[test]
    fn glb_rejects_invalid_buffers() {
        assert!(build_glb("de_test", &[], &[], &[], NEUTRAL_COLOR).is_err());
        assert!(build_glb("de_test", &[0.0; 3], &[0.0; 3], &[0, 1], NEUTRAL_COLOR).is_err());
        assert!(build_glb("de_test", &[0.0; 3], &[0.0; 6], &[0, 0, 0], NEUTRAL_COLOR).is_err());
    }
}
