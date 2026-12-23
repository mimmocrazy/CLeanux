//! Phase 34, item 4 — `cleanux_leftovers::dir_size` rewritten from unbounded recursion to an
//! iterative walk capped at depth 12, exercised here through `scan_snap_leftovers` against a
//! temporary directory tree standing in for `~/snap/<name>`.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use cleanux_leftovers::scan_snap_leftovers;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-leftovers-dir-size-{name}-{}-{}",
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
fn a_file_far_beneath_a_leftover_is_excluded_from_its_size_without_panicking() {
    let home = temp_dir("beyond");
    let leftover = home.join("snap/gone-app");
    let mut deep = leftover.clone();
    for level in 0..20 {
        deep = deep.join(format!("level{level}"));
    }
    write_sized(&deep.join("too-deep.bin"), 5_000);
    write_sized(&leftover.join("shallow.bin"), 10);

    let items = scan_snap_leftovers(&home, &HashSet::new());

    let entry = items
        .iter()
        .find(|i| i.name == "gone-app")
        .expect("leftover entry");
    assert_eq!(
        entry.size_bytes, 10,
        "a file 20 levels deep must not be summed in: {entry:?}"
    );
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_within_the_depth_cap_is_counted() {
    let home = temp_dir("within");
    let leftover = home.join("snap/gone-app");
    write_sized(&leftover.join("a/b/c/d/e/f/near.bin"), 42);

    let items = scan_snap_leftovers(&home, &HashSet::new());

    let entry = items
        .iter()
        .find(|i| i.name == "gone-app")
        .expect("leftover entry");
    assert_eq!(entry.size_bytes, 42);
    std::fs::remove_dir_all(&home).ok();
}
