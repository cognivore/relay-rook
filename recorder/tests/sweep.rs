#!/usr/bin/env rust-script
use std::{
    env,
    fs::{self, File},
    io::{self, Error},
    path::Path,
    process::{Command, Stdio},
    thread,
};

#[derive(Clone, Copy)]
enum Scope {
    Short,
    Long,
    Variable,
    Blitz2024,
    Blitz2025,
    Rated { group: u8, sample: u8 },
}

#[derive(Clone, Copy)]
enum Patterns {
    All,
    Radio,
    Handling,
}

fn trial(
    folder: &Path,
    seed: u32,
    scope: Scope,
    index: u32,
    workers: u32,
    patterns: Patterns,
) -> io::Result<()> {
    let path = folder.join(format!("{seed}.json.partial"));
    let mut node = Command::new("node");
    let script = if matches!(patterns, Patterns::Handling) {
        "tests/handling.mts"
    } else {
        "tests/stress.mts"
    };
    node.args(["--max-old-space-size=512", script])
        .arg(format!("--seed={seed}"));
    match scope {
        Scope::Short => (),
        Scope::Long => {
            node.arg("--long");
        }
        Scope::Variable => {
            node.args(["--long", "--case=variable"]);
        }
        Scope::Rated { group, sample } => {
            node.arg(format!("--rated={group}:{sample}"))
                .arg(format!("--split={index}/{workers}"));
        }
        Scope::Blitz2024 | Scope::Blitz2025 => {
            let year = if matches!(scope, Scope::Blitz2024) {
                2024
            } else {
                2025
            };
            node.arg(format!("--blitz={year}"))
                .arg(format!("--split={index}/{workers}"));
        }
    }
    match patterns {
        Patterns::Radio => {
            node.arg("--radio");
        }
        Patterns::Handling => {
            node.arg("--measure");
        }
        Patterns::All => (),
    }
    let status = node
        .stdin(Stdio::null())
        .stdout(File::create_new(&path)?)
        .status()?;
    if !status.success() {
        return Err(Error::other(format!(
            "Stress test exited with {status}. The partial output is excluded."
        )));
    }
    fs::rename(&path, folder.join(format!("{seed}.json")))?;
    Ok(())
}
fn rated(mode: &str) -> io::Result<Scope> {
    let (group, sample) = match mode.as_bytes() {
        [g @ b'0'..=b'3'] => (*g - b'0', 1),
        [g @ b'0'..=b'3', b':', b'1', b'0'] => (*g - b'0', 10),
        [g @ b'0'..=b'3', b':', n @ b'1'..=b'9'] => (*g - b'0', *n - b'0'),
        _ => return Err(Error::other(
            "Choose a rating group from 0 to 3 and an optional sample from 1 to 10, for example --rated=2:3. No trials started.",
        )),
    };
    Ok(Scope::Rated { group, sample })
}
fn main() -> io::Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let (input, patterns) = match args.as_slice() {
        [base @ .., mode] if mode == "--radio" => (base, Patterns::Radio),
        [base @ .., mode] if mode == "--handling" => (base, Patterns::Handling),
        other => (other, Patterns::All),
    };
    let scope = match input {
        [_, _] if !matches!(patterns, Patterns::Handling) => Scope::Short,
        [_, _, mode] if mode == "--long" && !matches!(patterns, Patterns::Handling) => Scope::Long,
        [_, _, mode] if mode == "--variable" && matches!(patterns, Patterns::All) => Scope::Variable,
        [_, _, mode] if mode == "--blitz=2024" => Scope::Blitz2024,
        [_, _, mode] if mode == "--blitz=2025" => Scope::Blitz2025,
        [_, _, mode] if matches!(patterns, Patterns::Handling) && mode.starts_with("--rated=") => {
            rated(&mode["--rated=".len()..])?
        }
        _ => return Err(Error::other(
            "Use rust-script tests/sweep.rs FIRST_SEED WORKERS [--long|--blitz=2024|--blitz=2025] [--radio] or use --variable alone. For drag and latency measurements select a Blitz edition or --rated=0 through --rated=3 and --handling.",
        )),
    };
    let first = args[0].parse::<u32>().map_err(|e| {
        Error::other(format!(
            "The first seed must be an unsigned 32-bit decimal integer. {e}"
        ))
    })?;
    let workers = args[1]
        .parse::<u32>()
        .map_err(|e| Error::other(format!("Choose 1 to 16 workers. {e}")))?;
    if !(1..=16).contains(&workers) {
        return Err(Error::other(format!(
            "Choose 1 to 16 workers. Requested {workers}. No trials started."
        )));
    }
    let folder = std::path::PathBuf::from(format!("sweep-{first}"));
    fs::create_dir(&folder).map_err(|e| {
        Error::other(format!(
            "Unable to create {}. Earlier results will not be overwritten. {e}",
            folder.display()
        ))
    })?;
    let mut issues = Vec::new();
    thread::scope(|pool| {
        let mut pending = Vec::new();
        for i in 0..workers {
            let seed = first.wrapping_add(i.wrapping_mul(0x9e3779b1));
            let dir = &folder;
            match thread::Builder::new()
                .spawn_scoped(pool, move || trial(dir, seed, scope, i, workers, patterns))
            {
                Ok(job) => pending.push((seed, job)),
                Err(e) => issues.push(format!("Could not start seed {seed}. {e}")),
            }
        }
        for (seed, handle) in pending {
            match handle.join() {
                Ok(Ok(())) => println!("Completed seed {seed}"),
                Ok(Err(e)) => issues.push(format!("Seed {seed} failed. {e}")),
                Err(_) => issues.push(format!(
                    "The worker for seed {seed} stopped unexpectedly. Check its partial output."
                )),
            }
        }
    });
    if issues.is_empty() {
        Ok(())
    } else {
        Err(Error::other(format!(
            "The sweep is incomplete. {}",
            issues.join(" ")
        )))
    }
}
