//! Phase 1 — resolving `.desktop` files into names and icons.
//!
//! Runs against a small corpus under `tests/phase-1/fixtures/applications/`, copied from a
//! real system. Nothing reads the machine's actual application directories.

use std::path::{Path, PathBuf};

use cleanux_procs::desktop::{exec_binary_name, parse_desktop_entry};
use cleanux_procs::DesktopIndex;

fn corpus() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/phase-1/fixtures/applications")
}

/// System directories first, the user's last: XDG precedence order.
///
/// `user-override` is a synthetic directory holding a user copy of a system entry, kept
/// separate so only the precedence test sees it.
fn index() -> DesktopIndex {
    let base = corpus();
    DesktopIndex::from_dirs(&[
        base.join("system"),
        base.join("snap"),
        base.join("flatpak"),
        base.join("user"),
        base.join("user-override"),
    ])
}

#[test]
fn reads_name_and_icon_from_a_real_entry() {
    let index = index();

    let claude = index
        .by_id("com.anthropic.Claude")
        .expect("the Claude entry is missing");

    assert!(claude.name.starts_with("Claude"));
    assert_eq!(claude.icon.as_deref(), Some("claude-desktop"));
}

#[test]
fn stops_at_the_first_group() {
    // Claude's entry declares [Desktop Action new-chat] with Name=New chat. Reading past
    // the first group would label the application "New chat" — wrong in a way that looks
    // plausible enough to ship unnoticed.
    let index = index();

    let claude = index.by_id("com.anthropic.Claude").unwrap();

    assert!(
        !claude.name.contains("New chat"),
        "an action group's name leaked into the application name: {}",
        claude.name
    );
}

#[test]
fn a_user_entry_overrides_the_system_one() {
    // XDG precedence: the user's own directory wins.
    let index = index();

    let claude = index.by_id("com.anthropic.Claude").unwrap();

    assert_eq!(claude.name, "Claude (user override)");
}

#[test]
fn finds_an_entry_by_its_startup_wm_class() {
    let index = index();

    let entry = index
        .by_wm_class("com.anthropic.Claude")
        .expect("StartupWMClass lookup failed");

    assert_eq!(entry.id, "com.anthropic.Claude");
}

#[test]
fn finds_an_entry_by_executable_name() {
    let index = index();

    let entry = index
        .by_executable(Path::new("/usr/lib/claude-desktop/claude-desktop"))
        .expect("executable lookup failed");

    assert_eq!(entry.id, "com.anthropic.Claude");
}

#[test]
fn no_display_entries_are_flagged() {
    // Plumbing entries are not applications the user launched.
    let index = index();

    let hidden = index.by_id("hidden-helper").expect("fixture entry missing");

    assert!(hidden.no_display);
}

#[test]
fn entries_iterates_every_indexed_entry_exactly_once() {
    // Five distinct ids across the five fixture directories: the user override replaces
    // rather than duplicates the system Claude entry.
    let index = index();

    let mut ids: Vec<&str> = index.entries().map(|entry| entry.id.as_str()).collect();
    ids.sort_unstable();

    assert_eq!(
        ids,
        vec![
            "FFPWA-01KWYRA1TMMCV59EX90X6YQMHK",
            "com.anthropic.Claude",
            "com.obsproject.Studio",
            "firefox_firefox",
            "hidden-helper",
        ]
    );
}

#[test]
fn missing_directories_are_not_an_error() {
    // A machine without Flatpak simply has no Flatpak entries.
    let index = DesktopIndex::from_dirs(&[PathBuf::from("/definitely/not/here")]);

    assert!(index.is_empty());
}

#[test]
fn exec_lines_reduce_to_the_binary_name() {
    assert_eq!(
        exec_binary_name("claude-desktop %U").as_deref(),
        Some("claude-desktop")
    );
    assert_eq!(
        exec_binary_name("/snap/bin/firefox %u").as_deref(),
        Some("firefox")
    );
    assert_eq!(
        exec_binary_name("/usr/bin/firefoxpwa site launch 01ABC --protocol %u").as_deref(),
        Some("firefoxpwa")
    );
    // Wrapper commands must not be mistaken for the application itself.
    assert_eq!(
        exec_binary_name("env GDK_BACKEND=x11 /usr/bin/someapp").as_deref(),
        Some("someapp")
    );
}

#[test]
fn an_entry_without_a_name_is_rejected() {
    // Name is the one field the UI cannot do without.
    let parsed = parse_desktop_entry("broken", "[Desktop Entry]\nType=Application\nExec=thing\n");

    assert!(parsed.is_none());
}

#[test]
fn comments_and_blank_lines_are_ignored() {
    let parsed = parse_desktop_entry(
        "sample",
        "[Desktop Entry]\n# a comment\n\nName=Sample App\nExec=sample\n",
    )
    .expect("valid entry was rejected");

    assert_eq!(parsed.name, "Sample App");
}
