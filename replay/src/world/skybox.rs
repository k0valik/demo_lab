//! Maps can store the distant skyline in a separate, miniature world prefab
//! referenced by `skybox_reference.targetMapName`. It has its own baked lighting
//! and must never affect footsteps or shadows. Missing prefabs degrade to the sky
//! cube/procedural sky with a diagnostic instead of failing the map load.
use super::{Archive, Lightmap, Vertex, World, array, load_world_nodes};
use crate::map::PrefabRef;
use anyhow::{Context, Result, ensure};
use glam::Vec3;
use heatel::kv3::Value;
use std::{collections::HashSet, path::Path};

pub struct Skybox {
    pub start: i32,
    pub count: i32,
    pub indirect: Lightmap,
    pub sun: Lightmap,
}

fn camera(root: &Value) -> Result<(Vec3, f32)> {
    let v = array(root, "m_entityKeyValues")
        .iter()
        .filter_map(|e| e.get("keyValues3Data")?.get("values"))
        .find(|v| v.get("classname").and_then(Value::as_str) == Some("sky_camera"))
        .context("Missing sky_camera")?;
    let origin = v
        .get("origin")
        .and_then(Value::as_str)
        .context("Missing sky origin")?;
    let xyz = origin
        .split_whitespace()
        .map(str::parse::<f32>)
        .collect::<Result<Vec<_>, _>>()?;
    let scale = v
        .get("scale")
        .and_then(Value::as_f64)
        .context("Missing sky scale")? as f32;
    ensure!(
        xyz.len() == 3 && scale.is_finite() && scale > 0.,
        "Invalid sky camera"
    );
    Ok((Vec3::from_slice(&xyz), scale))
}

impl Skybox {
    pub(super) fn load(
        dir: &Path,
        prefab: &PrefabRef,
        vertices: &mut Vec<Vertex>,
        indices: &mut Vec<u32>,
        textures: &mut Vec<String>,
        details: &mut HashSet<usize>,
    ) -> Result<Self> {
        let a = Archive::open_prefab(dir, prefab)?;
        let root = &prefab.root;
        let entities = a.kv(&prefab.entities_resource())?;
        let (origin, scale) = camera(&entities)?;
        let indirect = a.light(root, "irradiance")?;
        let sun = a.light(root, "direct_light_shadows")?;
        let world = a.kv(&prefab.world_resource())?;
        let nodes = load_world_nodes(&a, &world, &prefab.default_node_prefix())?;
        let (mesh, stats) = World::decode_mesh(&a, &world, &nodes, textures.clone())?;
        if stats.skipped_models > 0 || stats.fallback_materials > 0 {
            eprintln!(
                "Skybox {root}: {} skipped models, {} fallback materials",
                stats.skipped_models, stats.fallback_materials
            );
        }
        let start = indices.len() as i32;
        let count = mesh.indices.len() as i32;
        let base = vertices.len() as u32;
        indices.extend(mesh.indices.into_iter().map(|i| base + i));
        vertices.extend(mesh.vertices.into_iter().map(|mut v| {
            v.xyz = ((Vec3::from(v.xyz) - origin) * scale).into();
            v
        }));
        details.extend(mesh.details);
        *textures = mesh.textures;
        eprintln!("Skybox: {} triangles, scale {scale}", count / 3);
        Ok(Self {
            start,
            count,
            indirect,
            sun,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sky_camera_uses_string_origin_and_positive_scale() {
        let read = |scale| {
            let text = format!(
                r#"{{ m_entityKeyValues = [
                {{ keyValues3Data = {{ values = {{ classname = "env_sky" }} }} }},
                {{ keyValues3Data = {{ values = {{
                    classname = "sky_camera" origin = "-8 -308 202" scale = {scale}
                }} }} }}
            ] }}"#
            );
            camera(&heatel::kv3::parse_text(text.as_bytes()).unwrap().root)
        };
        assert_eq!(read(16).unwrap(), (Vec3::new(-8., -308., 202.), 16.));
        assert!(read(0).is_err());
    }
}
