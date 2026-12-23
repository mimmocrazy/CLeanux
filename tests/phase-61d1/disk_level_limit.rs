//! Phase 61D.1 — a huge folder no longer arrives whole.
//!
//! Opening a `node_modules` froze the window: every child was serialised and handed to the
//! webview at once. A level now lists its biggest children up to a limit and sums the rest, and
//! the sums have to be honest — listed plus hidden is the folder's size, and nothing is lost.
//!
//! Every tree lives under the system temporary directory, per the project's isolation rule.

use std::path::{Path, PathBuf};

use cleanux_disk::{scan, ScanControl, ScanOptions};

use super::{level_limit, level_response, DISK_LEVEL_LIMIT, DISK_LEVEL_MAX};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-levellimit-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// `count` folders, folder `i` holding a file of `(i + 1) * 4096` bytes so every size differs.
fn many_folders(root: &Path, count: usize) {
    for i in 0..count {
        let dir = root.join(format!("pkg-{i:04}"));
        std::fs::create_dir_all(&dir).expect("dir");
        std::fs::write(dir.join("index.js"), vec![b'x'; (i + 1) * 4096]).expect("write");
    }
}

fn scanned(root: &Path) -> cleanux_disk::Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

#[test]
fn a_level_lists_the_biggest_and_sums_the_rest() {
    let root = temp_dir("split");
    many_folders(&root, 30);
    let scan = scanned(&root);

    let level = level_response(&scan, None, 10).expect("level").level;

    assert_eq!(level.children.len(), 10);
    assert_eq!(level.hidden.count, 20);
    // Biggest first: the listed ten are the ten largest folders.
    assert_eq!(level.children[0].name, "pkg-0029");
    assert!(level
        .children
        .windows(2)
        .all(|pair| pair[0].disk_bytes >= pair[1].disk_bytes));
    let smallest_listed = level.children.last().unwrap().disk_bytes;
    assert!(level.hidden.disk_bytes > 0);
    assert!(level.hidden.disk_bytes <= smallest_listed * 20);

    // Honest totals: what is listed plus what is summed is the folder's own size.
    let listed: u64 = level.children.iter().map(|c| c.disk_bytes).sum();
    let children_total: u64 = scan.tree.children.iter().map(|c| c.disk_bytes).sum();
    assert_eq!(listed + level.hidden.disk_bytes, children_total);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_level_under_the_limit_hides_nothing() {
    let root = temp_dir("under");
    many_folders(&root, 5);
    let scan = scanned(&root);

    let level = level_response(&scan, None, DISK_LEVEL_LIMIT)
        .expect("level")
        .level;

    assert_eq!(level.children.len(), 5);
    assert_eq!(level.hidden.count, 0);
    assert_eq!(level.hidden.disk_bytes, 0);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_deeper_level_is_capped_the_same_way() {
    let root = temp_dir("deep");
    many_folders(&root.join("node_modules"), 25);
    let scan = scanned(&root);

    let level = level_response(&scan, Some(&root.join("node_modules")), 20)
        .expect("level")
        .level;

    assert_eq!(level.entry.name, "node_modules");
    assert_eq!(level.entry.child_count, 25);
    assert_eq!(level.children.len(), 20);
    assert_eq!(level.hidden.count, 5);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn the_requested_limit_defaults_and_is_bounded() {
    assert_eq!(level_limit(None), DISK_LEVEL_LIMIT);
    assert_eq!(level_limit(Some(400)), 400);
    // Zero would list nothing at all; a huge number would bring the freeze back.
    assert_eq!(level_limit(Some(0)), 1);
    assert_eq!(level_limit(Some(usize::MAX)), DISK_LEVEL_MAX);
}
