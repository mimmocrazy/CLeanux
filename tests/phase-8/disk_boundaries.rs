//! Phase 8 — what the disk usage viewer is allowed to delete.
//!
//! The viewer can show any directory the user can read, including places outside their home.
//! Deleting is a different question, and this file is where the answer is enforced: only inside
//! `$HOME`, only inside the folder that was scanned, only entries that scan actually measured,
//! and never from a scan that was cancelled halfway.
//!
//! Every test builds its own tree under the system temporary directory and treats it as the
//! home directory. Nothing here touches the real `$HOME`, per the project's isolation rule.

use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Barrier};

use cleanux_disk::{scan, ScanControl, ScanOptions};

use super::{delete_entries, remove_targets, trail_to, DiskState};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-diskdel-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    // Canonical from here on: the confinement checks compare against canonical paths, and on a
    // machine where /tmp is a symlink an uncanonicalised root would never match.
    dir.canonicalize().expect("canonical temp dir")
}

fn write(path: &Path, contents: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, contents).expect("write");
}

/// A scanned tree, standing in for "the user scanned this folder a moment ago".
fn scanned(root: &Path) -> cleanux_disk::Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

/// Mirrors `delete_disk_items`'s body: validate-and-consume, then remove, with the lock
/// released in between. Used by the concurrency tests below to drive `DiskState` directly,
/// without standing up `try_blocking`/the Tauri async runtime this file otherwise has no need
/// for.
fn delete_via_state(
    state: &DiskState,
    paths: &[PathBuf],
    canonical_home: &Path,
) -> Result<String, String> {
    let (targets, refused) = state.take_validated_targets(paths, canonical_home)?;
    remove_targets(targets, refused)
}

#[test]
fn an_item_the_scan_measured_is_deleted() {
    let home = temp_dir("plain");
    let item = home.join("project/build.log");
    write(&item, "0123456789");

    let scan = scanned(&home);
    let message = delete_entries(&scan, std::slice::from_ref(&item), &home).expect("deleted");

    assert!(!item.exists());
    assert!(message.contains("Deleted 1 item"), "reported: {message}");

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_path_outside_the_home_directory_is_refused() {
    // The scan root is outside the home: browsing there is allowed, deleting there is not,
    // because deleting outside `$HOME` would need root and this phase adds no root action.
    let home = temp_dir("home");
    let elsewhere = temp_dir("elsewhere");
    let item = elsewhere.join("system-file.conf");
    write(&item, "do not touch");

    let scan = scanned(&elsewhere);
    let refused = delete_entries(&scan, std::slice::from_ref(&item), &home);

    assert!(refused.is_err());
    assert!(item.exists(), "a file outside the home must survive");

    std::fs::remove_dir_all(&home).ok();
    std::fs::remove_dir_all(&elsewhere).ok();
}

#[test]
fn the_scanned_root_itself_is_refused() {
    let home = temp_dir("root-refused");
    let kept = home.join("kept.bin");
    write(&kept, "still here");

    let scan = scanned(&home);
    let refused = delete_entries(&scan, std::slice::from_ref(&home), &home);

    assert!(refused.is_err(), "the root is not one of the items");
    assert!(kept.exists(), "the root's contents must survive");

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_traversal_out_of_the_scanned_root_is_refused() {
    let home = temp_dir("traversal");
    let scanned_root = home.join("downloads");
    write(&scanned_root.join("a.bin"), "in scope");
    let secret = home.join("secret.txt");
    write(&secret, "in the home, but not in the scan");

    let scan = scanned(&scanned_root);
    // `<downloads>/../secret.txt` — inside `$HOME`, outside the folder the user scanned.
    let escaping = scanned_root.join("..").join("secret.txt");
    let refused = delete_entries(&scan, &[escaping], &home);

    assert!(refused.is_err());
    assert!(secret.exists());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_path_the_scan_never_saw_is_refused() {
    let home = temp_dir("unknown");
    let scanned_root = home.join("pictures");
    write(&scanned_root.join("holiday.jpg"), "photo");

    let scan = scanned(&scanned_root);

    // Created after the scan: the user cannot have reviewed it, so it is not deletable from a
    // preview that never showed it.
    let latecomer = scanned_root.join("added-afterwards.jpg");
    write(&latecomer, "not in the preview");

    let refused = delete_entries(&scan, std::slice::from_ref(&latecomer), &home);

    assert!(refused.is_err());
    assert!(latecomer.exists());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_cancelled_scan_cannot_be_deleted_from() {
    let home = temp_dir("cancelled");
    let item = home.join("cache/blob.bin");
    write(&item, "0123456789");

    let control = ScanControl::new();
    control.cancel();
    let partial = scan(&home, ScanOptions::default(), &control).expect("a partial scan");
    assert!(partial.summary.cancelled);

    let refused = delete_entries(&partial, std::slice::from_ref(&item), &home);

    assert!(refused.is_err());
    let message = refused.unwrap_err();
    assert!(
        message.contains("cancelled"),
        "the refusal has to say why: {message}"
    );
    assert!(item.exists());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_symlink_is_deleted_as_a_link_not_as_its_target() {
    let home = temp_dir("symlink");
    let elsewhere = temp_dir("symlink-target");
    let target = elsewhere.join("real-file");
    write(&target, "the file the link points at");

    let link = home.join("link-to-real-file");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let scan = scanned(&home);
    delete_entries(&scan, std::slice::from_ref(&link), &home).expect("the link is deletable");

    assert!(link.symlink_metadata().is_err(), "the link itself is gone");
    assert!(target.exists(), "its target is outside the home and stays");

    std::fs::remove_dir_all(&home).ok();
    std::fs::remove_dir_all(&elsewhere).ok();
}

#[test]
fn a_refused_item_does_not_hide_behind_a_successful_one() {
    let home = temp_dir("mixed");
    let ok = home.join("deletable.bin");
    write(&ok, "0123456789");
    let elsewhere = temp_dir("mixed-outside");
    let outside = elsewhere.join("protected.bin");
    write(&outside, "must survive");

    let scan = scanned(&home);
    let message = delete_entries(&scan, &[ok.clone(), outside.clone()], &home).expect("partial");

    assert!(!ok.exists());
    assert!(outside.exists());
    assert!(
        message.contains("1 item(s) were refused"),
        "a partial success must say what it did not do: {message}"
    );

    std::fs::remove_dir_all(&home).ok();
    std::fs::remove_dir_all(&elsewhere).ok();
}

#[test]
fn the_trail_to_an_entry_is_the_path_the_breadcrumb_shows() {
    let home = temp_dir("trail");
    write(&home.join("a/b/c/file.bin"), "deep");

    let scan = scanned(&home);
    let trail = trail_to(&scan.tree, &home.join("a/b/c")).expect("the trail exists");
    let names: Vec<&str> = trail.iter().map(|entry| entry.name.as_str()).collect();

    assert_eq!(&names[1..], ["a", "b", "c"]);
    assert_eq!(
        trail[0].path, scan.tree.path,
        "the trail starts at the root"
    );

    assert!(
        trail_to(&scan.tree, Path::new("/etc")).is_none(),
        "a path outside the scan has no trail through it"
    );

    std::fs::remove_dir_all(&home).ok();
}

// Concurrent-snapshot-consumption tests for `DiskState::take_validated_targets`, mirroring
// `tests/phase-41/cleanup_snapshot.rs`'s three races over `CleanupState::take_validated` — the
// same atomicity requirement, applied to the disk scan's snapshot. Deterministic, no `sleep`:
// a `Barrier` forces simultaneous release for the pure race, and a pair of `mpsc` channels
// forces the exact interleaving where a fresh scan is recorded mid-delete.

#[test]
fn two_concurrent_deletes_on_the_same_snapshot_only_one_can_proceed() {
    // No deletion happens in this test — `take_validated_targets` consumes the snapshot before
    // either caller would touch the filesystem, so this is a pure race over the in-memory slot.
    let home = temp_dir("race-same-snapshot");
    let item = home.join("item.bin");
    write(&item, "0123456789");

    let state = Arc::new(DiskState::new());
    *state.last.lock().expect("lock") = Some(scanned(&home));

    let barrier = Arc::new(Barrier::new(2));

    // Whichever thread loses the race sees the slot already cleared by the winner, which
    // `take_validated_targets` reports as "nothing has been scanned yet" rather than an empty
    // target list — the same distinction `disk_children`/`last_disk_scan` draw between "never
    // scanned" and "scanned, found nothing". Both outcomes are expected here; only *two*
    // winners, or a target list from the loser, would be the bug.
    let run = |state: Arc<DiskState>, barrier: Arc<Barrier>, home: PathBuf, item: PathBuf| {
        std::thread::spawn(move || {
            barrier.wait();
            state.take_validated_targets(&[item], &home)
        })
    };

    let first = run(
        Arc::clone(&state),
        Arc::clone(&barrier),
        home.clone(),
        item.clone(),
    );
    let second = run(Arc::clone(&state), Arc::clone(&barrier), home.clone(), item);

    let result_first = first.join().expect("first thread");
    let result_second = second.join().expect("second thread");

    type TakeResult = Result<(Vec<(PathBuf, u64)>, usize), String>;
    let is_winner = |result: &TakeResult| matches!(result, Ok((targets, _)) if !targets.is_empty());
    let winners = usize::from(is_winner(&result_first)) + usize::from(is_winner(&result_second));
    assert_eq!(
        winners, 1,
        "exactly one of two concurrent takes on the same snapshot must see it — got \
         result_first={result_first:?}, result_second={result_second:?}"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_scan_completing_while_a_delete_is_in_flight_is_not_erased_by_it() {
    // Forces this exact interleaving, with no sleep involved:
    //   1. the delete thread consumes the old snapshot via `take_validated_targets`
    //   2. only then does the main thread record a fresh scan (a new `state.last`)
    //   3. only then does the delete thread's `take_validated_targets` call return
    // The old, unconditional `*guard = None` after `remove_targets` would have let step 3's
    // clear land after step 2 and wipe the fresh snapshot out. Consuming the slot inside
    // `take_validated_targets` itself, before any filesystem work, has no such later step to
    // race against.
    let home = temp_dir("scan-during-delete");
    let old_item = home.join("old.bin");
    write(&old_item, "0123456789");

    let state = Arc::new(DiskState::new());
    *state.last.lock().expect("lock") = Some(scanned(&home));

    let (consumed_tx, consumed_rx) = mpsc::channel::<()>();
    let (proceed_tx, proceed_rx) = mpsc::channel::<()>();

    let delete_state = Arc::clone(&state);
    let delete_home = home.clone();
    let delete_old_item = old_item.clone();
    let delete_thread = std::thread::spawn(move || {
        let taken = delete_state
            .take_validated_targets(&[delete_old_item], &delete_home)
            .expect("take_validated_targets");
        consumed_tx.send(()).expect("signal consumed");
        // Held "in flight" until the main thread's concurrent scan below has landed.
        proceed_rx.recv().expect("wait for the go-ahead");
        taken
    });

    consumed_rx
        .recv()
        .expect("the delete has consumed the old snapshot");

    // A fresh scan lands while the delete above is still in flight.
    let new_item = home.join("new.bin");
    write(&new_item, "freshly scanned");
    *state.last.lock().expect("lock") = Some(scanned(&home));

    proceed_tx.send(()).expect("let the delete finish");

    let (targets_old, _) = delete_thread.join().expect("delete thread");
    assert_eq!(
        targets_old.len(),
        1,
        "the in-flight delete must still have consumed the old snapshot"
    );
    assert_eq!(targets_old[0].0, old_item);

    let (targets_new, refused_new) = state
        .take_validated_targets(&[new_item], &home)
        .expect("take_validated_targets on the fresh snapshot");
    assert_eq!(
        targets_new.len(),
        1,
        "the scan that completed during the delete must survive it, refused={refused_new}"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_failed_delete_does_not_leave_a_reusable_snapshot() {
    let home = temp_dir("failed-delete");
    let item = home.join("vanishing.bin");
    write(&item, "will be removed before the delete step runs");

    let state = DiskState::new();
    *state.last.lock().expect("lock") = Some(scanned(&home));

    // Simulates a delete losing a race with something else that removed the file between the
    // scan and this delete: validation succeeds (the scan really did measure this path, and
    // its parent directory still canonicalizes), but the filesystem step that follows can no
    // longer find it.
    std::fs::remove_file(&item).expect("remove ahead of the delete step");

    let first = delete_via_state(&state, std::slice::from_ref(&item), &home);
    assert!(
        first.is_err(),
        "the target vanished, so nothing was actually deleted: {first:?}"
    );

    let second = delete_via_state(&state, &[item], &home);
    assert!(
        second.is_err(),
        "a failed delete must not leave the old snapshot reusable — a fresh scan is required"
    );
    assert!(
        matches!(&second, Err(message) if message.contains("nothing has been scanned")),
        "the second attempt must fail because the snapshot is gone, not stale contents: {second:?}"
    );

    std::fs::remove_dir_all(&home).ok();
}
