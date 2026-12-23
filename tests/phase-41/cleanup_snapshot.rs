//! Phase 41 — the deletion snapshot in `src-tauri/src/cleanup.rs`.
//!
//! `prompt_bug_audit.md` found that every `CleanupCategory` except `AptArchives` deleted
//! whatever the frontend sent, confined only to `$HOME`/`cache_root()` at large — a scan was
//! never consulted again after it produced a report. A manipulated or buggy IPC call could name
//! any path under that root, scanned or not, and it would go. `CleanupState` closes that: a
//! delete is now refused unless the path was part of the *last* scan of that exact category.
//!
//! Most cases below are refused inside `CleanupState::validate` itself, before `delete_validated`
//! ever calls `home_directory()`/`cache_root()` — an unscanned path never reaches the filesystem
//! at all, so those tests need no environment setup. The two that must prove the full stack still
//! holds (a scanned item really deletes; a scanned-but-escaping path is still refused underneath)
//! do point `HOME` at a temporary directory, guarded by the same `env_lock()` idiom
//! `tests/phase-21d/preferences.rs` uses — `HOME` is process-wide, and this crate's own unit
//! tests (this module included) run as one shared test binary. No other module in that binary
//! reads or sets `HOME`/`XDG_CACHE_HOME`/`XDG_DATA_HOME`, so this lock only ever contends with
//! itself.
//!
//! Everything here runs in a temporary directory built by the test. Nothing touches the real
//! home directory, per the project's isolation rule.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Barrier, Mutex, MutexGuard, OnceLock};

use super::{delete_validated, CleanupCategory, CleanupState};

fn write(path: &Path, contents: &str) {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, contents).expect("write");
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase41-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// One environment, one test at a time.
fn env_lock() -> MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A temporary `$HOME`, held for the guard's lifetime. Only the tests that must reach all the
/// way through `delete_confined` need this — everything `CleanupState::validate` refuses on its
/// own never calls `home_directory()`.
struct Home {
    root: PathBuf,
    _guard: MutexGuard<'static, ()>,
}

impl Home {
    fn new(name: &str) -> Self {
        let guard = env_lock();
        let root = temp_dir(name);
        std::env::set_var("HOME", &root);
        Self {
            root,
            _guard: guard,
        }
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        std::env::remove_var("HOME");
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn no_snapshot_at_all_refuses_the_request() {
    // Nothing was ever scanned this session — this never even looks at `$HOME`.
    let state = CleanupState::new();

    let result = delete_validated(
        &state,
        CleanupCategory::DevCache,
        vec![PathBuf::from("/nonexistent/does-not-matter")],
    );

    assert!(result.is_err(), "no scan has run, so nothing is deletable");
}

#[test]
fn a_path_absent_from_the_scan_is_refused_and_untouched() {
    let home = temp_dir("absent");
    let item = home.join("project/target");
    write(&item.join("marker"), "still here");

    let state = CleanupState::new();
    // The scan found something else entirely — never this path.
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(home.join("project/node_modules"), 0)]),
        )
        .expect("record");

    let result = delete_validated(&state, CleanupCategory::DevCache, vec![item.clone()]);

    assert!(result.is_err(), "the path was never part of this scan");
    assert!(
        item.join("marker").exists(),
        "an unscanned path must survive untouched"
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_file_created_after_the_scan_is_refused() {
    let home = temp_dir("created-after");
    let state = CleanupState::new();
    // The scan ran before this file existed, so its snapshot is empty.
    state
        .record(CleanupCategory::DevCache, BTreeMap::new())
        .expect("record");

    let item = home.join("project/.venv");
    write(&item.join("marker"), "created after the scan ran");

    let result = delete_validated(&state, CleanupCategory::DevCache, vec![item.clone()]);

    assert!(
        result.is_err(),
        "a scan cannot have found a file that did not exist yet"
    );
    assert!(item.join("marker").exists());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_scanned_item_is_deleted() {
    let home = Home::new("scanned");
    let item = home.root.join("project/target");
    write(&item.join("marker"), "build output");

    let state = CleanupState::new();
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(item.clone(), 0)]),
        )
        .expect("record");

    let message = delete_validated(&state, CleanupCategory::DevCache, vec![item.clone()])
        .expect("a scanned item must be deletable");

    assert!(!item.exists(), "reported: {message}");
}

#[test]
fn a_successful_delete_invalidates_the_snapshot() {
    let home = Home::new("invalidated");
    let item = home.root.join("project/target");
    write(&item.join("marker"), "build output");

    let state = CleanupState::new();
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(item.clone(), 0)]),
        )
        .expect("record");
    delete_validated(&state, CleanupCategory::DevCache, vec![item.clone()]).expect("first delete");

    // Same category, same path — but the snapshot describing it is already gone.
    let second = delete_validated(&state, CleanupCategory::DevCache, vec![item]);

    assert!(
        second.is_err(),
        "a cleared snapshot must refuse a second request for the same path"
    );
}

#[test]
fn a_traversal_is_still_refused_even_when_nominally_scanned() {
    let home = Home::new("traversal");
    let outside = temp_dir("traversal-outside");
    write(&outside.join("secret"), "do not touch");

    // `<home>/../<outside>/secret`: the parent canonicalises outside `$HOME`. A real scan could
    // never have produced a `..` segment, but the boundary underneath the snapshot check must
    // hold even if one somehow reached it.
    let escaping = home
        .root
        .join("..")
        .join(
            outside
                .file_name()
                .expect("outside has a name")
                .to_string_lossy()
                .to_string(),
        )
        .join("secret");

    let state = CleanupState::new();
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(escaping.clone(), 0)]),
        )
        .expect("record");

    let result = delete_validated(&state, CleanupCategory::DevCache, vec![escaping]);

    assert!(
        result.is_err(),
        "confined_target must still refuse a path that escapes $HOME"
    );
    assert!(outside.join("secret").exists());

    std::fs::remove_dir_all(&outside).ok();
}

#[test]
fn a_symlink_escaping_home_is_deleted_as_a_link_even_when_scanned() {
    let home = Home::new("symlink");
    let outside = temp_dir("symlink-outside");
    let target = outside.join("real-file");
    write(&target, "the file the link points at");

    let link = home.root.join("project/link-to-real-file");
    std::fs::create_dir_all(link.parent().expect("parent")).expect("parent dir");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let state = CleanupState::new();
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(link.clone(), 0)]),
        )
        .expect("record");

    // The link itself sits inside $HOME, so the snapshot check and confined_target both allow
    // it — but confined_target never follows it: only the link goes, never its target.
    let message = delete_validated(&state, CleanupCategory::DevCache, vec![link.clone()])
        .expect("the link itself is inside $HOME");

    assert!(
        link.symlink_metadata().is_err(),
        "the link is gone: {message}"
    );
    assert!(
        target.exists(),
        "the symlink's target lives outside $HOME and must survive"
    );

    std::fs::remove_dir_all(&outside).ok();
}

// --- Post-verification fix: `take_validated` replaces `validate` + `invalidate` -------------
//
// The tests above still exercise `delete_validated` end to end. The three below exercise the
// atomic consume-at-validation-time behavior directly through `CleanupState::take_validated`,
// using real thread interleaving synchronized with a `Barrier` or a channel — never `sleep` — so
// the ordering each test relies on is guaranteed, not merely probable.

#[test]
fn two_concurrent_deletes_on_the_same_snapshot_only_one_can_proceed() {
    // No filesystem needed: `take_validated` consumes the snapshot before either caller would
    // touch a path, so this is a pure race over the in-memory slot.
    let state = Arc::new(CleanupState::new());
    let item = PathBuf::from("/tmp/two-concurrent-deletes-item");
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(item.clone(), 0)]),
        )
        .expect("record");

    let barrier = Arc::new(Barrier::new(2));

    let run = |state: Arc<CleanupState>, barrier: Arc<Barrier>, item: PathBuf| {
        std::thread::spawn(move || {
            barrier.wait();
            state
                .take_validated(CleanupCategory::DevCache, &[item])
                .expect("take_validated does not itself fail")
        })
    };

    let first = run(Arc::clone(&state), Arc::clone(&barrier), item.clone());
    let second = run(Arc::clone(&state), Arc::clone(&barrier), item);

    let (allowed_first, _) = first.join().expect("first thread");
    let (allowed_second, _) = second.join().expect("second thread");

    let winners = usize::from(!allowed_first.is_empty()) + usize::from(!allowed_second.is_empty());
    assert_eq!(
        winners, 1,
        "exactly one of two concurrent takes on the same snapshot must see it — got \
         allowed_first={allowed_first:?}, allowed_second={allowed_second:?}"
    );
}

#[test]
fn a_scan_completing_while_a_delete_is_in_flight_is_not_erased_by_it() {
    // Forces this exact interleaving, with no sleep involved:
    //   1. the delete thread consumes the old snapshot via `take_validated`
    //   2. only then does the main thread `record()` a fresh scan
    //   3. only then does the delete thread's `take_validated` call return
    // A pre-fix `validate()` + post-delete `invalidate()` split would have let step 3's
    // (nonexistent, in the old design, separate) invalidation land after step 2 and wipe the
    // fresh snapshot out. `take_validated` has no such later step to race against.
    let state = Arc::new(CleanupState::new());
    let old_item = PathBuf::from("/tmp/scan-during-delete-old");
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(old_item.clone(), 0)]),
        )
        .expect("record old");

    let (consumed_tx, consumed_rx) = mpsc::channel::<()>();
    let (proceed_tx, proceed_rx) = mpsc::channel::<()>();

    let delete_state = Arc::clone(&state);
    let delete_thread = std::thread::spawn(move || {
        let taken = delete_state
            .take_validated(CleanupCategory::DevCache, &[old_item])
            .expect("take_validated");
        consumed_tx.send(()).expect("signal consumed");
        // Held "in flight" until the main thread's concurrent record() below has landed.
        proceed_rx.recv().expect("wait for the go-ahead");
        taken
    });

    consumed_rx
        .recv()
        .expect("the delete has consumed the old snapshot");

    let new_item = PathBuf::from("/tmp/scan-during-delete-new");
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(new_item.clone(), 0)]),
        )
        .expect("record while the delete above is still in flight");

    proceed_tx.send(()).expect("let the delete finish");

    let (allowed_old, _) = delete_thread.join().expect("delete thread");
    assert_eq!(
        allowed_old,
        vec![(PathBuf::from("/tmp/scan-during-delete-old"), 0)],
        "the in-flight delete must still have consumed the old snapshot"
    );

    let (allowed_new, refused_new) = state
        .take_validated(CleanupCategory::DevCache, &[new_item])
        .expect("take_validated on the fresh snapshot");
    assert_eq!(
        allowed_new.len(),
        1,
        "the scan that completed during the delete must survive it, refused={refused_new}"
    );
}

#[test]
fn a_failed_delete_does_not_leave_a_reusable_snapshot() {
    let state = CleanupState::new();
    // No parent directory exists on disk for this path, so `confined_target` (which requires
    // the target's parent to canonicalize) refuses it and `delete_confined` reports failure —
    // without ever needing real files, since the snapshot is already consumed before that
    // filesystem check runs at all.
    let item = PathBuf::from("/nonexistent/parent/dir/for-a-failed-delete/item");
    state
        .record(
            CleanupCategory::DevCache,
            BTreeMap::from([(item.clone(), 0)]),
        )
        .expect("record");

    let first = delete_validated(&state, CleanupCategory::DevCache, vec![item.clone()]);
    assert!(
        first.is_err(),
        "a path whose parent dir does not exist cannot be deleted"
    );

    let second = delete_validated(&state, CleanupCategory::DevCache, vec![item]);
    assert!(
        second.is_err(),
        "a failed delete must not leave the old snapshot reusable — a fresh scan is required"
    );
}
