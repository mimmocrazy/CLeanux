//! Phase 2 — scanning cache, Trash and apt's archive cache against fixture directories.
//!
//! Never against the real `~/.cache`, `~/.local/share/Trash` or `/var/cache/apt/archives`:
//! everything here reads `tests/phase-2/fixtures/`, built with exact, known file sizes so
//! the totals below are not guesses.

use std::path::PathBuf;

use cleanux_cleanup::{scan_apt_archives, scan_cache, scan_trash};

fn fixture(name: &str) -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../tests/phase-2/fixtures")
        .join(name)
}

#[test]
fn cache_entries_are_summed_per_top_level_directory() {
    let items = scan_cache(&fixture("cache"));

    let app_a = items.iter().find(|i| i.name == "app-a").unwrap();
    assert_eq!(app_a.size_bytes, 100);

    // Nested files (subdir/file2 + subdir/file3) are summed into the top-level entry.
    let app_b = items.iter().find(|i| i.name == "app-b").unwrap();
    assert_eq!(app_b.size_bytes, 50 + 75);
}

#[test]
fn hidden_cache_directories_are_included() {
    // A hidden dotfile-style cache entry must not be silently skipped: it takes up real
    // space just like any other entry.
    let items = scan_cache(&fixture("cache"));
    let hidden = items.iter().find(|i| i.name == ".hidden-cache");
    assert!(hidden.is_some(), "the hidden cache entry was not scanned");
    assert_eq!(hidden.unwrap().size_bytes, 30);
}

#[test]
fn cache_items_are_ordered_largest_first() {
    let items = scan_cache(&fixture("cache"));
    let sizes: Vec<u64> = items.iter().map(|i| i.size_bytes).collect();
    let mut sorted = sizes.clone();
    sorted.sort_by(|a, b| b.cmp(a));
    assert_eq!(sizes, sorted);
}

#[test]
fn an_empty_cache_directory_yields_no_items_rather_than_an_error() {
    let items = scan_cache(&fixture("empty-cache"));
    assert!(items.is_empty());
}

#[test]
fn a_missing_directory_yields_no_items_rather_than_a_panic() {
    // A user who has never used the app may not have a Trash directory at all yet.
    let items = scan_trash(&fixture("does-not-exist"));
    assert!(items.is_empty());
}

#[test]
fn trash_items_carry_their_original_path_and_deletion_date() {
    let items = scan_trash(&fixture("trash"));
    let item = items
        .iter()
        .find(|i| i.name == "deleted-file.txt")
        .expect("deleted-file.txt was not scanned");

    assert_eq!(item.size_bytes, 40);
    assert_eq!(
        item.original_path.as_deref(),
        Some("/home/user/Documents/deleted-file.txt")
    );
    assert_eq!(item.deleted_at.as_deref(), Some("2026-07-20T10:15:00"));
}

#[test]
fn a_trash_item_without_metadata_is_still_listed() {
    // The file is real and deletable even though its .trashinfo is missing; only the
    // metadata is absent, not the item.
    let items = scan_trash(&fixture("trash"));
    let item = items
        .iter()
        .find(|i| i.name == "no-metadata.txt")
        .expect("no-metadata.txt was dropped because its .trashinfo is missing");

    assert_eq!(item.size_bytes, 10);
    assert_eq!(item.original_path, None);
    assert_eq!(item.deleted_at, None);
}

#[test]
fn only_deb_and_udeb_files_are_listed_from_the_archive_cache() {
    let items = scan_apt_archives(&fixture("apt-archives"));
    let names: Vec<&str> = items.iter().map(|i| i.name.as_str()).collect();

    assert!(names.contains(&"foo-package_1.2.3_amd64.deb"));
    assert!(names.contains(&"bar-package_4.5.6_amd64.udeb"));
    assert!(
        !names.contains(&"not-a-package.txt"),
        "a non-package file was listed for deletion"
    );
}

#[test]
fn the_partial_download_directory_is_never_scanned() {
    // partial/ holds downloads that are not finished yet; deleting them mid-download is
    // not "basic cleanup", it's data loss for an update in progress.
    let items = scan_apt_archives(&fixture("apt-archives"));
    assert!(
        items
            .iter()
            .all(|i| !i.path.to_string_lossy().contains("partial")),
        "a file inside partial/ was scanned"
    );
}

#[test]
fn apt_archive_sizes_are_exact() {
    let items = scan_apt_archives(&fixture("apt-archives"));
    let foo = items
        .iter()
        .find(|i| i.name == "foo-package_1.2.3_amd64.deb")
        .unwrap();
    assert_eq!(foo.size_bytes, 200);
}
