//! Phase 25A — the developer-cache scanner: marker recognition, its false-positive guards,
//! stop-at-marker, the max-depth backstop, symlink handling, the exclusion list, and the
//! global caches.
//!
//! Every tree is built under the system temporary directory and removed again at the end of
//! each test. Nothing here touches the real `$HOME`, per the project's isolation rule.

use std::path::{Path, PathBuf};

use cleanux_devcache::{
    scan_global_caches, scan_projects, DevCacheScope, DevEcosystem, ScanOptions,
};

/// A fresh temporary directory named after the test using it.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-devcache-{name}-{}-{}",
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

#[test]
fn recognises_node_modules_as_a_node_marker() {
    let home = temp_dir("node-marker");
    write(&home.join("app/node_modules/left-pad/index.js"), 10);

    let items = scan_projects(&home, ScanOptions::default());

    let item = items
        .iter()
        .find(|i| i.path == home.join("app/node_modules"))
        .expect("node_modules was not found");
    assert_eq!(item.ecosystem, DevEcosystem::Node);
    assert_eq!(item.scope, DevCacheScope::Project);
    assert_eq!(item.size_bytes, 10);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn recognises_target_next_to_cargo_toml_as_a_rust_marker() {
    let home = temp_dir("rust-marker");
    write(&home.join("myapp/Cargo.toml"), 5);
    write(&home.join("myapp/target/debug/myapp"), 200);

    let items = scan_projects(&home, ScanOptions::default());

    let item = items
        .iter()
        .find(|i| i.path == home.join("myapp/target"))
        .expect("target was not found");
    assert_eq!(item.ecosystem, DevEcosystem::Rust);
    assert_eq!(item.size_bytes, 200);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_target_directory_without_a_sibling_cargo_toml_is_not_flagged() {
    // "target" is a common word outside Rust — a build-output directory some other tool
    // created must not be reported as reclaimable Rust build cache.
    let home = temp_dir("target-false-positive");
    write(&home.join("website/target/index.html"), 30);

    let items = scan_projects(&home, ScanOptions::default());

    assert!(
        items.iter().all(|i| i.path != home.join("website/target")),
        "a target/ without a sibling Cargo.toml was flagged as a Rust marker"
    );
    // It was walked into rather than skipped, since it isn't a recognised marker.
    let leaf = items.iter().find(|i| i.name.contains("index.html"));
    assert!(leaf.is_none(), "index.html is a file, never itself an item");

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn recognises_dot_venv_as_a_python_marker_unconditionally() {
    let home = temp_dir("dot-venv-marker");
    write(&home.join("script/.venv/lib/site.py"), 15);

    let items = scan_projects(&home, ScanOptions::default());

    let item = items
        .iter()
        .find(|i| i.path == home.join("script/.venv"))
        .expect(".venv was not found");
    assert_eq!(item.ecosystem, DevEcosystem::Python);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn recognises_venv_as_a_python_marker_only_when_it_looks_like_one() {
    let home = temp_dir("venv-marker");
    write(&home.join("script/venv/pyvenv.cfg"), 1);
    write(&home.join("script/venv/lib/site.py"), 15);

    let items = scan_projects(&home, ScanOptions::default());

    let item = items
        .iter()
        .find(|i| i.path == home.join("script/venv"))
        .expect("venv with pyvenv.cfg was not found");
    assert_eq!(item.ecosystem, DevEcosystem::Python);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_venv_directory_without_venv_evidence_is_not_flagged() {
    // A directory that merely happens to be named "venv" (a notes folder, a game save, ...)
    // must not be treated as a Python virtualenv just because of its name.
    let home = temp_dir("venv-false-positive");
    write(&home.join("notes/venv/todo.txt"), 4);

    let items = scan_projects(&home, ScanOptions::default());

    assert!(
        items.iter().all(|i| i.path != home.join("notes/venv")),
        "a venv/ without pyvenv.cfg or bin/activate was flagged as a Python marker"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn stop_at_marker_does_not_report_a_marker_nested_inside_another_marker() {
    // A node_modules directory routinely contains its own nested node_modules (npm's
    // deduplication is never perfect). Only the outermost is a meaningful, deletable unit.
    let home = temp_dir("nested-marker");
    write(
        &home.join("app/node_modules/some-pkg/node_modules/nested-dep/index.js"),
        10,
    );

    let items = scan_projects(&home, ScanOptions::default());

    let node_items: Vec<_> = items
        .iter()
        .filter(|i| i.ecosystem == DevEcosystem::Node)
        .collect();
    assert_eq!(
        node_items.len(),
        1,
        "expected exactly one Node marker, got {node_items:?}"
    );
    assert_eq!(node_items[0].path, home.join("app/node_modules"));

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_marker_beyond_max_depth_is_not_found() {
    let home = temp_dir("max-depth");
    // Two levels deep: within a max_depth of 1, this is out of reach.
    write(&home.join("a/b/node_modules/pkg/index.js"), 10);

    let items = scan_projects(&home, ScanOptions { max_depth: 1 });

    assert!(
        items.is_empty(),
        "a marker beyond max_depth was still reported: {items:?}"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_marker_within_max_depth_is_found() {
    let home = temp_dir("within-depth");
    write(&home.join("a/node_modules/pkg/index.js"), 10);

    let items = scan_projects(&home, ScanOptions { max_depth: 4 });

    assert!(
        items.iter().any(|i| i.path == home.join("a/node_modules")),
        "a marker within max_depth was not found"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[cfg(unix)]
#[test]
fn a_symlinked_directory_is_not_followed() {
    use std::os::unix::fs::symlink;

    let home = temp_dir("symlink");
    let real_target = temp_dir("symlink-target");
    write(&real_target.join("node_modules/pkg/index.js"), 10);

    mkdir(&home);
    symlink(&real_target, home.join("linked")).expect("symlink");

    let items = scan_projects(&home, ScanOptions::default());

    assert!(
        items.is_empty(),
        "a marker reached only through a symlinked directory was reported: {items:?}"
    );

    std::fs::remove_dir_all(&home).ok();
    std::fs::remove_dir_all(&real_target).ok();
}

#[test]
fn excluded_directories_are_never_descended_into() {
    let home = temp_dir("excluded");
    write(&home.join(".cache/node_modules/pkg/index.js"), 10);
    write(&home.join(".git/node_modules/pkg/index.js"), 10);

    let items = scan_projects(&home, ScanOptions::default());

    assert!(
        items.is_empty(),
        "a marker inside an excluded directory was reported: {items:?}"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn items_are_named_relative_to_home_and_tilde_prefixed() {
    let home = temp_dir("naming");
    write(&home.join("Projects/old-app/node_modules/pkg/index.js"), 10);

    let items = scan_projects(&home, ScanOptions::default());

    let item = items
        .iter()
        .find(|i| i.ecosystem == DevEcosystem::Node)
        .expect("no item found");
    assert_eq!(item.name, "~/Projects/old-app/node_modules");

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn project_items_are_ordered_largest_first() {
    let home = temp_dir("ordering");
    write(&home.join("small/node_modules/a.js"), 10);
    write(&home.join("big/target/b"), 500);
    write(&home.join("big/Cargo.toml"), 1);

    let items = scan_projects(&home, ScanOptions::default());

    let sizes: Vec<u64> = items.iter().map(|i| i.size_bytes).collect();
    let mut sorted = sizes.clone();
    sorted.sort_by(|a, b| b.cmp(a));
    assert_eq!(sizes, sorted);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn an_empty_home_yields_no_items_rather_than_an_error() {
    let home = temp_dir("empty-home");
    let items = scan_projects(&home, ScanOptions::default());
    assert!(items.is_empty());
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_missing_home_yields_no_items_rather_than_a_panic() {
    let home = std::env::temp_dir().join("cleanux-devcache-does-not-exist");
    let items = scan_projects(&home, ScanOptions::default());
    assert!(items.is_empty());
}

#[test]
fn global_caches_present_are_each_reported_as_one_item() {
    let home = temp_dir("global-present");
    write(&home.join(".cargo/registry/src/some-crate/lib.rs"), 100);
    write(&home.join(".npm/_cacache/content-v2/blob"), 50);
    write(&home.join(".cache/pip/wheels/some.whl"), 25);

    let items = scan_global_caches(&home);

    assert_eq!(items.len(), 3, "expected exactly one item per global cache");
    assert!(items.iter().all(|i| i.scope == DevCacheScope::Global));

    let cargo = items
        .iter()
        .find(|i| i.ecosystem == DevEcosystem::Rust)
        .expect("cargo registry not reported");
    assert_eq!(cargo.size_bytes, 100);

    let npm = items
        .iter()
        .find(|i| i.ecosystem == DevEcosystem::Node)
        .expect("npm cache not reported");
    assert_eq!(npm.size_bytes, 50);

    let pip = items
        .iter()
        .find(|i| i.ecosystem == DevEcosystem::Python)
        .expect("pip cache not reported");
    assert_eq!(pip.size_bytes, 25);

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn absent_global_caches_are_simply_not_reported() {
    // A machine that has never used cargo/npm/pip should not error, just report fewer items.
    let home = temp_dir("global-absent");
    mkdir(&home);

    let items = scan_global_caches(&home);

    assert!(items.is_empty());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_global_cache_directory_that_only_partially_exists_is_still_reported() {
    let home = temp_dir("global-partial");
    write(&home.join(".cargo/registry/src/some-crate/lib.rs"), 100);

    let items = scan_global_caches(&home);

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].ecosystem, DevEcosystem::Rust);

    std::fs::remove_dir_all(&home).ok();
}
