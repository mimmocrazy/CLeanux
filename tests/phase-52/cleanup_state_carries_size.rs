//! Phase 52, bug 2 — `CleanupState` carries the size a scan measured forward to the delete,
//! instead of `delete_confined`/`delete_trash_in` re-walking the target with `dir_size()`.
//!
//! Before this phase every category's snapshot was a `BTreeSet<PathBuf>`, and freeing the
//! reported byte count meant walking the target directory a second time at delete time — real
//! work repeated on directories that can be gigabytes deep, and a second measurement that could
//! answer differently from the one the user was actually shown if the filesystem changed in
//! between. `CleanupState` now stores `BTreeMap<PathBuf, u64>`: the size travels with the path
//! from `record()` through `take_validated()` to the delete, and no second walk happens.
//!
//! The decisive check below points the recorded size at something that disagrees with what a
//! fresh walk of the same path would find, and confirms the *recorded* number is what comes
//! back — proving there is no re-measurement happening underneath.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use super::{delete_confined, delete_trash_in};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase52-cleanup-size-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn write(path: &Path, contents: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, contents).expect("write");
}

#[test]
fn delete_confined_reports_the_recorded_size_not_a_fresh_walk() {
    let root = temp_dir("confined");
    let item = root.join("stale-report.bin");
    // The file on disk is 9000 bytes now — but the "scan" recorded it at 42, some time earlier.
    // A re-walk at delete time would report 9000; carrying the recorded size forward reports 42.
    write(&item, &"x".repeat(9_000));

    let message = delete_confined(&[(item.clone(), 42)], &root).expect("deleted");

    assert!(!item.exists());
    assert!(
        message.contains("42 bytes"),
        "expected the recorded size (42), not a re-measured one: {message}"
    );
}

#[test]
fn delete_trash_in_reports_the_recorded_size_not_a_fresh_walk() {
    let trash = temp_dir("trash");
    let item = trash.join("files/report.pdf");
    write(&item, &"y".repeat(5_000));

    let message = delete_trash_in(&trash, &[(item.clone(), 7)]).expect("deleted");

    assert!(!item.exists());
    assert!(
        message.contains("7 bytes"),
        "expected the recorded size (7), not a re-measured one: {message}"
    );
}

#[test]
fn take_validated_hands_back_the_size_the_scan_recorded() {
    let state = super::CleanupState::new();
    let item = PathBuf::from("/tmp/phase52-take-validated-size-item");

    state
        .record(
            super::CleanupCategory::DevCache,
            BTreeMap::from([(item.clone(), 123_456)]),
        )
        .expect("record");

    let (allowed, refused) = state
        .take_validated(
            super::CleanupCategory::DevCache,
            std::slice::from_ref(&item),
        )
        .expect("take_validated");

    assert_eq!(allowed, vec![(item, 123_456)]);
    assert_eq!(refused, 0);
}

#[test]
fn a_multi_item_scan_keeps_each_path_s_own_recorded_size() {
    let state = super::CleanupState::new();
    let small = PathBuf::from("/tmp/phase52-multi-item-small");
    let large = PathBuf::from("/tmp/phase52-multi-item-large");

    state
        .record(
            super::CleanupCategory::LargeFiles,
            BTreeMap::from([(small.clone(), 10), (large.clone(), 9_000_000)]),
        )
        .expect("record");

    let (allowed, refused) = state
        .take_validated(
            super::CleanupCategory::LargeFiles,
            &[large.clone(), small.clone()],
        )
        .expect("take_validated");

    assert_eq!(refused, 0);
    assert!(allowed.contains(&(small, 10)));
    assert!(allowed.contains(&(large, 9_000_000)));
}
