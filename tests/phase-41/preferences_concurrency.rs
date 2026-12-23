//! Phase 41 (post-verification fix) — serializing frontend preference saves against Rust's own
//! window-geometry write.
//!
//! A follow-up review after Phase 41 shipped found that its atomic write only protected against
//! a *torn* file, not against a *lost update*: `save_preferences` (the frontend's save-queue) and
//! `remember_window_geometry` (Rust's own `WindowEvent::CloseRequested` handler) each did an
//! independent read-modify-write of the same file. If both reads landed before either write, the
//! one that wrote second overwrote the other's change with a copy taken before it ever happened
//! — valid JSON, but the wrong file, and nothing about the atomic rename would have caught it.
//! `preferences_lock` makes "read, merge, write" one indivisible step for both — see its doc
//! comment in `preferences.rs`.
//!
//! Wired inline as `#[cfg(test)]` in `preferences.rs`, exactly like `cleanup.rs`'s
//! `cleanup_snapshot` module: `store_frontend_preferences`/`store_window_geometry`/
//! `read_from_disk_at` are private, and testing the merge and the lock directly — rather than
//! through a real `Window` or a Tauri command — needs no wider visibility than that.
//!
//! Every test here uses its own temporary file passed straight to these functions, so — unlike
//! `preferences_atomic.rs`'s `[[test]]` binary — nothing touches `$XDG_CONFIG_HOME` or needs that
//! file's shared `env_lock()`: the path is a local, per-test value, never a process-wide global.

use std::path::PathBuf;
use std::sync::{Arc, Barrier};

use super::{read_from_disk_at, store_frontend_preferences, store_window_geometry, Preferences};

fn temp_file(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase41-preferences-concurrency-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir.join("preferences.json")
}

fn with_sort_column(column: &str) -> Preferences {
    Preferences {
        sort_column: column.to_string(),
        ..Preferences::default()
    }
}

#[test]
fn a_frontend_save_then_a_geometry_update_keep_both() {
    let path = temp_file("save-then-geometry");

    store_frontend_preferences(&path, with_sort_column("cpu")).expect("frontend save");
    store_window_geometry(&path, false, Some((1600, 1000))).expect("geometry save");

    let saved = read_from_disk_at(&path);
    assert_eq!(saved.sort_column, "cpu", "the frontend change must survive");
    assert_eq!(
        saved.window_width, 1600,
        "the later geometry write must land"
    );
    assert_eq!(saved.window_height, 1000);

    let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn a_geometry_update_then_a_frontend_save_keep_both() {
    let path = temp_file("geometry-then-save");

    store_window_geometry(&path, false, Some((1600, 1000))).expect("geometry save");
    // The frontend's own copy of the window fields is stale — from before the resize above —
    // yet that resize must survive this save regardless.
    store_frontend_preferences(&path, with_sort_column("cpu")).expect("frontend save");

    let saved = read_from_disk_at(&path);
    assert_eq!(saved.sort_column, "cpu");
    assert_eq!(
        saved.window_width, 1600,
        "the earlier geometry write must survive a later frontend save"
    );
    assert_eq!(saved.window_height, 1000);

    let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn a_maximised_close_preserves_the_size_it_found_on_disk() {
    // Regression pin for the branch `store_window_geometry` takes when `size` is `None`:
    // maximised, so the stored width/height must be left exactly as they already were.
    let path = temp_file("maximised-preserves-size");

    store_window_geometry(&path, false, Some((1600, 1000))).expect("initial geometry");
    store_window_geometry(&path, true, None).expect("maximised close");

    let saved = read_from_disk_at(&path);
    assert!(saved.window_maximized);
    assert_eq!(saved.window_width, 1600);
    assert_eq!(saved.window_height, 1000);

    let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn concurrent_frontend_save_and_geometry_update_never_lose_either() {
    let path = Arc::new(temp_file("concurrent"));
    let barrier = Arc::new(Barrier::new(2));

    let frontend = {
        let path = Arc::clone(&path);
        let barrier = Arc::clone(&barrier);
        std::thread::spawn(move || {
            barrier.wait();
            store_frontend_preferences(&path, with_sort_column("cpu"))
        })
    };

    let geometry = {
        let path = Arc::clone(&path);
        let barrier = Arc::clone(&barrier);
        std::thread::spawn(move || {
            barrier.wait();
            store_window_geometry(&path, false, Some((1600, 1000)))
        })
    };

    frontend
        .join()
        .expect("frontend thread")
        .expect("frontend save");
    geometry
        .join()
        .expect("geometry thread")
        .expect("geometry save");

    // Whichever of the two ran last, `preferences_lock` guarantees it read the other's
    // already-completed write before merging its own change on top — never a copy from before
    // that write landed. So both changes must be present regardless of scheduling.
    let saved = read_from_disk_at(&path);
    assert_eq!(
        saved.sort_column, "cpu",
        "the frontend save must never be lost to a concurrent geometry write"
    );
    assert_eq!(
        saved.window_width, 1600,
        "the geometry write must never be lost to a concurrent frontend save"
    );
    assert_eq!(saved.window_height, 1000);

    let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
}

#[test]
fn a_symlinked_target_still_refuses_a_geometry_write() {
    // Phase 41's symlink protection must still hold going through `store_window_geometry`, not
    // only through `save_preferences`'s own path.
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase41-preferences-concurrency-symlink-geometry-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("temp dir");

    let real_target = dir.join("elsewhere.json");
    std::fs::write(&real_target, "not preferences").expect("write target");
    let link = dir.join("preferences.json");
    std::os::unix::fs::symlink(&real_target, &link).expect("symlink");

    let result = store_window_geometry(&link, false, Some((1600, 1000)));

    assert!(result.is_err(), "a symlinked config path must be refused");
    assert_eq!(
        std::fs::read_to_string(&real_target).expect("target unchanged"),
        "not preferences"
    );

    let _ = std::fs::remove_dir_all(&dir);
}
