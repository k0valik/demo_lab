// Prints a texture's size/format or the parse error.
// usage: tex <game dir> <texture path> <map name>
use heatel::{DirSource, Vpk};
fn main() -> anyhow::Result<()> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let map = a.get(2).ok_or_else(|| {
        anyhow::anyhow!("usage: tex <game dir> <texture path> <map name> (e.g. de_dust2)")
    })?;
    let map_vpk = format!("maps/{}.vpk", crate_map_name(map)?);
    let src = DirSource::new(&a[0]);
    for vpk in ["pak01_dir.vpk".to_owned(), map_vpk] {
        let Ok(pak) = Vpk::open(&src, &vpk) else {
            continue;
        };
        if let Ok(b) = pak.read_file(&src, &a[1]) {
            println!("{vpk}: {} bytes", b.len());
            match heatel::Texture::parse(&b) {
                Ok(t) => println!(
                    "{}x{} {:?} mips {}",
                    t.width(),
                    t.height(),
                    t.format(),
                    t.mips().len()
                ),
                Err(e) => println!("err {e}"),
            }
            if let Ok(r) = heatel::Resource::parse(&b)
                && let Some(d) = r.block(b"DATA")
            {
                println!("DATA head {:?}", &d[..d.len().min(40)]);
            }
        }
    }
    Ok(())
}

fn crate_map_name(raw: &str) -> anyhow::Result<String> {
    let name = raw.trim().to_ascii_lowercase();
    let name = name.strip_prefix("maps/").unwrap_or(&name);
    let name = name.strip_suffix(".vpk").unwrap_or(name);
    anyhow::ensure!(
        !name.is_empty()
            && name.len() <= 64
            && name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_' || b == b'-'),
        "invalid map name {raw:?}"
    );
    Ok(name.to_owned())
}
