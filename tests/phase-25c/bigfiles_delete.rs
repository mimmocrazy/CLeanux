//! Phase 25C — `CleanupCategory::LargeFiles`'s deletion arm.
//!
//! `LargeFiles` reuses `delete_confined`/`confined_target` exactly as `DevCache`/
//! `LeftoverAppData` already do, with `$HOME` as the confinement root. What's specific to this
//! category: every target is a plain file directly under one of six folders (`~/Downloads/big.iso`,
//! not a directory tree), so this is also the first of the three to confirm `delete_confined`
//! removes a lone file correctly, not just a directory.
//!
//! Everything here runs in a temporary directory built by the test, standing in for `$HOME`.
//! Nothing touches the real home directory, per the project's isolation rule.

use std::path::{Path, PathBuf};

use super::delete_confined;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-bigfiles-delete-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Writes `bytes` zero-cost filler bytes, since `delete_confined` now takes the size to report
/// alongside each path (Phase 52) rather than measuring it itself.
fn write_sized(path: &Path, bytes: usize) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, vec![b'x'; bytes]).expect("write");
}

#[test]
fn a_large_file_inside_home_is_deleted() {
    let home = temp_dir("file-ok");
    let target = home.join("Downloads/forgotten.iso");
    write_sized(&target, 5_000);

    let result = delete_confined(&[(target.clone(), 5_000)], &home);

    assert!(result.is_ok(), "{result:?}");
    assert!(!target.exists(), "the large file should have been removed");
    assert!(
        home.join("Downloads").exists(),
        "the Downloads folder itself must survive — only the one file was requested"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn only_the_selected_file_is_removed_its_siblings_survive() {
    let home = temp_dir("siblings-survive");
    let target = home.join("Videos/huge.mp4");
    let sibling = home.join("Videos/keep.mp4");
    write_sized(&target, 9_000);
    write_sized(&sibling, 9_000);

    let result = delete_confined(&[(target.clone(), 9_000)], &home);

    assert!(result.is_ok(), "{result:?}");
    assert!(!target.exists());
    assert!(
        sibling.exists(),
        "an unselected sibling must not be touched"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_path_outside_home_is_refused_even_if_it_looks_like_a_large_file() {
    let home = temp_dir("outside-refused");
    let outside = temp_dir("outside-target");
    let target = outside.join("Downloads/forgotten.iso");
    write_sized(&target, 5_000);

    let result = delete_confined(&[(target.clone(), 5_000)], &home);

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
