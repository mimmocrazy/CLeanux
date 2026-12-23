//! Phase 18A — reading back the scan that is already in memory.
//!
//! The backend has held the whole tree since Phase 8; `disk_children` has always answered
//! drill-downs from it without touching the filesystem. What was missing was a way to ask for
//! the *top* of that tree, so a view that had been unmounted and remounted — which is what
//! switching tabs does — had to walk the entire home directory again to redraw a screen the
//! backend could already describe.
//!
//! These tests pin the two things that makes worth having: that it answers from memory only, and
//! that "nothing has been scanned yet" stays distinguishable from "this folder is empty". The
//! second matters because the UI decides between showing a Refresh prompt and showing a result,
//! and confusing the two would mean either an empty tab or a scan the user never asked for.
//!
//! Every test builds its own tree under the system temporary directory, per the project's
//! isolation rule.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use cleanux_disk::{scan, ScanControl, ScanOptions};

use super::cached_response;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-diskcache-{name}-{}-{}",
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

fn scanned(root: &Path) -> cleanux_disk::Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

#[test]
fn nothing_scanned_yet_is_none_rather_than_an_empty_result() {
    // The distinction the whole hybrid auto-scan policy rests on. An empty `DiskLevel` here would
    // read to the UI as "your home directory holds nothing".
    let empty: Mutex<Option<cleanux_disk::Scan>> = Mutex::new(None);

    assert!(cached_response(&empty).is_none());
}

#[test]
fn a_stored_scan_comes_back_with_its_root_level_and_summary() {
    let root = temp_dir("stored");
    write(&root.join("big.bin"), 40_000);
    write(&root.join("sub/small.bin"), 1_000);

    let scan = scanned(&root);
    let expected_bytes = scan.summary.disk_bytes;
    let stored = Mutex::new(Some(scan));

    let response = cached_response(&stored).expect("the scan that was just stored");

    assert_eq!(response.summary.disk_bytes, expected_bytes);
    assert_eq!(response.level.entry.path, root);
    assert!(
        response.level.children.iter().any(|c| c.name == "big.bin"),
        "the root's children come back too, so the tab can draw without a second call"
    );
    assert_eq!(
        response.level.breadcrumb.len(),
        1,
        "at the root the trail is just the root"
    );
    assert!(response.complete);

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn the_cached_answer_does_not_depend_on_the_tree_still_being_there() {
    // This is what makes it a cache rather than a shortcut: the numbers came from the walk that
    // already happened, so deleting the tree underneath changes nothing about what is returned.
    // It is also why the tab must label a stale result rather than presenting it as live.
    let root = temp_dir("detached");
    write(&root.join("gone.bin"), 20_000);

    let scan = scanned(&root);
    let before = scan.summary.disk_bytes;
    let stored = Mutex::new(Some(scan));

    std::fs::remove_dir_all(&root).expect("remove the tree out from under it");

    let response = cached_response(&stored).expect("still answers");
    assert_eq!(response.summary.disk_bytes, before);
    assert!(response.level.children.iter().any(|c| c.name == "gone.bin"));
}

#[test]
fn a_cancelled_scan_comes_back_labelled_incomplete() {
    // A partial total must not be offered as a finished one just because it was reached from the
    // cache rather than from a fresh walk.
    let root = temp_dir("cancelled");
    write(&root.join("a.bin"), 1_000);

    let control = ScanControl::new();
    control.cancel();
    let scan = scan(&root, ScanOptions::default(), &control).expect("a partial scan");
    assert!(scan.summary.cancelled);

    let stored = Mutex::new(Some(scan));
    let response = cached_response(&stored).expect("a partial scan is still a scan");

    assert!(
        !response.complete,
        "the flag the UI uses to refuse deletion has to survive the round trip"
    );

    std::fs::remove_dir_all(&root).ok();
}
