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
}

fn trial(folder: &Path, seed: u32, scope: Scope) -> io::Result<()> {
    let path = folder.join(format!("{seed}.json.partial"));
    let mut node = Command::new("node");
    node.args(["--max-old-space-size=512", "tests/stress.mts"])
        .arg(format!("--seed={seed}"));
    if matches!(scope, Scope::Long | Scope::Variable) {
        node.arg("--long");
    }
    if matches!(scope, Scope::Variable) {
        node.arg("--case=variable");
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
fn main() -> io::Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let scope = match args.as_slice() {
        [_, _] => Scope::Short,
        [_, _, mode] if mode == "--long" => Scope::Long,
        [_, _, mode] if mode == "--variable" => Scope::Variable,
        _ => return Err(Error::other(
            "Use rust-script tests/sweep.rs FIRST_SEED WORKERS [--long|--variable] in the recorder package.",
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
            match thread::Builder::new().spawn_scoped(pool, move || trial(dir, seed, scope)) {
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
