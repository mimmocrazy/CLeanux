//! Phase 8 — the walk in `cleanux-disk`.
//!
//! Every test builds its own tree under the system temporary directory and removes it again.
//! Nothing here reads the real home directory or the real filesystem layout, per the project's
//! isolation rule.
//!
//! What is being checked is mostly *honesty*: that a size the scan reports is a size the user
//! could actually free, and that everything the scan could not measure is visible rather than
//! folded into a zero.

use std::path::{Path, PathBuf};

use cleanux_disk::{scan, EntryKind, ScanControl, ScanError, ScanOptions};

/// A fresh temporary directory named after the test using it.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-disk-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn write(path: &Path, bytes: usize) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, vec![b'x'; bytes]).expect("write");
}

fn child<'a>(tree: &'a cleanux_disk::DiskEntry, name: &str) -> &'a cleanux_disk::DiskEntry {
    tree.children
        .iter()
        .find(|entry| entry.name == name)
        .unwrap_or_else(|| panic!("no child named {name} in {:?}", tree.children))
}

fn walk(root: &Path) -> cleanux_disk::Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

#[test]
fn children_are_listed_biggest_first() {
    let root = temp_dir("sorted");
    write(&root.join("small.bin"), 100);
    write(&root.join("large.bin"), 200_000);
    write(&root.join("medium.bin"), 50_000);

    let result = walk(&root);
    let names: Vec<&str> = result
        .tree
        .children
        .iter()
        .map(|entry| entry.name.as_str())
        .collect();

    assert_eq!(names, vec!["large.bin", "medium.bin", "small.bin"]);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_parent_total_is_the_sum_of_its_children() {
    let root = temp_dir("nested");
    write(&root.join("top.bin"), 10_000);
    write(&root.join("inner/one.bin"), 20_000);
    write(&root.join("inner/deeper/two.bin"), 30_000);

    let result = walk(&root);
    let inner = child(&result.tree, "inner");
    let deeper = child(inner, "deeper");

    let inner_children: u64 = inner.children.iter().map(|c| c.disk_bytes).sum();
    assert_eq!(
        inner.disk_bytes,
        inner_children + own_size(&root.join("inner")),
        "a directory's total is its own inode plus everything under it"
    );
    assert!(deeper.disk_bytes >= 30_000);
    assert_eq!(
        result.summary.disk_bytes, result.tree.disk_bytes,
        "the summary and the tree must not be able to disagree"
    );

    std::fs::remove_dir_all(&root).ok();
}

/// The blocks a directory's own inode occupies — part of the total, and not always zero.
fn own_size(path: &Path) -> u64 {
    use std::os::unix::fs::MetadataExt;
    std::fs::symlink_metadata(path).map_or(0, |meta| meta.blocks() * 512)
}

#[test]
fn apparent_size_and_disk_usage_are_reported_separately() {
    let root = temp_dir("apparent");
    // 10 bytes of content occupy a whole filesystem block on any ordinary filesystem.
    write(&root.join("tiny.bin"), 10);

    let result = walk(&root);
    let tiny = child(&result.tree, "tiny.bin");

    assert_eq!(tiny.apparent_bytes, 10, "st_size is what the file claims");
    assert!(
        tiny.disk_bytes >= tiny.apparent_bytes,
        "a 10-byte file does not occupy 10 bytes of disk: {} vs {}",
        tiny.disk_bytes,
        tiny.apparent_bytes
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_hard_link_is_counted_once_and_flagged_at_both_paths() {
    let root = temp_dir("hardlink");
    let original = root.join("original.bin");
    write(&original, 100_000);
    let linked = root.join("linked.bin");
    std::fs::hard_link(&original, &linked).expect("hard link");

    let result = walk(&root);
    let first = child(&result.tree, "linked.bin");
    let second = child(&result.tree, "original.bin");

    assert!(first.hard_linked && second.hard_linked, "both paths say so");
    assert_eq!(
        result.summary.hard_links_deduplicated, 1,
        "exactly one of the two paths contributed nothing"
    );
    assert_eq!(
        first.disk_bytes + second.disk_bytes,
        std::cmp::max(first.disk_bytes, second.disk_bytes),
        "the same bytes must not be counted at both paths"
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_symlink_contributes_only_its_own_size() {
    let root = temp_dir("symlink");
    let elsewhere = temp_dir("symlink-target");
    let target = elsewhere.join("big.bin");
    write(&target, 500_000);

    let link = root.join("link");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let result = walk(&root);
    let entry = child(&result.tree, "link");

    assert_eq!(entry.kind, EntryKind::Symlink);
    assert!(
        entry.apparent_bytes < 4096,
        "a link is the length of its target's path, not the size of the file: {}",
        entry.apparent_bytes
    );
    assert!(
        result.summary.disk_bytes < 500_000,
        "following the link would have added half a megabyte that deleting it would not free"
    );

    std::fs::remove_dir_all(&root).ok();
    std::fs::remove_dir_all(&elsewhere).ok();
}

#[test]
fn a_symlink_loop_terminates() {
    let root = temp_dir("loop");
    let inner = root.join("inner");
    std::fs::create_dir_all(&inner).expect("inner");
    // `inner/back` points at the directory containing it: a classic infinite descent, harmless
    // only because links are never followed.
    std::os::unix::fs::symlink(&root, inner.join("back")).expect("symlink");

    let result = walk(&root);

    assert_eq!(child(&result.tree, "inner").children.len(), 1);
    assert_eq!(
        child(child(&result.tree, "inner"), "back").kind,
        EntryKind::Symlink
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn an_unreadable_directory_is_reported_not_zeroed() {
    use std::os::unix::fs::PermissionsExt;

    let root = temp_dir("unreadable");
    let locked = root.join("locked");
    write(&locked.join("hidden.bin"), 10_000);

    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o000)).expect("chmod");

    // Running as root defeats the whole point of this test: root reads it anyway.
    let readable_anyway = std::fs::read_dir(&locked).is_ok();

    let result = walk(&root);

    if !readable_anyway {
        let entry = child(&result.tree, "locked");
        assert!(
            entry.unreadable,
            "the entry says the scan could not enter it"
        );
        assert!(
            result.summary.unreadable_count >= 1,
            "and the summary counts it, so the total is not silently short"
        );
        assert!(result
            .summary
            .unreadable_examples
            .iter()
            .any(|path| path.ends_with("locked")));
    }

    std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).ok();
    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn an_empty_directory_scans_to_nothing_without_failing() {
    let root = temp_dir("empty");

    let result = walk(&root);

    assert!(result.tree.children.is_empty());
    assert_eq!(result.summary.entries_seen, 0);
    assert!(!result.summary.cancelled);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_missing_root_is_an_error_not_an_empty_result() {
    let missing = std::env::temp_dir().join("cleanux-disk-does-not-exist-4a3f9c");

    let refused = scan(&missing, ScanOptions::default(), &ScanControl::new());

    assert_eq!(refused, Err(ScanError::NotFound(missing)));
}

#[test]
fn a_file_as_root_is_an_error() {
    let root = temp_dir("file-root");
    let file = root.join("not-a-directory.bin");
    write(&file, 10);

    let refused = scan(&file, ScanOptions::default(), &ScanControl::new());

    assert_eq!(refused, Err(ScanError::NotADirectory(file)));

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_cancelled_scan_says_it_is_partial() {
    let root = temp_dir("cancelled");
    for index in 0..40 {
        write(&root.join(format!("dir-{index}/file.bin")), 1_000);
    }

    let control = ScanControl::new();
    control.cancel(); // Cancelled before it starts: the strongest form of "stop".

    let result =
        scan(&root, ScanOptions::default(), &control).expect("a partial scan, not an error");

    assert!(
        result.summary.cancelled,
        "a partial total must never be presented as a complete one"
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn cancelling_partway_keeps_a_coherent_tree() {
    let root = temp_dir("cancel-partway");
    for index in 0..60 {
        write(&root.join(format!("dir-{index}/file.bin")), 4_000);
    }

    let control = ScanControl::new();
    let uncancelled = walk(&root);

    // Cancel from another thread while the walk runs. Whichever side wins the race, the result
    // has to be self-consistent: the tree and the summary agree, and it is labelled honestly.
    let control = std::sync::Arc::new(control);
    let flag = std::sync::Arc::clone(&control);
    let stopper = std::thread::spawn(move || flag.cancel());
    let result = scan(&root, ScanOptions::default(), &control).expect("scan");
    stopper.join().expect("stopper");

    assert_eq!(result.summary.disk_bytes, result.tree.disk_bytes);
    assert!(result.summary.disk_bytes <= uncancelled.summary.disk_bytes);
    if result.summary.cancelled {
        assert!(result.tree.children.len() <= uncancelled.tree.children.len());
    }

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn progress_is_visible_while_the_walk_runs() {
    let root = temp_dir("progress");
    for index in 0..20 {
        write(&root.join(format!("file-{index}.bin")), 1_000);
    }

    let control = ScanControl::new();
    let result = scan(&root, ScanOptions::default(), &control).expect("scan");
    let (entries, bytes) = control.progress();

    assert!(entries >= 21, "20 files and the root: {entries}");
    assert!(bytes >= result.summary.disk_bytes.min(20_000));

    control.reset();
    assert_eq!(control.progress(), (0, 0));
    assert!(!control.is_cancelled());

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn deep_nesting_does_not_overflow_the_stack() {
    let root = temp_dir("deep");
    let mut path = root.clone();
    for _ in 0..2_000 {
        path = path.join("d");
    }
    std::fs::create_dir_all(&path).expect("deep tree");
    write(&path.join("leaf.bin"), 1_000);

    let result = walk(&root);

    assert!(result.summary.entries_seen >= 2_000);
    assert!(result.summary.disk_bytes >= 1_000);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn entry_counts_describe_everything_beneath() {
    let root = temp_dir("counts");
    write(&root.join("a.bin"), 10);
    write(&root.join("sub/b.bin"), 10);
    write(&root.join("sub/c.bin"), 10);

    let result = walk(&root);

    // a.bin, sub, sub/b.bin, sub/c.bin
    assert_eq!(result.tree.entry_count, 4);
    assert_eq!(child(&result.tree, "sub").entry_count, 2);

    std::fs::remove_dir_all(&root).ok();
}
