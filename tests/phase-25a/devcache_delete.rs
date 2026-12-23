//! Phase 25A — `CleanupCategory::DevCache`'s deletion arm.
//!
//! `DevCache` reuses `delete_confined`/`confined_target` exactly as `Cache` does, just with
//! `$HOME` as the confinement root instead of `cache_root()`. The one thing worth its own test
//! here rather than trusting the Phase 7 boundary tests to cover it implicitly: dev-cache paths
//! are nested several levels below the root (`~/Projects/old-app/node_modules`, not a top-level
//! entry the way `~/.cache/<app>` is), so containment has to hold at that depth too.
//!
//! Everything here runs in a temporary directory built by the test, standing in for `$HOME`.
//! Nothing touches the real home directory, per the project's isolation rule.

use std::path::{Path, PathBuf};

use super::delete_confined;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-devcache-delete-{name}-{}-{}",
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
fn a_deeply_nested_project_directory_inside_home_is_deleted() {
    let home = temp_dir("nested-ok");
    let size = write(
        &home.join("Projects/old-app/node_modules/left-pad/index.js"),
        "x",
    );

    let target = home.join("Projects/old-app/node_modules");
    let result = delete_confined(&[(target.clone(), size)], &home);

    assert!(result.is_ok(), "{result:?}");
    assert!(!target.exists(), "node_modules should have been removed");
    assert!(
        home.join("Projects/old-app").exists(),
        "the project directory itself must survive — only node_modules was requested"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_path_outside_home_is_refused_even_if_it_looks_like_a_dev_cache() {
    let home = temp_dir("outside-refused");
    let outside = temp_dir("outside-target");
    write(&outside.join("node_modules/pkg/index.js"), "x");

    let target = outside.join("node_modules");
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

#[test]
fn a_global_cache_directory_is_deleted_the_same_way() {
    let home = temp_dir("global-ok");
    let size = write(&home.join(".cargo/registry/src/some-crate/lib.rs"), "x");

    let target = home.join(".cargo/registry");
    let result = delete_confined(&[(target.clone(), size)], &home);

    assert!(result.is_ok(), "{result:?}");
    assert!(!target.exists());

    std::fs::remove_dir_all(&home).ok();
}
