//! Phase 20 — the rule this phase installs, enforced against the source.
//!
//! On Linux a **sync** `#[tauri::command]` runs on the thread that drives the GTK/WebKitGTK
//! event loop. Anything it waits for — a `statvfs` on an unreachable mount, a `pkexec` dialog,
//! a Docker socket that does not answer — is time the window cannot repaint, which is what made
//! GNOME offer "Force Quit / Wait" when the Disk tab was opened.
//!
//! So:
//!
//! > A `#[tauri::command]` may be sync **only** if its body touches no file, no socket, no
//! > subprocess and no unbounded data structure — i.e. it reads or writes bounded in-memory
//! > state.
//!
//! Four commands pass that rule and are listed in [`INSTANT`] below, each with the reason. Every
//! other command must be `async fn`. This test reads the crate's own source rather than its
//! symbols, because "is this function async" is a property of the declaration and there is no
//! runtime handle on a `#[tauri::command]` to ask.
//!
//! Adding a new blocking command as sync turns this test red. That is the point: the freeze was
//! not one careless line, it was fifty commands written before anyone had noticed the rule, and
//! nothing but a test keeps the fifty-first from joining them.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// The commands allowed to stay sync, and why.
///
/// Each entry is also required to carry its justification *in the source*, next to the command
/// itself — a reviewer reading `disk.rs` should not have to find this file to learn why one
/// command in it breaks the pattern of the others.
const INSTANT: &[(&str, &str)] = &[
    ("cancel_disk_scan", "one atomic store"),
    ("disk_scan_progress", "two atomic loads"),
    (
        "started_at_epoch",
        "arithmetic on values read once at start-up",
    ),
    (
        "stop_container_stream",
        "a mutex and an atomic store on a bounded registry",
    ),
];

/// The phrase every sync command must carry, so the exemption is deliberate and legible.
const JUSTIFICATION: &str = "**Deliberately not async**";

/// One `#[tauri::command]` as it appears in the source.
#[derive(Debug)]
struct Command {
    name: String,
    file: String,
    is_async: bool,
    /// The doc comment and attribute block above it, where a sync command's justification lives.
    preamble: String,
}

fn src_dir() -> PathBuf {
    // CARGO_MANIFEST_DIR is `src-tauri`, whatever the working directory happens to be — this
    // test is registered from that crate's Cargo.toml.
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src")
}

/// Every `#[tauri::command]` in the crate, with the signature that follows it.
fn commands() -> Vec<Command> {
    let mut found = Vec::new();

    let mut files: Vec<PathBuf> = std::fs::read_dir(src_dir())
        .expect("the crate's src directory is readable")
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "rs"))
        .collect();
    files.sort();

    assert!(
        !files.is_empty(),
        "no source files found under {}",
        src_dir().display()
    );

    for path in files {
        let text = std::fs::read_to_string(&path).expect("a source file is readable");
        let file = path
            .file_name()
            .expect("a source file has a name")
            .to_string_lossy()
            .into_owned();
        let lines: Vec<&str> = text.lines().collect();

        for (index, line) in lines.iter().enumerate() {
            if !line.trim_start().starts_with("#[tauri::command") {
                continue;
            }

            // The signature is the first `fn` line after the attribute; anything between the
            // two is a further attribute, which none of these commands have today but which
            // this walk should survive rather than mis-read.
            let signature = lines[index + 1..]
                .iter()
                .find(|line| line.contains("fn "))
                .unwrap_or_else(|| panic!("a #[tauri::command] in {file} has no fn after it"));

            let name = signature
                .split("fn ")
                .nth(1)
                .and_then(|rest| rest.split(['(', '<']).next())
                .expect("a fn line names a function")
                .trim()
                .to_string();

            // Walk back over the doc comment and any attributes above the command.
            let start = lines[..index]
                .iter()
                .rposition(|line| {
                    let trimmed = line.trim_start();
                    !(trimmed.starts_with("///") || trimmed.starts_with("#["))
                })
                .map_or(0, |last| last + 1);

            found.push(Command {
                name,
                file: file.clone(),
                is_async: signature.contains("async fn "),
                preamble: lines[start..index].join("\n"),
            });
        }
    }

    found
}

#[test]
fn every_command_is_async_unless_it_is_on_the_instant_list() {
    let instant: BTreeSet<&str> = INSTANT.iter().map(|(name, _)| *name).collect();

    let blocking_and_sync: Vec<String> = commands()
        .iter()
        .filter(|command| !command.is_async && !instant.contains(command.name.as_str()))
        .map(|command| format!("{}::{}", command.file, command.name))
        .collect();

    assert!(
        blocking_and_sync.is_empty(),
        "these #[tauri::command] functions are sync, so they run on the thread that draws the \
         window: {}\n\nMake them `async fn` and move the work onto `spawn_blocking` (see \
         src/blocking.rs), or — if the body really is bounded in-memory work — add them to \
         INSTANT in this file with the reason.",
        blocking_and_sync.join(", ")
    );
}

#[test]
fn every_sync_command_says_in_its_own_source_why_it_is_allowed_to_be() {
    let undocumented: Vec<String> = commands()
        .iter()
        .filter(|command| !command.is_async && !command.preamble.contains(JUSTIFICATION))
        .map(|command| format!("{}::{}", command.file, command.name))
        .collect();

    assert!(
        undocumented.is_empty(),
        "these sync commands do not carry the {JUSTIFICATION:?} note that explains the \
         exemption: {}",
        undocumented.join(", ")
    );
}

#[test]
fn the_instant_list_has_no_entry_for_a_command_that_no_longer_exists() {
    let commands = commands();

    let stale: Vec<&str> = INSTANT
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| !commands.iter().any(|command| command.name == *name))
        .collect();

    assert!(
        stale.is_empty(),
        "INSTANT exempts commands that are not in the source any more: {}",
        stale.join(", ")
    );
}

#[test]
fn a_command_on_the_instant_list_that_became_async_is_removed_from_it() {
    // An exemption that no longer applies is the kind of thing that stays in a list for years
    // and then quietly covers something it was never meant to.
    let commands = commands();

    let redundant: Vec<&str> = INSTANT
        .iter()
        .map(|(name, _)| *name)
        .filter(|name| {
            commands
                .iter()
                .any(|command| command.name == *name && command.is_async)
        })
        .collect();

    assert!(
        redundant.is_empty(),
        "these commands are async now and no longer need to be on INSTANT: {}",
        redundant.join(", ")
    );
}

#[test]
fn the_walk_actually_found_the_crates_commands() {
    // Every assertion above passes vacuously on an empty list, so the parse is checked too:
    // a refactor that moves the commands elsewhere must fail loudly rather than silently
    // switching the guard off.
    let commands = commands();

    assert!(
        commands.len() > 40,
        "only {} commands were found; the parse in this test has probably stopped matching the \
         source",
        commands.len()
    );

    assert!(
        commands
            .iter()
            .any(|c| c.name == "list_filesystems" && c.is_async),
        "list_filesystems — the command this phase started from — was not found as an async \
         command"
    );
}
