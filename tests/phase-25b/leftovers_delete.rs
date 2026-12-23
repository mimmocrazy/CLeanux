//! Phase 25B — `CleanupCategory::LeftoverAppData`'s deletion arm.
//!
//! `LeftoverAppData` reuses `delete_confined`/`confined_target` exactly as `DevCache` already
//! does, with `$HOME` as the confinement root. What's specific to this category: leftover
//! paths live under `~/snap/<name>` and `~/.var/app/<app-id>`, two more root-adjacent shapes
//! worth their own confinement check rather than trusting the Phase 7/25A boundary tests to
//! cover them implicitly.
//!
//! Everything here runs in a temporary directory built by the test, standing in for `$HOME`.
//! Nothing touches the real home directory, per the project's isolation rule.

use std::path::{Path, PathBuf};

use super::delete_confined;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-leftovers-delete-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Writes `contents` and returns its length, since `delete_confined` now takes the size to
/// report alongside each path (Phase 52) rather than measuring it itself.
fn write(path: &Path, contents: &str) -> u64 {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, contents).expect("write");
    contents.len() as u64
}

#[test]
fn a_leftover_snap_directory_inside_home_is_deleted() {
    let home = temp_dir("snap-ok");
    let size = write(&home.join("snap/discord/common/data.bin"), "x");

    let target = home.join("snap/discord");
    let result = delete_confined(&[(target.clone(), size)], &home);

    assert!(result.is_ok(), "{result:?}");
    assert!(
        !target.exists(),
        "the leftover snap directory should have been removed"
    );
    assert!(
        home.join("snap").exists(),
        "the snap root itself must survive — only the one leftover was requested"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_leftover_flatpak_directory_inside_home_is_deleted() {
    let home = temp_dir("flatpak-ok");
    let size = write(&home.join(".var/app/org.videolan.VLC/data/state.json"), "x");

    let target = home.join(".var/app/org.videolan.VLC");
    let result = delete_confined(&[(target.clone(), size)], &home);

    assert!(result.is_ok(), "{result:?}");
    assert!(!target.exists());
    assert!(
        home.join(".var/app").exists(),
        "the flatpak apps root itself must survive"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_path_outside_home_is_refused_even_if_it_looks_like_a_leftover() {
    let home = temp_dir("outside-refused");
    let outside = temp_dir("outside-target");
    write(&outside.join("snap/discord/common/data.bin"), "x");

    let target = outside.join("snap/discord");
    let result = delete_confined(&[(target.clone(), 0)], &home);

    assert!(
        result.is_err(),
        "a path outside the confinement root must be refused"
    );
    assert!(
        target.exists(),
        "the out-of-root target must survive a refused request"
    );

    std::fs::remove_dir_all(&home).ok();
    std::fs::remove_dir_all(&outside).ok();
}
