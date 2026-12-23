//! Phase 47 — `cleanux_cleanup::scan_dnf_cache`, dnf's nested package cache
//! (`<cache_root>/<repo-id>/packages/*.rpm`, unlike apt's flat `archives/`).
//!
//! Runs against a temporary directory tree only, per the project's isolation rule — never a
//! real `/var/cache/dnf`.

use std::path::{Path, PathBuf};

use cleanux_cleanup::scan_dnf_cache;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-cleanup-dnf-cache-{name}-{}-{}",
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
fn finds_rpm_files_nested_under_repo_and_packages_directories() {
    let cache = temp_dir("nested");
    write_sized(
        &cache.join("updates/packages/firefox-120.0-1.fc40.x86_64.rpm"),
        1_000,
    );
    write_sized(
        &cache.join("fedora/packages/vim-9.1.0-2.fc40.x86_64.rpm"),
        500,
    );

    let items = scan_dnf_cache(&cache);

    assert_eq!(items.len(), 2);
    assert!(items.iter().any(|i| i.name.starts_with("firefox")));
    assert!(items.iter().any(|i| i.name.starts_with("vim")));
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn repodata_metadata_is_never_reported_as_deletable_package_cache() {
    let cache = temp_dir("repodata");
    write_sized(
        &cache.join("updates/packages/firefox-120.0-1.fc40.x86_64.rpm"),
        1_000,
    );
    write_sized(&cache.join("updates/repodata/repomd.xml"), 200);
    write_sized(&cache.join("updates/repodata/primary.xml.gz"), 300);
    write_sized(&cache.join("updates/repodata/repomd.solv"), 150);

    let items = scan_dnf_cache(&cache);

    assert_eq!(
        items.len(),
        1,
        "only the .rpm file should be reported: {items:?}"
    );
    assert_eq!(items[0].name, "firefox-120.0-1.fc40.x86_64.rpm");
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_repo_with_no_packages_subdirectory_is_still_walked() {
    // Some repos skip the `packages/` subdirectory and drop .rpm files straight under the
    // repo-id directory — the walk must not assume a fixed depth.
    let cache = temp_dir("flat-repo");
    write_sized(&cache.join("local-repo/curl-8.0-1.fc40.x86_64.rpm"), 750);

    let items = scan_dnf_cache(&cache);

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].name, "curl-8.0-1.fc40.x86_64.rpm");
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn results_are_sorted_largest_first() {
    let cache = temp_dir("sorted");
    write_sized(&cache.join("repo/packages/small.rpm"), 10);
    write_sized(&cache.join("repo/packages/big.rpm"), 10_000);
    write_sized(&cache.join("repo/packages/medium.rpm"), 500);

    let items = scan_dnf_cache(&cache);

    let sizes: Vec<u64> = items.iter().map(|i| i.size_bytes).collect();
    assert_eq!(sizes, vec![10_000, 500, 10]);
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_missing_cache_root_yields_an_empty_list_rather_than_panicking() {
    let missing = std::env::temp_dir().join("cleanux-cleanup-dnf-cache-does-not-exist");
    assert!(scan_dnf_cache(&missing).is_empty());
}

#[test]
fn a_symlinked_rpm_is_reported_by_its_own_metadata_not_followed() {
    let cache = temp_dir("symlink");
    let real = cache.join("elsewhere-big.rpm");
    write_sized(&real, 5_000);
    let link = cache.join("repo/packages/linked.rpm");
    std::fs::create_dir_all(link.parent().unwrap()).expect("parent");
    std::os::unix::fs::symlink(&real, &link).expect("symlink");

    let items = scan_dnf_cache(&cache);

    // `DirEntry::metadata` does not follow symlinks: `linked.rpm`'s own metadata call
    // reports the symlink's file type, not a regular file, so it is excluded — mirroring
    // `dir_size`'s existing symlink handling exactly, just landing in the exclusion branch
    // instead of the size sum since a `.rpm` symlink is a link, not a file.
    assert!(items.iter().all(|i| i.name != "linked.rpm"));
    std::fs::remove_dir_all(&cache).ok();
}

#[test]
fn a_deeply_nested_rpm_beyond_the_depth_cap_is_excluded_without_panicking() {
    let cache = temp_dir("too-deep");
    let mut deep = cache.join("repo");
    for level in 0..20 {
        deep = deep.join(format!("level{level}"));
    }
    write_sized(&deep.join("too-deep.rpm"), 5_000);
    write_sized(&cache.join("repo/packages/shallow.rpm"), 10);

    let items = scan_dnf_cache(&cache);

    assert_eq!(
        items.len(),
        1,
        "the file far beyond the depth cap must be excluded: {items:?}"
    );
    assert_eq!(items[0].name, "shallow.rpm");
    std::fs::remove_dir_all(&cache).ok();
}
