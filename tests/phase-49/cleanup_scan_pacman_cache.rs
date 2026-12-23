//! Phase 49 — `cleanux_cleanup::scan_pacman_cache`, pacman's flat package cache
//! (`<cache_root>/*.pkg.tar.zst`, structurally identical to apt's flat `archives/`, unlike
//! dnf's nested `<repo-id>/packages/*.rpm`).
//!
//! Runs against a temporary directory tree only, per the project's isolation rule — never a
//! real `/var/cache/pacman/pkg`.

use std::path::{Path, PathBuf};

use cleanux_cleanup::scan_pacman_cache;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-cleanup-pacman-cache-{name}-{}-{}",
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
fn finds_zst_packages_directly_under_the_root() {
    let cache = temp_dir("zst");
    write_sized(&cache.join("firefox-122.0-1-x86_64.pkg.tar.zst"), 1_000);
    write_sized(&cache.join("vim-9.1.0-1-x86_64.pkg.tar.zst"), 500);

    let items = scan_pacman_cache(&cache);

    assert_eq!(items.len(), 2);
    assert!(items.iter().any(|i| i.name.starts_with("firefox")));
    assert!(items.iter().any(|i| i.name.starts_with("vim")));
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn finds_the_older_xz_compression_too() {
    // pacman has used both .pkg.tar.zst and the older .pkg.tar.xz across its history —
    // matching either avoids silently missing older cached packages.
    let cache = temp_dir("xz");
    write_sized(&cache.join("glibc-2.38-1-x86_64.pkg.tar.xz"), 750);

    let items = scan_pacman_cache(&cache);

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].name, "glibc-2.38-1-x86_64.pkg.tar.xz");
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn non_package_files_are_never_reported() {
    let cache = temp_dir("noise");
    write_sized(&cache.join("firefox-122.0-1-x86_64.pkg.tar.zst"), 1_000);
    write_sized(&cache.join("firefox-122.0-1-x86_64.pkg.tar.zst.sig"), 10);
    write_sized(&cache.join("download-in-progress.part"), 200);

    let items = scan_pacman_cache(&cache);

    assert_eq!(
        items.len(),
        1,
        "only the .pkg.tar.zst file should be reported: {items:?}"
    );
    assert_eq!(items[0].name, "firefox-122.0-1-x86_64.pkg.tar.zst");
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_subdirectory_is_never_descended_into() {
    // pacman's cache is flat by construction — a subdirectory, if one somehow exists,
    // is not walked (unlike dnf's cache, which scan_dnf_cache does walk recursively).
    let cache = temp_dir("flat-only");
    write_sized(&cache.join("top-level.pkg.tar.zst"), 100);
    write_sized(&cache.join("nested/should-not-be-found.pkg.tar.zst"), 999);

    let items = scan_pacman_cache(&cache);

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].name, "top-level.pkg.tar.zst");
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn results_are_sorted_largest_first() {
    let cache = temp_dir("sorted");
    write_sized(&cache.join("small.pkg.tar.zst"), 10);
    write_sized(&cache.join("big.pkg.tar.zst"), 10_000);
    write_sized(&cache.join("medium.pkg.tar.zst"), 500);

    let items = scan_pacman_cache(&cache);

    let sizes: Vec<u64> = items.iter().map(|i| i.size_bytes).collect();
    assert_eq!(sizes, vec![10_000, 500, 10]);
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_missing_cache_root_yields_an_empty_list_rather_than_panicking() {
    let missing = std::env::temp_dir().join("cleanux-cleanup-pacman-cache-does-not-exist");
    assert!(scan_pacman_cache(&missing).is_empty());
}
