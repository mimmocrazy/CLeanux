//! Found on a real Bluefin: programs of the system started from the AppImage loaded its older
//! libraries, and `flatpak` and `rpm-ostree` did not start.
//!
//! One test, because it sets variables of its own process.

use std::fs;
use std::path::Path;

use cleanux_command::system_command;

#[test]
fn programs_of_the_system_do_not_see_the_bundle() {
    let bundle = "/tmp/.mount_CLeanuTest";
    std::env::set_var("APPDIR", bundle);
    std::env::set_var(
        "LD_LIBRARY_PATH",
        format!("{bundle}/usr/lib/:{bundle}/lib/:"),
    );
    std::env::set_var("PYTHONHOME", format!("{bundle}/usr/"));
    std::env::set_var("XDG_DATA_DIRS", format!("{bundle}/usr/share:/usr/share"));

    let seen = |command: &mut std::process::Command| {
        String::from_utf8(command.output().unwrap().stdout).unwrap()
    };
    // What a plain `Command` passes on, so that this test fails if the variables stop arriving.
    assert!(seen(&mut std::process::Command::new("/usr/bin/env")).contains(bundle));

    let clean = seen(system_command("/usr/bin/env").env("LC_ALL", "C"));
    assert!(!clean.contains(bundle), "{clean}");
    assert!(clean.lines().any(|line| line == "XDG_DATA_DIRS=/usr/share"));
    assert!(clean.lines().any(|line| line == "LC_ALL=C"));
}

/// Every Rust file under `folder`.
fn sources(folder: &Path, found: &mut Vec<std::path::PathBuf>) {
    for entry in fs::read_dir(folder).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            sources(&path, found);
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            found.push(path);
        }
    }
}

#[test]
fn nothing_the_user_runs_is_started_any_other_way() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut files = Vec::new();
    sources(&root.join("src-tauri/src"), &mut files);
    for entry in fs::read_dir(root.join("crates")).unwrap().flatten() {
        // The helper runs as root through pkexec, which gives it its own environment.
        if !["cleanux-helper", "cleanux-command"].contains(&entry.file_name().to_str().unwrap()) {
            sources(&entry.path().join("src"), &mut files);
        }
    }
    assert!(files.len() > 30, "only {} files found", files.len());

    let started: Vec<_> = files
        .iter()
        .filter(|file| {
            fs::read_to_string(file).unwrap().lines().any(|line| {
                // `system_command(` is written in small letters.
                !line.trim_start().starts_with("//") && line.contains("Command::new(")
            })
        })
        .collect();
    assert!(
        started.is_empty(),
        "start these with system_command: {started:?}"
    );
}
