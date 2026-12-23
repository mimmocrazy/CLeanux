//! Phase 22E — the hard-link badge, which was false on every row it appeared on.
//!
//! `raw_size` used to set `hard_linked = meta.nlink() > 1`, which is the right test for a file
//! and a meaningless one for a directory. On Linux a directory's link count is
//! `2 + its subdirectory count` — `.` plus each child's `..` — so `nlink > 1` is structurally
//! true of every directory that has ever had a subdirectory. The Disk usage screen showed a
//! *"hard link"* badge on every top-level folder in the home directory as a result, and the
//! badge said nothing about any data being shared.
//!
//! The three tests below are, in order: the badge is gone where it was wrong, the badge is still
//! there where it was right, and — the one that actually matters — **the totals did not move**.
//! The flag is read by the deduplication pass as well as by the UI, so a change to what it flags
//! is a change to what gets counted until proven otherwise.
//!
//! Every tree is built under the system temporary directory and removed again. Nothing here
//! touches the real home directory, per the project's isolation rule.

use std::path::{Path, PathBuf};

use cleanux_disk::{scan, DiskEntry, ScanControl, ScanOptions};

/// A fresh temporary directory named after the test using it.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-hardlink-{name}-{}-{}",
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

fn child<'a>(tree: &'a DiskEntry, name: &str) -> &'a DiskEntry {
    tree.children
        .iter()
        .find(|entry| entry.name == name)
        .unwrap_or_else(|| panic!("no child named {name} in {:?}", tree.children))
}

fn walk(root: &Path) -> cleanux_disk::Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

/// Every node of a finished tree, root included, so a claim can be made about all of them.
fn flatten(entry: &DiskEntry, into: &mut Vec<(String, bool)>) {
    into.push((entry.name.clone(), entry.hard_linked));
    for node in &entry.children {
        flatten(node, into);
    }
}

// ------------------------------------------------------------------ a directory is never one

#[test]
fn a_directory_with_subdirectories_is_not_flagged() {
    // Three subdirectories give the parent `nlink == 5`. Before this phase that was the whole
    // test and the badge appeared; nothing about this tree shares a single byte.
    let root = temp_dir("dir-nlink");
    write(&root.join("photos/a.bin"), 1_000);
    write(&root.join("music/b.bin"), 1_000);
    write(&root.join("code/c.bin"), 1_000);

    let result = walk(&root);

    assert!(
        !result.tree.hard_linked,
        "the root has three subdirectories, so nlink > 1, and none of that is a hard link"
    );
    for name in ["photos", "music", "code"] {
        assert!(!child(&result.tree, name).hard_linked, "{name} was flagged");
    }

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn no_directory_anywhere_in_a_deep_tree_is_flagged() {
    // The screenshot that started this showed the badge on *every* top-level folder. The
    // assertion is therefore about the whole tree, not about one node the fix happened to reach.
    let root = temp_dir("deep");
    write(&root.join("a/b/c/d/leaf.bin"), 4_000);
    write(&root.join("a/b/second/leaf.bin"), 4_000);
    write(&root.join("a/sibling/leaf.bin"), 4_000);

    let result = walk(&root);
    let mut nodes = Vec::new();
    flatten(&result.tree, &mut nodes);

    let flagged: Vec<&String> = nodes
        .iter()
        .filter(|(_, linked)| *linked)
        .map(|(name, _)| name)
        .collect();

    assert!(
        flagged.is_empty(),
        "nothing in this tree is hard linked, yet these were flagged: {flagged:?}"
    );
    assert_eq!(
        result.summary.hard_links_deduplicated, 0,
        "and nothing was deduplicated either"
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn an_empty_directory_is_not_flagged_either() {
    // `nlink == 2` for a childless directory, which the old test read as "> 1" as well.
    let root = temp_dir("empty-dir");
    std::fs::create_dir(root.join("nothing")).expect("mkdir");

    let result = walk(&root);

    assert!(!child(&result.tree, "nothing").hard_linked);

    std::fs::remove_dir_all(&root).ok();
}

// ------------------------------------------------------------------- a file still is when it is

#[test]
fn two_paths_to_one_file_are_both_flagged() {
    let root = temp_dir("file-link");
    let original = root.join("original.bin");
    write(&original, 40_000);
    std::fs::hard_link(&original, root.join("second.bin")).expect("hard link");

    let result = walk(&root);

    assert!(
        child(&result.tree, "original.bin").hard_linked,
        "a file with two paths is the case the badge was written for"
    );
    assert!(child(&result.tree, "second.bin").hard_linked);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn one_inode_reached_twice_is_counted_once() {
    // The flag drives the deduplication pass, so removing it from directories must not have
    // removed it from the case that actually needs it.
    let root = temp_dir("file-dedup");
    let original = root.join("holder/original.bin");
    write(&original, 40_000);
    std::fs::hard_link(&original, root.join("elsewhere.bin")).expect("hard link");

    let single = temp_dir("file-dedup-control");
    write(&single.join("holder/original.bin"), 40_000);

    let linked = walk(&root);
    let control = walk(&single);

    assert_eq!(
        linked.summary.hard_links_deduplicated, 1,
        "the second path to the same inode is the one that is dropped"
    );
    assert_eq!(
        linked.summary.disk_bytes, control.summary.disk_bytes,
        "two paths to one file cost what one path to it costs"
    );
    // Which of the two paths keeps the bytes is whichever the walk reached first, and that is
    // `read_dir` order — not something to pin down in a test. What must hold is that exactly one
    // of them was dropped, and that the dropped one says so rather than showing a silent zero.
    let dropped = [
        child(&linked.tree, "elsewhere.bin"),
        child(child(&linked.tree, "holder"), "original.bin"),
    ]
    .into_iter()
    .filter(|entry| entry.excluded_from_total)
    .count();

    assert_eq!(dropped, 1, "exactly one of the two paths carries the bytes");

    std::fs::remove_dir_all(&root).ok();
    std::fs::remove_dir_all(&single).ok();
}

// -------------------------------------------------------------------- the regression that counts

#[test]
fn the_total_for_a_tree_of_directories_is_unchanged_by_the_fix() {
    // The guard that matters. `hard_linked` is not only a badge: `deduplicate` consumes one
    // inode key for every node the flag is set on, and the push and the consume have to stay in
    // lockstep. If flagging fewer nodes had misaligned them, the totals of a tree with no hard
    // links at all would have moved — so this compares the reported total against the same
    // bytes measured independently, without the walk.
    let root = temp_dir("total");
    write(&root.join("one/a.bin"), 10_000);
    write(&root.join("one/nested/b.bin"), 20_000);
    write(&root.join("two/c.bin"), 30_000);
    write(&root.join("d.bin"), 40_000);

    let result = walk(&root);
    let expected = disk_bytes_of_tree(&root);

    assert_eq!(
        result.summary.disk_bytes, expected,
        "the walk's total must be the sum of what is on disk under it"
    );
    assert_eq!(result.summary.hard_links_deduplicated, 0);
    assert_eq!(
        result.tree.disk_bytes, result.summary.disk_bytes,
        "the root node and the summary must agree"
    );

    std::fs::remove_dir_all(&root).ok();
}

/// `st_blocks * 512` over every path under `root`, the root included — computed here without
/// going through the crate, so the comparison above is against the filesystem and not against
/// the same code restated.
fn disk_bytes_of_tree(root: &Path) -> u64 {
    use std::os::unix::fs::MetadataExt;

    let meta = std::fs::symlink_metadata(root).expect("metadata");
    let mut total = meta.blocks() * 512;

    if meta.is_dir() {
        for entry in std::fs::read_dir(root).expect("read_dir") {
            total += disk_bytes_of_tree(&entry.expect("entry").path());
        }
    }

    total
}
