//! Phase 34, item 4 — `cleanux_cleanup::dir_size` rewritten from unbounded recursion to an
//! iterative, depth-capped walk. These tests exercise the cap through `scan_cache`, the only
//! public entry point that calls it, against a temporary directory tree — never the real
//! `~/.cache`, per the project's isolation rule.

use std::path::{Path, PathBuf};

use cleanux_cleanup::scan_cache;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-cleanup-dir-size-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn write_sized(path: &Path, bytes: usize) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, vec![b'x'; bytes]).expect("write");
}

#[test]
fn a_file_within_the_depth_cap_is_counted() {
    let cache = temp_dir("within");
    // app/a/b/c/d/e/f/g/h/i/j (10 levels under the top-level `app` entry) is well inside the
    // 12-level cap `dir_size` now enforces.
    write_sized(&cache.join("app/a/b/c/d/e/f/g/h/i/j/near.bin"), 42);

    let items = scan_cache(&cache);

    let app = items.iter().find(|i| i.name == "app").expect("app entry");
    assert_eq!(app.size_bytes, 42);
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_file_far_beyond_the_depth_cap_is_excluded_without_panicking() {
    let cache = temp_dir("beyond");
    let mut deep = cache.join("app");
    for level in 0..20 {
        deep = deep.join(format!("level{level}"));
    }
    write_sized(&deep.join("too-deep.bin"), 5_000);
    // A shallow sibling file stays inside the cap, so the entry is not simply empty — the
    // deep file specifically is what the cap drops.
    write_sized(&cache.join("app/shallow.bin"), 10);

    let items = scan_cache(&cache);

    let app = items.iter().find(|i| i.name == "app").expect("app entry");
    assert_eq!(
        app.size_bytes, 10,
        "the file 20 levels deep must not be summed in: {app:?}"
    );
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_top_level_symlink_reports_its_own_size_not_its_targets() {
    let cache = temp_dir("symlink");
    let real = cache.join("elsewhere-big.bin");
    write_sized(&real, 5_000);
    let link = cache.join("linked-cache");
    std::os::unix::fs::symlink(&real, &link).expect("symlink");

    let items = scan_cache(&cache);

    let linked = items
        .iter()
        .find(|i| i.name == "linked-cache")
        .expect("symlink entry");
    assert!(
        linked.size_bytes < 5_000,
        "a symlink must report its own size, not the 5000-byte target: {linked:?}"
    );
    std::fs::remove_dir_all(&cache).ok();
}
