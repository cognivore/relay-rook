#!/usr/bin/env rust-script
//! ```cargo
//! [dependencies]
//! anyhow = "=1.0.102"
//! roxmltree = "=0.20.0"
//! ```

use anyhow::{bail, ensure, Context, Result};
use std::{
    process::Command,
    thread::sleep,
    time::{Duration, Instant},
};

#[derive(Clone, Copy)]
enum Trial {
    Three,
    Away,
    Drop,
    Gap,
    Motion,
}

impl Trial {
    fn requested() -> Result<Self> {
        match std::env::args().nth(1).as_deref() {
            Some("three") => Ok(Self::Three),
            Some("away") => Ok(Self::Away),
            Some("drop") => Ok(Self::Drop),
            Some("gap") => Ok(Self::Gap),
            Some("motion") => Ok(Self::Motion),
            _ => bail!("Select three, motion, away, drop or gap. No emulator was touched."),
        }
    }
}

struct Emulator(&'static str);
const CLIENT: Emulator = Emulator("emulator-5694");
const BOARD: Emulator = Emulator("emulator-5696");
const APP: &str = "me.fere.rookscore/.ScoreActivity";
const LAB: &str = "me.fere.rooklab/.LabActivity";

impl Emulator {
    fn call(&self, args: &[&str]) -> Result<String> {
        let data = Command::new("adb")
            .args(["-P", "5077", "-s", self.0])
            .args(args)
            .output()
            .with_context(|| format!("Start adb for {}", self.0))?;
        ensure!(
            data.status.success(),
            "{} command {args:?} ended with {}. Check the dedicated emulator.",
            self.0,
            data.status
        );
        String::from_utf8(data.stdout).context("Read emulator command output")
    }
    fn require(&self, expected: &str) -> Result<()> {
        let name = self.call(&["emu", "avd", "name"])?;
        ensure!(
            name.lines().next() == Some(expected)
                && self.call(&["shell", "getprop", "ro.hardware"])?.trim() == "ranchu",
            "This test only operates on the dedicated {expected} Android emulator."
        );
        ensure!(
            self.call(&["shell", "settings", "get", "global", "bluetooth_on"])?
                .trim()
                == "1",
            "Enable Bluetooth on the dedicated {expected} emulator."
        );
        Ok(())
    }
    fn launch(&self, component: &str, fresh: bool, fixture: Option<Trial>) -> Result<()> {
        let mut args = vec!["shell", "am", "start", "-W"];
        if fresh {
            args.push("-S");
        }
        args.extend(["-n", component]);
        match fixture {
            Some(Trial::Away | Trial::Drop) => args.extend(["--ez", "interrupt", "true"]),
            Some(Trial::Gap) => args.extend(["--ez", "gap", "true"]),
            Some(Trial::Motion) => args.extend(["--ez", "motion", "true"]),
            Some(Trial::Three) | None => {}
        }
        let reply = self.call(&args)?;
        ensure!(
            reply.contains("Status: ok"),
            "The {component} test launch did not complete."
        );
        Ok(())
    }
}

struct Item {
    label: String,
    x: u32,
    y: u32,
}

enum Snapshot {
    Ready(Vec<Item>),
    Unavailable { bytes: usize, reason: &'static str },
}

fn screen() -> Result<Snapshot> {
    let source = CLIENT.call(&["exec-out", "uiautomator", "dump", "/dev/tty"])?;
    let Some((_, body)) = source.split_once("<hierarchy") else {
        // Android can replace an accessibility root while a page is changing.
        // Poll the same screen again. Never repeat an input action.
        let reason = if source.contains("idle state") {
            "the device was still busy"
        } else if source.contains("null root") {
            "Android had no accessibility root"
        } else {
            "the response contained no view tree"
        };
        return Ok(Snapshot::Unavailable {
            bytes: source.len(),
            reason,
        });
    };
    let (xml, _) = body
        .split_once("</hierarchy>")
        .context("Truncated Android view tree")?;
    let page = format!("<hierarchy{xml}</hierarchy>");
    let doc = roxmltree::Document::parse(&page).context("Read Android UI elements")?;
    let mut items = Vec::new();
    for row in doc
        .descendants()
        .filter(|n| n.attribute("package") == Some("me.fere.rookscore"))
    {
        let Some(label) = row.attribute("text").filter(|s| !s.is_empty()) else {
            continue;
        };
        let bounds = row.attribute("bounds").context("Missing UI bounds")?;
        let box_: Vec<u32> = bounds
            .split([',', '[', ']'])
            .filter(|s| !s.is_empty())
            .map(str::parse)
            .collect::<Result<_, _>>()
            .context("Read element bounds")?;
        if let [l, t, r, b] = &box_[..] {
            items.push(Item {
                label: label.to_owned(),
                x: l.midpoint(*r),
                y: t.midpoint(*b),
            });
        }
    }
    Ok(Snapshot::Ready(items))
}

fn wait_for(label: &str, select: impl Fn(&str) -> bool) -> Result<Vec<Item>> {
    let until = Instant::now() + Duration::from_secs(20);
    let mut missed = 0;
    let mut problem = None;
    while Instant::now() < until {
        match screen()? {
            Snapshot::Ready(items) => {
                if items.iter().any(|i| select(&i.label)) {
                    if missed > 0 {
                        println!("Recovered {label} after {missed} unavailable screen reads.");
                    }
                    return Ok(items);
                }
            }
            Snapshot::Unavailable { bytes, reason } => {
                missed += 1;
                problem = Some((bytes, reason));
                if missed == 3 {
                    break;
                }
                sleep(Duration::from_millis(120));
            }
        }
    }
    if let Some((bytes, reason)) = problem {
        bail!("Unable to verify {label}. {missed} screen reads failed. Last response was {bytes} bytes and {reason}. No input was repeated.");
    }
    bail!(
        "The recorder never showed {label}. Check the emulator display and Bluetooth permissions."
    );
}
fn press(label: &str, select: impl Fn(&str) -> bool) -> Result<()> {
    let items = wait_for(label, &select)?;
    let target = items
        .iter()
        .find(|i| select(&i.label))
        .context("The selected UI element disappeared")?;
    CLIENT.call(&[
        "shell",
        "input",
        "tap",
        &target.x.to_string(),
        &target.y.to_string(),
    ])?;
    Ok(())
}

fn wait_fixture(pid: &str, message: &str) -> Result<()> {
    let until = Instant::now() + Duration::from_secs(12);
    while Instant::now() < until {
        let log = BOARD.call(&[
            "logcat",
            "-d",
            "-v",
            "brief",
            "--pid",
            pid,
            "-s",
            "RookLab:I",
        ])?;
        ensure!(
            !log.contains("Test stopped"),
            "Virtual board rejected the discovery or reporting sequence."
        );
        if log.contains(message) {
            ensure!(
                log.contains("Position subscription accepted")
                    && log.contains("Position reporting enabled"),
                "Virtual board sent frames before subscription and the reporting command."
            );
            return Ok(());
        }
        sleep(Duration::from_millis(50));
    }
    bail!("The virtual board did not reach {message:?} within 12 seconds. Check both radios.");
}

fn verify_gap(pid: &str) -> Result<()> {
    let initial = wait_for("the board before the gap", |s| s == "6 reports")?;
    ensure!(
        initial.iter().any(|r| r.label == "CONNECTED"),
        "The first six packets arrived without a live board. Check the starting connection."
    );
    CLIENT.call(&["shell", "input", "keyevent", "KEYCODE_HOME"])?;
    let until = Instant::now() + Duration::from_secs(10);
    loop {
        if let Snapshot::Ready(rows) = screen()? {
            if rows.is_empty() {
                break;
            }
        }
        ensure!(
            Instant::now() < until,
            "The recorder remained on screen. The mid-game pause was not observed."
        );
    }
    CLIENT.launch(APP, false, None)?;
    wait_fixture(pid, "Resumed game sent.")?;
    let signed = wait_for("the offline comparison of the interrupted game", |s| {
        s.contains("histories fit.") && s.contains("Stockfish 19 Lite chose")
    })?;
    ensure!(
        signed.iter().any(|r| r.label == "16 reports")
            && signed.iter().any(|r| r.label.starts_with("SIGNED BY CENTRE KINGS"))
            && !signed.iter().any(|r| r.label.contains("Check the pieces or keep playing")),
        "The reconnect must retain all 16 reports and sign with a silent estimate. Check the virtual board and the partial score."
    );
    press("Archive", |s| s == "Archive")?;
    let archive = wait_for("the partial result in the archive", |s| {
        s.contains("half-moves ·")
    })?;
    ensure!(
        archive.iter().find(|r| r.label.contains("half-moves ·")).is_some_and(|r|
            r.label.contains("5 half-moves ·") && r.label.ends_with(" 0-1")),
        "Only the five moves up to Qa6 were established. Check the saved move count and Black's win."
    );
    println!("Four missed moves and a lifted pawn. The signed 0-1 kept five agreed half-moves.");
    press("Disconnect", |s| s == "Disconnect")
}

fn verify_interrupted(away: bool) -> Result<()> {
    if away {
        CLIENT.call(&["shell", "input", "keyevent", "KEYCODE_HOME"])?;
    } else {
        let result = BOARD.call(&["shell", "svc", "bluetooth", "disable"])?;
        ensure!(
            result.contains("Success"),
            "Virtual board radio did not turn off."
        );
    }
    sleep(Duration::from_millis(3900));
    if away {
        CLIENT.launch(APP, false, None)?;
    }
    let expected = if away { "11 reports" } else { "10 reports" };
    let rows = wait_for("the interrupted game", |s| s == expected)?;
    ensure!(
        !rows.iter().any(|r| r.label.starts_with("SIGNED")
            || r.label == "Result recorded"
            || r.label == "Signing result"),
        "A broken hold signed the game or continued counting."
    );
    ensure!(
        if away {
            rows.iter().any(|r| r.label == "CONNECTED")
        } else {
            rows.iter().any(|r| {
                r.label == "PAUSED"
                    || r.label.contains("disconnected")
                    || r.label.contains("finish connecting")
                    || r.label == "LINK LOST"
            })
        },
        "Expected a visible loss or a fresh automatic connection on foreground return."
    );
    press("Archive", |s| s == "Archive")?;
    let state = wait_for("an open six-ply score", |s| {
        s.contains("6 half-moves") && s.ends_with(" Open")
    })?;
    ensure!(
        state
            .iter()
            .find(|i| i.label.contains("half-moves ·"))
            .is_some_and(|i| i.label.ends_with(" Open")),
        "The latest archive row should be open after the interruption."
    );
    if away {
        press("Disconnect", |s| s == "Disconnect")?;
    }
    println!("The six-ply score stayed open after the hold was interrupted.");
    Ok(())
}

fn three_games() -> Result<()> {
    wait_for("third game", |s| s == "11 reports")?;
    wait_for("third signature", |s| {
        s.starts_with("SIGNED BY CENTRE KINGS")
    })?;
    for (index, moves) in [
        &["e4", "c5", "Nc3"][..],
        &["e4", "e5", "Nf3", "Nc6"],
        &["e4", "e5", "Bc4", "Nc6", "Bxf7+", "Kxf7"],
    ]
    .into_iter()
    .enumerate()
    {
        press("Archive", |s| s == "Archive")?;
        let rows = wait_for("three scores", |s| s.contains("half-moves ·"))?;
        let archived = rows
            .iter()
            .filter(|r| r.label.contains("half-moves ·"))
            .nth(index)
            .context("One or more scores are missing")?;
        ensure!(
            archived
                .label
                .contains(&format!("{} half-moves ·", moves.len()))
                && archived.label.ends_with(" 1-0"),
            "The archived game has a different result or move count."
        );
        CLIENT.call(&[
            "shell",
            "input",
            "tap",
            &archived.x.to_string(),
            &archived.y.to_string(),
        ])?;
        let view = wait_for("signed game replay", |s| {
            s.starts_with("SIGNED BY CENTRE KINGS")
        })?;
        let signature = view
            .iter()
            .find(|r| r.label.starts_with("SIGNED BY CENTRE KINGS"))
            .context("Missing receipt")?;
        let signed: f32 = signature
            .label
            .split('·')
            .nth(1)
            .context("No signing timer")?
            .trim()
            .trim_end_matches(" S")
            .parse()?;
        ensure!(signed >= 3.0 && signed < 4.0, "Unexpected hold {signed} s");
        let offset = view
            .iter()
            .position(|r| r.label == "1.")
            .context("Missing move list")?;
        let actual: Vec<_> = view
            .iter()
            .skip(offset)
            .filter(|r| {
                !r.label.ends_with('.')
                    && !matches!(
                        r.label.as_str(),
                        "revised" | "displaced" | "restored" | "inferred" | "overlap" | "reviewed"
                    )
            })
            .take(moves.len())
            .map(|r| r.label.as_str())
            .collect();
        ensure!(
            actual == moves,
            "Game {} has unexpected moves {actual:?}",
            3 - index
        );
        println!(
            "Game {}, {}. Held {:.2} s.",
            3 - index,
            actual.join(" "),
            signed
        );
    }
    press("Disconnect", |s| s == "Disconnect")
}

fn main() -> Result<()> {
    let mode = Trial::requested()?;
    CLIENT.require("RookScoreAPI36")?;
    BOARD.require("RookLabAPI36")?;
    CLIENT.launch(APP, true, None)?;
    BOARD.launch(LAB, true, Some(mode))?;
    let pid = BOARD.call(&["shell", "pidof", "me.fere.rooklab"])?;
    ensure!(
        pid.trim().parse::<u32>().is_ok(),
        "The emulator-only board app must be running."
    );
    press("Connect Pro", |s| s == "Connect Pro")?;
    press("the virtual board", |s| s.starts_with("Chessnut Pro 1 "))?;
    let first = match mode {
        Trial::Motion => "Holding an unexplained position.",
        Trial::Gap => "First five moves sent.",
        _ => "Game 1 sent.",
    };
    wait_fixture(pid.trim(), first)?;
    match mode {
        Trial::Three => three_games(),
        Trial::Motion => {
            let warning = wait_for("a live board warning", |s| {
                s.contains("Check the pieces or keep playing")
            })?;
            ensure!(
                !warning.iter().any(|r| r.label.contains("No warning sound")),
                "The WebView was unable to start its audio output."
            );
            wait_fixture(pid.trim(), "Game 1 sent.")?;
            let ready = wait_for("the recovered six-ply game", |s| s == "21 reports")?;
            ensure!(
                !ready
                    .iter()
                    .any(|r| r.label.contains("Check the pieces or keep playing")),
                "The warning remained after recovery."
            );
            println!("The live warning appeared and cleared before signing.");
            three_games()
        }
        Trial::Gap => verify_gap(pid.trim()),
        Trial::Away => verify_interrupted(true),
        Trial::Drop => {
            let check = verify_interrupted(false);
            let restored = BOARD.call(&["shell", "svc", "bluetooth", "enable"]);
            let recovered = restored.is_ok_and(|s| s.contains("Success"));
            check.with_context(|| {
                format!("Radio shutdown trial. Virtual radio re-enabled: {recovered}")
            })?;
            ensure!(
                recovered,
                "The trial passed but the virtual board radio needs re-enabling."
            );
            Ok(())
        }
    }
}
