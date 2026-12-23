//! Phase 25C — `cleanux_bigfiles::scan_big_files`.
//!
//! Everything here runs against a temporary directory tree standing in for a folder like
//! `~/Downloads`. Nothing touches the real home directory, per the project's isolation rule.

use std::path::{Path, PathBuf};

use cleanux_bigfiles::{scan_big_files, BigFileFolder};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-bigfiles-scan-{name}-{}-{}",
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
fn a_file_below_the_threshold_is_excluded() {
    let home = temp_dir("below");
    write_sized(&home.join("Downloads/small.bin"), 99);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(items.is_empty(), "{items:?}");
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_exactly_at_the_threshold_is_included() {
    let home = temp_dir("at");
    write_sized(&home.join("Downloads/exact.bin"), 100);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].size_bytes, 100);
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_above_the_threshold_is_included() {
    let home = temp_dir("above");
    write_sized(&home.join("Downloads/big.bin"), 500);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert_eq!(items.len(), 1);
    assert_eq!(items[0].name, "~/Downloads/big.bin");
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn hidden_files_are_excluded_regardless_of_size() {
    let home = temp_dir("hidden-file");
    write_sized(&home.join("Downloads/.hidden-big.bin"), 5_000);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(items.is_empty(), "{items:?}");
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn hidden_subdirectories_are_never_descended_into() {
    let home = temp_dir("hidden-dir");
    write_sized(&home.join("Downloads/.cache/nested-big.bin"), 5_000);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(items.is_empty(), "{items:?}");
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_symlinked_file_is_not_reported() {
    let home = temp_dir("symlink-file");
    let real = home.join("elsewhere-big.bin");
    write_sized(&real, 5_000);
    let link = home.join("Downloads/link.bin");
    std::fs::create_dir_all(link.parent().unwrap()).expect("parent");
    std::os::unix::fs::symlink(&real, &link).expect("symlink");

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(
        items.is_empty(),
        "a symlink must not be reported: {items:?}"
    );
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_symlinked_directory_is_not_descended_into() {
    let home = temp_dir("symlink-dir");
    let real_dir = home.join("elsewhere");
    write_sized(&real_dir.join("big.bin"), 5_000);
    let link = home.join("Downloads/linked-dir");
    std::fs::create_dir_all(home.join("Downloads")).expect("parent");
    std::os::unix::fs::symlink(&real_dir, &link).expect("symlink");

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(
        items.is_empty(),
        "a symlinked directory must not be walked into: {items:?}"
    );
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_within_max_depth_is_found() {
    let home = temp_dir("within-depth");
    let nested = home.join("Downloads/a/b/c/d/e/f/g/h/nested.bin");
    write_sized(&nested, 5_000);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert_eq!(items.len(), 1);
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_far_beyond_max_depth_is_not_found() {
    let home = temp_dir("beyond-depth");
    let mut path = home.join("Downloads");
    for level in 0..20 {
        path = path.join(format!("level{level}"));
    }
    write_sized(&path.join("too-deep.bin"), 5_000);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(
        items.is_empty(),
        "a file 20 levels deep must be out of reach: {items:?}"
    );
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn an_empty_root_scans_to_an_empty_list() {
    let home = temp_dir("empty");
    std::fs::create_dir_all(home.join("Downloads")).expect("root");

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert!(items.is_empty());
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_missing_root_scans_to_an_empty_list_rather_than_erroring() {
    let home = temp_dir("missing");

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("does-not-exist"))],
        &home,
        100,
    );

    assert!(items.is_empty());
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn results_across_multiple_roots_are_sorted_largest_first() {
    let home = temp_dir("multi-root-sort");
    write_sized(&home.join("Downloads/medium.bin"), 2_000);
    write_sized(&home.join("Documents/tiny.bin"), 500);
    write_sized(&home.join("Videos/huge.bin"), 9_000);

    let items = scan_big_files(
        &[
            (BigFileFolder::Download, home.join("Downloads")),
            (BigFileFolder::Documents, home.join("Documents")),
            (BigFileFolder::Videos, home.join("Videos")),
        ],
        &home,
        100,
    );

    let sizes: Vec<u64> = items.iter().map(|item| item.size_bytes).collect();
    assert_eq!(sizes, vec![9_000, 2_000, 500]);
    assert_eq!(items[0].folder, BigFileFolder::Videos);
    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn modified_unix_is_populated_for_a_real_file() {
    let home = temp_dir("modified");
    write_sized(&home.join("Downloads/f.bin"), 5_000);

    let items = scan_big_files(
        &[(BigFileFolder::Download, home.join("Downloads"))],
        &home,
        100,
    );

    assert_eq!(items.len(), 1);
    assert!(items[0].modified_unix.is_some());
    std::fs::remove_dir_all(&home).ok();
}
