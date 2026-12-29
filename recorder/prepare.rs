#!/usr/bin/env rust-script
//! ```cargo
//! [dependencies]
//! anyhow = "=1.0.102"
//! serde = {version="1",features=["derive"]}
//! serde_json = "1"
//! sha2 = "=0.10.9"
//! resvg = {version="=0.45.1",default-features=false}
//! png = "=0.17.16"
//! ```

use anyhow::{ensure, Context, Result};
use resvg::{tiny_skia, usvg};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{fs, path::Path, process::Command};
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Wire {
    protocol: String,
    service: String,
    command: String,
    notify: String,
    write: String,
    enable: [u8; 3],
    states: Vec<String>,
    max_chars: usize,
}
fn manifest() -> Result<Wire> {
    let status = Command::new("npm")
        .args(["run", "build"])
        .status()
        .context("Start the offline client build with npm")?;
    ensure!(
        status.success(),
        "The app bundle was not produced. npm ended with {status}."
    );
    let output = Command::new("node")
        .arg("wire.mts")
        .output()
        .context("Read the application wire contract with Node")?;
    ensure!(output.status.success(),"Node could not describe the app protocol. Run node wire.mts to inspect the failure. Exit {}",output.status);
    let w: Wire =
        serde_json::from_slice(&output.stdout).context("Parse the app protocol declarations")?;
    ensure!(w.protocol=="rook/1"&&w.max_chars==32*1024*1024&&w.enable==[33,1,0],"The native package must use rook/1 with the position reporting command and 32 MiB export limit.");
    ensure!(
        !w.states.is_empty()
            && w.states
                .iter()
                .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_lowercase())),
        "A device phase cannot be represented by a native identifier."
    );
    for id in [&w.service, &w.command, &w.notify, &w.write] {
        ensure!(
            id.len() == 36
                && id
                    .bytes()
                    .enumerate()
                    .all(|(i, b)| if [8, 13, 18, 23].contains(&i) {
                        b == b'-'
                    } else {
                        b.is_ascii_hexdigit()
                    }),
            "Expected a Bluetooth UUID in the source protocol."
        );
    }
    Ok(w)
}
fn write(path: impl AsRef<Path>, body: impl AsRef<[u8]>) -> Result<()> {
    fs::write(path.as_ref(), body)
        .with_context(|| format!("Write generated asset {}", path.as_ref().display()))
}
fn icons(out: &Path) -> Result<()> {
    let artwork = fs::read_to_string("app/rook.svg").context("Read the Rook Score vector mark")?;
    let opt = usvg::Options::default();
    let ios = usvg::Tree::from_str(&artwork.replace("rx=\"15\"", "rx=\"0\""), &opt)
        .context("Render the opaque iOS icon")?;
    let mac = usvg::Tree::from_str(&artwork, &opt).context("Render the macOS icon")?;
    for apple in ["iOS", "macOS"] {
        let catalog = out.join(format!("{apple}.xcassets"));
        let entries = catalog.join("AppIcon.appiconset");
        fs::create_dir_all(&entries).context("Create the native app icon catalogue")?;
        let info = json!({"author":"xcode","version":1});
        write(
            catalog.join("Contents.json"),
            json!({"info":info}).to_string(),
        )?;
        let mut images = Vec::new();
        let sizes: &[(u32, u32)] = if apple == "iOS" {
            &[(1024, 1)]
        } else {
            &[
                (16, 1),
                (16, 2),
                (32, 1),
                (32, 2),
                (128, 1),
                (128, 2),
                (256, 1),
                (256, 2),
                (512, 1),
                (512, 2),
            ]
        };
        for &(size, scale) in sizes {
            let n = size * scale;
            let mut pixels =
                tiny_skia::Pixmap::new(n, n).context("Reserve space for a square icon")?;
            let name = format!("rook{size}-{scale}.png");
            let path = entries.join(&name);
            let unit = n as f32 / 64.;
            if apple == "iOS" {
                resvg::render(
                    &ios,
                    tiny_skia::Transform::from_scale(unit, unit),
                    &mut pixels.as_mut(),
                );
                let rgb: Vec<_> = pixels
                    .data()
                    .chunks_exact(4)
                    .flat_map(|p| p[..3].iter().copied())
                    .collect();
                let mut encoder = png::Encoder::new(
                    fs::File::create(&path).context("Open the iOS icon output")?,
                    n,
                    n,
                );
                encoder.set_color(png::ColorType::Rgb);
                encoder.write_header()?.write_image_data(&rgb)?;
                images.push(json!({"idiom":"universal","platform":"ios","size":"1024x1024","filename":name}));
            } else {
                resvg::render(
                    &mac,
                    tiny_skia::Transform::from_row(
                        unit * 0.82,
                        0.,
                        0.,
                        unit * 0.82,
                        unit * 5.76,
                        unit * 5.76,
                    ),
                    &mut pixels.as_mut(),
                );
                pixels.save_png(&path).context("Save a rendered Mac icon")?;
                images.push(json!({"idiom":"mac","scale":format!("{scale}x"),"size":format!("{size}x{size}"),"filename":name}));
            }
        }
        write(
            entries.join("Contents.json"),
            json!({"info":info,"images":images}).to_string(),
        )?;
    }
    Ok(())
}
// Optional, separately reviewed renderer. Never fetch executable code at runtime.
const BOARD_SHA256: &str = "557f3d28f8dc96f093f3f9784ae74bce1f519ebdd6072fe0edd1045cfa4b2528";
fn board() -> Result<Vec<u8>> {
    let mut args = std::env::args_os().skip(1);
    let source = match args.next() {
        None => match fs::File::open("gm3.local") {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(e) => return Err(e).context("Open the local GM3 release in gm3.local"),
        },
        Some(flag) => {
            let path = args
                .next()
                .context("Pass --board with the local gm3.js release file.")?;
            ensure!(
                flag == "--board" && args.next().is_none(),
                "Expected only --board and the path of the reviewed gm3.js file."
            );
            fs::File::open(path).context("Open the selected GM3 board release")?
        }
    };
    let mut bytes = Vec::new();
    use std::io::Read;
    source
        .take(1_750_001)
        .read_to_end(&mut bytes)
        .context("Read the offline GM3 board release")?;
    let observed = format!("{:x}", Sha256::digest(&bytes));
    ensure!(bytes.len()<=1_750_000 && observed == BOARD_SHA256,
        "The renderer must be the reviewed gm3.js (SHA-256 {BOARD_SHA256}, at most 1750000 bytes). Read {} bytes with digest {observed}. No client was prepared.",bytes.len());
    bytes.extend_from_slice(b"\n;\n");
    Ok(bytes)
}
fn main() -> Result<()> {
    let board = board()?;
    let w = manifest()?;
    let out = Path::new("native-generated");
    let ui = out.join("ui");
    fs::create_dir_all(&ui).context("Prepare the isolated UI resource directory")?;
    for e in fs::read_dir(&ui)? {
        let item = e?;
        ensure!(
            item.file_type()?.is_file()
                && ["index.html", "theme.css", "rook.svg", "rook.js"]
                    .iter()
                    .any(|v| item.file_name() == *v),
            "Unexpected file in the generated UI. Rebuild from a clean generated directory."
        );
    }
    let mut combined = Sha256::new();
    for asset in ["index.html", "theme.css", "rook.svg", "rook.js"] {
        let bytes = fs::read(Path::new("app").join(asset))
            .with_context(|| format!("Read bundled {asset}"))?;
        let bytes = if asset == "rook.js" && !board.is_empty() {
            [board.as_slice(), &bytes].concat()
        } else {
            bytes
        };
        let limit = if asset == "rook.js" { 4_194_304 } else { 2_097_152 };
        ensure!(!bytes.is_empty() && bytes.len()<=limit, "The native bundle needs a nonempty {asset} up to {limit} bytes. Observed {} bytes. Rebuild with compatible assets.",bytes.len());
        combined.update(&bytes);
        write(ui.join(asset), &bytes)?;
    }
    let digest = format!("{:x}", combined.finalize());
    let mut swift = String::from("enum RookWire {\n");
    let mut java = String::from("package me.fere.rookscore;\nfinal class RookWire {\n");
    for (name, value) in [
        ("protocolID", &w.protocol),
        ("service", &w.service),
        ("command", &w.command),
        ("notifyID", &w.notify),
        ("writeID", &w.write),
        ("digest", &digest),
        (
            "startPacket",
            &"ASJYIzGFRERERAAAAAAAAAAAAAAAAAAAAAB3d3d3psmbagAA".to_owned(),
        ),
        (
            "twoPliesPacket",
            &"ASJYIzGARERERAAAUAAAAAAAAAAAAAAKAAB3d3d3BsmbagAA".to_owned(),
        ),
        (
            "resultPacket",
            &"ASJYAzGARERERAAAUAAAAAwAACAAAAAKAAB3d3d3BgmbagAA".to_owned(),
        ),
    ] {
        swift.push_str(&format!("  static let {name} = \"{value}\"\n"));
        java.push_str(&format!("  static final String {name} = \"{value}\";\n"));
    }
    let [a, b, c] = w.enable;
    let phases = w.states.join(", ");
    let max = w.max_chars;
    swift.push_str(&format!("  static let enable: [UInt8] = [{a},{b},{c}]\n  static let limit = {max}\n  enum Phase: String {{ case {phases} }}\n}}\n"));
    java.push_str(&format!("  static byte[] enable() {{ return new byte[]{{{a},{b},{c}}}; }}\n  static final int limit = {max};\n  enum Phase {{ {phases} }}\n}}\n"));
    write(out.join("RookWire.swift"), swift)?;
    fs::create_dir_all(out.join("java"))?;
    write(out.join("java/RookWire.java"), java)?;
    icons(out)?;
    println!("Prepared one offline client for three native targets. SHA-256 {digest}");
    Ok(())
}
