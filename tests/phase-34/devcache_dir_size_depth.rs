//! Phase 34, item 4 — `cleanux_devcache::dir_size` rewritten from unbounded recursion to an
//! iterative walk capped at `DEFAULT_MAX_DEPTH`. `scan_projects` already caps how far it walks
//! *looking for* a marker directory (covered by phase-25a); these tests cover the separate cap
//! now applied once a marker (`node_modules`) is found and its own size is summed.

use std::path::{Path, PathBuf};

use cleanux_devcache::{scan_projects, ScanOptions};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-devcache-dir-size-{name}-{}-{}",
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
fn a_file_far_beneath_node_modules_is_excluded_from_its_size_without_panicking() {
    let home = temp_dir("beyond");
    let node_modules = home.join("project/node_modules");
    let mut deep = node_modules.clone();
    for level in 0..20 {
        deep = deep.join(format!("pkg{level}"));
    }
    write_sized(&deep.join("too-deep.bin"), 5_000);
    write_sized(&node_modules.join("shallow.bin"), 10);

    let items = scan_projects(&home, ScanOptions::default());

    let entry = items
        .iter()
        .find(|i| i.name.ends_with("node_modules"))
        .expect("node_modules entry");
    assert_eq!(
        entry.size_bytes, 10,
        "a dependency 20 levels deep inside node_modules must not be summed in: {entry:?}"
    );
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_within_the_depth_cap_inside_node_modules_is_counted() {
    let home = temp_dir("within");
    let node_modules = home.join("project/node_modules");
    write_sized(&node_modules.join("a/b/c/d/e/f/near.bin"), 42);

    let items = scan_projects(&home, ScanOptions::default());

    let entry = items
        .iter()
        .find(|i| i.name.ends_with("node_modules"))
        .expect("node_modules entry");
    assert_eq!(entry.size_bytes, 42);
    std::fs::remove_dir_all(&home).ok();
}
