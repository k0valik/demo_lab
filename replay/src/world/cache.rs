//! One replaceable, compressed copy of the derived static draw buffers. Retain
//! texture paths and material indices so UVs still address the correct layers.
use super::{Batch, Vertex};
use crate::map::MapDescriptor;
use anyhow::{Result, ensure};
use bincode::Options;
use glam::Vec3;
use lz4_flex::frame::{FrameDecoder, FrameEncoder, FrameInfo};
use std::{
    collections::HashSet,
    fs::{self, File},
    hash::{DefaultHasher, Hash, Hasher},
    io::{BufReader, BufWriter, Read, Write},
    path::{Path, PathBuf},
};

pub(super) struct Mesh {
    pub vertices: Vec<Vertex>,
    pub indices: Vec<u32>,
    pub batches: Vec<Batch>,
    pub steps: Vec<u8>,
    pub names: Vec<&'static str>,
    pub textures: Vec<String>,
    pub details: HashSet<usize>,
}

#[derive(serde::Serialize, serde::Deserialize)]
struct Header {
    map: String,
    key: u64,
    vertices: usize,
    indices: usize,
    batches: Vec<([f32; 3], f32, i32, i32)>,
    names: Vec<String>,
    textures: Vec<String>,
    details: HashSet<usize>,
}

pub(super) struct Cache {
    file: PathBuf,
    key: u64,
    map: String,
}

impl Cache {
    pub fn new(dir: &Path, map: &MapDescriptor) -> Option<Self> {
        let root = crate::map::cache_dir()?;
        Some(Self {
            file: root.join(map.cache_file_name()),
            key: key_for(dir, map)?,
            map: map.name.to_owned(),
        })
    }

    pub fn file(&self) -> &Path {
        &self.file
    }

    pub fn key(&self) -> u64 {
        self.key
    }

    pub fn read(&self) -> Result<Mesh> {
        let reader = BufReader::new(File::open(&self.file)?);
        self.decode(reader)
    }

    fn decode(&self, reader: impl Read) -> Result<Mesh> {
        let mut data = FrameDecoder::new(reader);
        let h: Header = bincode::options()
            .with_limit(2 << 20)
            .deserialize_from(&mut data)?;
        ensure!(h.map == self.map, "Map cache belongs to another map");
        ensure!(h.key == self.key, "Map or material package changed");
        ensure!(
            (1..=16_000_000).contains(&h.vertices)
                && (3..=64_000_000).contains(&h.indices)
                && h.indices.is_multiple_of(3)
                && !h.batches.is_empty(),
            "Invalid cached mesh sizes"
        );
        let mut vertices = vec![bytemuck::Zeroable::zeroed(); h.vertices];
        let mut indices = vec![0u32; h.indices];
        let mut steps = vec![0u8; h.vertices];
        data.read_exact(bytemuck::cast_slice_mut(&mut vertices))?;
        data.read_exact(bytemuck::cast_slice_mut(&mut indices))?;
        data.read_exact(&mut steps)?;
        let mut tail = [0; 4];
        data.read_exact(&mut tail)?;
        ensure!(
            tail == *b"DONE" && data.read(&mut tail)? == 0,
            "Invalid map footer"
        );
        let names: Vec<_> = h
            .names
            .iter()
            .map(|n| crate::surfaces::step_name(n))
            .collect();
        ensure!(
            indices.iter().all(|&i| (i as usize) < h.vertices)
                && steps.iter().all(|&i| (i as usize) < names.len()),
            "Invalid cached map index"
        );
        let mut batches = Vec::with_capacity(h.batches.len());
        for (center, radius, start, count) in h.batches {
            ensure!(
                start >= 0 && count > 0 && start as usize + count as usize <= indices.len(),
                "Invalid cached batch"
            );
            batches.push(Batch {
                center: Vec3::from(center),
                radius,
                start,
                count,
            });
        }
        Ok(Mesh {
            vertices,
            indices,
            batches,
            steps,
            names,
            textures: h.textures,
            details: h.details,
        })
    }

    pub fn write(&self, mesh: &Mesh) -> Result<()> {
        let tmp = self
            .file
            .with_extension(format!("{}.tmp", std::process::id()));
        fs::create_dir_all(self.file.parent().unwrap())?;
        let result = (|| -> Result<()> {
            let mut writer = BufWriter::new(File::create(&tmp)?);
            self.encode(mesh, &mut writer)?;
            writer.flush()?;
            drop(writer);
            fs::rename(&tmp, &self.file)?;
            Ok(())
        })();
        if result.is_err() {
            let _ = fs::remove_file(tmp);
        }
        result
    }

    fn encode(&self, mesh: &Mesh, writer: impl Write) -> Result<()> {
        let mut data =
            FrameEncoder::with_frame_info(FrameInfo::new().content_checksum(true), writer);
        let h = Header {
            map: self.map.clone(),
            key: self.key,
            vertices: mesh.vertices.len(),
            indices: mesh.indices.len(),
            batches: mesh
                .batches
                .iter()
                .map(|b| (b.center.to_array(), b.radius, b.start, b.count))
                .collect(),
            names: mesh.names.iter().map(|s| s.to_string()).collect(),
            textures: mesh.textures.clone(),
            details: mesh.details.clone(),
        };
        bincode::options().serialize_into(&mut data, &h)?;
        data.write_all(bytemuck::cast_slice(&mesh.vertices))?;
        data.write_all(bytemuck::cast_slice(&mesh.indices))?;
        data.write_all(&mesh.steps)?;
        data.write_all(b"DONE")?;
        data.finish()?;
        Ok(())
    }
}

/// Cache key derived from the map package, optional shared `pak01_dir.vpk` and
/// static preprocessing version. Missing map VPK metadata disables the cache.
fn key_for(dir: &Path, map: &MapDescriptor) -> Option<u64> {
    let mut h = DefaultHasher::new();
    // Bump when layout or preprocessing changes, even for equal-size vertices.
    (
        5u32,
        size_of::<Vertex>(),
        map.name,
        dir.canonicalize().ok()?,
    )
        .hash(&mut h);
    for path in [map.vpk_path(), crate::map::PAK01.to_owned()] {
        match dir.join(&path).metadata() {
            Ok(meta) => {
                (true, meta.len(), meta.modified().ok()?).hash(&mut h);
            }
            Err(_) if path == crate::map::PAK01 => {
                // Partial installs can still build/read a geometry cache without pak01.
                (false, 0u64, 0u8).hash(&mut h);
            }
            Err(_) => return None,
        }
    }
    Some(h.finish())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::map;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let nonce = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "dust-replay-cache-{name}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn cache_preserves_layer_order_and_rejects_stale_or_damaged_buffers() -> Result<()> {
        let mut cache = Cache {
            file: PathBuf::new(),
            key: 42,
            map: "de_dust2".into(),
        };
        let mesh = Mesh {
            vertices: vec![bytemuck::Zeroable::zeroed(); 3],
            indices: vec![0, 1, 2],
            batches: vec![Batch {
                center: Vec3::X,
                radius: 5.,
                start: 0,
                count: 3,
            }],
            steps: vec![0, 1, 0],
            names: vec!["Sand", "Wood_Crate"],
            textures: vec!["wall".into(), "stone".into()],
            details: HashSet::from([1]),
        };
        let mut bytes = vec![];
        cache.encode(&mesh, &mut bytes)?;
        let decoded = cache.decode(bytes.as_slice())?;
        assert_eq!(decoded.textures, mesh.textures);
        assert_eq!(decoded.names, mesh.names);
        assert_eq!(decoded.steps, mesh.steps);
        assert_eq!(decoded.details, mesh.details);
        assert_eq!(decoded.indices, mesh.indices);
        cache.key += 1;
        assert!(cache.decode(bytes.as_slice()).is_err());
        cache.key -= 1;
        let map = cache.map.clone();
        cache.map = "de_inferno".into();
        assert!(cache.decode(bytes.as_slice()).is_err());
        cache.map = map;
        assert!(cache.decode(&bytes[..bytes.len() / 2]).is_err());
        *bytes.last_mut().unwrap() ^= 1;
        assert!(cache.decode(bytes.as_slice()).is_err());
        Ok(())
    }

    #[test]
    fn cache_keys_are_map_specific_and_tolerate_missing_pak01() {
        let tmp = TempDir::new("keys");
        let csgo = tmp.0.join("csgo");
        fs::create_dir_all(csgo.join("maps")).unwrap();
        fs::write(csgo.join("maps/de_dust2.vpk"), b"dust2").unwrap();
        fs::write(csgo.join("maps/de_inferno.vpk"), b"inferno").unwrap();
        let dust2 = map::descriptor("de_dust2").unwrap();
        let inferno = map::descriptor("de_inferno").unwrap();
        let missing = map::descriptor("de_nuke").unwrap();
        let k1 = key_for(&csgo, dust2).unwrap();
        let k2 = key_for(&csgo, inferno).unwrap();
        assert_ne!(k1, k2);
        assert!(key_for(&csgo, missing).is_none());
        // The shared pak01 package changes the key when it appears.
        fs::write(csgo.join(crate::map::PAK01), b"pak").unwrap();
        let k3 = key_for(&csgo, dust2).unwrap();
        assert_ne!(k1, k3);
        // Changing the map package also invalidates its cache.
        fs::write(csgo.join("maps/de_dust2.vpk"), b"dust2-changed").unwrap();
        let k4 = key_for(&csgo, dust2).unwrap();
        assert_ne!(k3, k4);
    }
}
