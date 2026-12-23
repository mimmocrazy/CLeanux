//! Phase 25B — the leftover-app-data scanner: installed/absent matching for both Snap and
//! Flatpak, non-directory and symlink skipping at the top level, symlink-safe sizing, empty/
//! missing roots, and largest-first ordering.
//!
//! Every tree is built under the system temporary directory and removed again at the end of
//! each test. Nothing here touches the real `$HOME`, per the project's isolation rule. No real
//! `snap`/`flatpak` binary is ever invoked — the installed set is a plain `HashSet` the test
//! constructs by hand, exactly as `src-tauri/src/leftovers.rs` will construct it from a real
//! query at runtime.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use cleanux_leftovers::{scan_flatpak_leftovers, scan_snap_leftovers, LeftoverSource};

/// A fresh temporary directory named after the test using it.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-leftovers-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn mkdir(path: &Path) {
    std::fs::create_dir_all(path).expect("mkdir");
}

fn write(path: &Path, bytes: usize) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, vec![b'x'; bytes]).expect("write");
}

fn set(names: &[&str]) -> HashSet<String> {
    names.iter().map(|s| s.to_string()).collect()
}

#[test]
fn a_snap_directory_absent_from_the_installed_set_is_reported() {
    let home = temp_dir("snap-orphan");
    write(&home.join("snap/discord/common/data.bin"), 500);

    let items = scan_snap_leftovers(&home, &set(&["firefox"]));

    let item = items
        .iter()
        .find(|i| i.name == "discord")
        .expect("discord was not found");
    assert_eq!(item.source, LeftoverSource::Snap);
    assert_eq!(item.path, home.join("snap/discord"));
    assert_eq!(item.size_bytes, 500);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_snap_directory_present_in_the_installed_set_is_not_reported() {
    let home = temp_dir("snap-installed");
    write(&home.join("snap/firefox/common/profile.dat"), 500);

    let items = scan_snap_leftovers(&home, &set(&["firefox"]));

    assert!(items.is_empty());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_flatpak_app_id_absent_from_the_installed_set_is_reported() {
    let home = temp_dir("flatpak-orphan");
    write(&home.join(".var/app/org.videolan.VLC/data/state.json"), 700);

    let items = scan_flatpak_leftovers(&home, &set(&["org.mozilla.firefox"]));

    let item = items
        .iter()
        .find(|i| i.name == "org.videolan.VLC")
        .expect("org.videolan.VLC was not found");
    assert_eq!(item.source, LeftoverSource::Flatpak);
    assert_eq!(item.path, home.join(".var/app/org.videolan.VLC"));
    assert_eq!(item.size_bytes, 700);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_flatpak_app_id_present_in_the_installed_set_is_not_reported() {
    let home = temp_dir("flatpak-installed");
    write(
        &home.join(".var/app/org.mozilla.firefox/data/profile.dat"),
        700,
    );

    let items = scan_flatpak_leftovers(&home, &set(&["org.mozilla.firefox"]));

    assert!(items.is_empty());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_plain_file_at_the_top_level_is_not_reported_as_an_app_directory() {
    // snapd itself sometimes drops a README next to the per-app directories.
    let home = temp_dir("snap-plain-file");
    write(&home.join("snap/README"), 40);
    write(&home.join("snap/discord/common/data.bin"), 500);

    let items = scan_snap_leftovers(&home, &set(&[]));

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].name, "discord");

    std::fs::remove_dir_all(&home).ok();
}

#[cfg(unix)]
#[test]
fn a_symlink_at_the_top_level_is_not_reported_as_an_app_directory() {
    use std::os::unix::fs::symlink;

    let home = temp_dir("snap-top-level-symlink");
    let real_target = temp_dir("snap-symlink-target");
    write(&real_target.join("payload.bin"), 1_000);
    mkdir(&home.join("snap"));
    symlink(&real_target, home.join("snap/not-a-real-app")).expect("symlink");

    let items = scan_snap_leftovers(&home, &set(&[]));

    assert!(items.is_empty());

    std::fs::remove_dir_all(&home).ok();
    std::fs::remove_dir_all(&real_target).ok();
}

#[cfg(unix)]
#[test]
fn a_current_symlink_inside_a_reported_directory_is_not_double_counted() {
    use std::os::unix::fs::symlink;

    let home = temp_dir("snap-current-symlink");
    write(&home.join("snap/discord/123/payload.bin"), 1_000);
    symlink(
        home.join("snap/discord/123"),
        home.join("snap/discord/current"),
    )
    .expect("symlink");

    let items = scan_snap_leftovers(&home, &set(&[]));

    let item = items
        .iter()
        .find(|i| i.name == "discord")
        .expect("discord was not found");
    // The payload's 1000 bytes count once, through the numbered revision directory. The
    // `current` symlink's own (tiny) size is added on top, but its target is never re-walked.
    assert!(
        item.size_bytes < 2_000,
        "current symlink's target appears to have been counted twice: {} bytes",
        item.size_bytes
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_missing_root_directory_scans_to_an_empty_list_not_an_error() {
    let home = temp_dir("no-snap-dir-at-all");

    let items = scan_snap_leftovers(&home, &set(&["firefox"]));

    assert!(items.is_empty());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn an_empty_root_directory_scans_to_an_empty_list() {
    let home = temp_dir("empty-snap-dir");
    mkdir(&home.join("snap"));

    let items = scan_snap_leftovers(&home, &set(&[]));

    assert!(items.is_empty());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn an_empty_installed_set_reports_every_top_level_directory() {
    let home = temp_dir("nothing-installed");
    write(&home.join("snap/discord/common/data.bin"), 10);
    write(&home.join("snap/spotify/common/data.bin"), 20);

    let items = scan_snap_leftovers(&home, &set(&[]));

    assert_eq!(items.len(), 2);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn each_entry_is_matched_against_the_installed_set_independently() {
    let home = temp_dir("mixed-installed");
    write(&home.join("snap/discord/common/data.bin"), 10);
    write(&home.join("snap/firefox/common/data.bin"), 20);
    write(&home.join("snap/spotify/common/data.bin"), 30);

    let items = scan_snap_leftovers(&home, &set(&["firefox"]));

    let names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();
    assert!(names.contains(&"discord"));
    assert!(names.contains(&"spotify"));
    assert!(!names.contains(&"firefox"));
    assert_eq!(items.len(), 2);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn results_are_sorted_largest_first() {
    let home = temp_dir("sort-order");
    write(&home.join("snap/small-app/data.bin"), 10);
    write(&home.join("snap/big-app/data.bin"), 10_000);
    write(&home.join("snap/medium-app/data.bin"), 500);

    let items = scan_snap_leftovers(&home, &set(&[]));

    let sizes: Vec<u64> = items.iter().map(|i| i.size_bytes).collect();
    let mut sorted = sizes.clone();
    sorted.sort_by(|a, b| b.cmp(a));
    assert_eq!(sizes, sorted);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn size_bytes_sums_the_directory_contents_recursively() {
    let home = temp_dir("recursive-size");
    write(&home.join("snap/discord/common/a.bin"), 100);
    write(&home.join("snap/discord/common/nested/b.bin"), 250);

    let items = scan_snap_leftovers(&home, &set(&[]));

    let item = items
        .iter()
        .find(|i| i.name == "discord")
        .expect("discord was not found");
    assert_eq!(item.size_bytes, 350);

    std::fs::remove_dir_all(&home).ok();
}
