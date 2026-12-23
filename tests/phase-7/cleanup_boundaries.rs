//! Phase 7 — the deletion boundary in `src-tauri/src/cleanup.rs`.
//!
//! These tests exist because a deep review of the project found two ways the Phase 2 code
//! could remove something the user never reviewed:
//!
//! 1. `Path::starts_with` answers `true` for an equal path, so a request naming the category
//!    root itself passed the containment check and `remove_dir_all` took the whole directory.
//! 2. The item was canonicalised before deletion, so a symlink was resolved and the *target*
//!    was deleted while the link stayed behind — and in Trash the `.trashinfo` lookup used
//!    the target's name, leaving the real metadata orphaned.
//!
//! Everything here runs in a temporary directory built by the test. Nothing touches the real
//! cache or the real Trash, per the project's isolation rule.

use std::path::{Path, PathBuf};

use super::{confined_target, delete_confined, delete_trash_in};
// `confined_target` moved to `src-tauri/src/paths.rs` in Phase 8, when the disk usage viewer
// needed the same boundary. `cleanup.rs` re-exports it into scope for these tests, which stay
// exactly as they were: the point of a pure move is that its tests do not have to change.

/// A fresh temporary directory, named after the test using it.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-cleanup-{name}-{}-{:?}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

/// Writes `contents` and returns its length, since `delete_confined`/`delete_trash_in` now take
/// the size to report alongside each path (Phase 52) rather than measuring it themselves.
fn write(path: &Path, contents: &str) -> u64 {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).expect("parent");
    }
    std::fs::write(path, contents).expect("write");
    contents.len() as u64
}

#[test]
fn the_root_itself_is_refused() {
    let root = temp_dir("root-refused");
    let canonical = root.canonicalize().expect("canonicalise");

    assert_eq!(confined_target(&canonical, &canonical), None);
}

#[test]
fn deleting_the_root_takes_nothing_with_it() {
    let root = temp_dir("root-survives");
    write(&root.join("kept/file.bin"), "still here");

    let refused = delete_confined(&[(root.clone(), 0)], &root);

    assert!(refused.is_err(), "the root itself must not be deletable");
    assert!(
        root.join("kept/file.bin").exists(),
        "the root's contents must survive a request naming the root"
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_path_outside_the_root_is_refused() {
    let root = temp_dir("outside");
    let outside = temp_dir("outside-target");
    write(&outside.join("secret"), "do not touch");

    let refused = delete_confined(&[(outside.join("secret"), 0)], &root);

    assert!(refused.is_err());
    assert!(outside.join("secret").exists());

    std::fs::remove_dir_all(&root).ok();
    std::fs::remove_dir_all(&outside).ok();
}

#[test]
fn a_traversal_out_of_the_root_is_refused() {
    let root = temp_dir("traversal");
    let outside = temp_dir("traversal-target");
    write(&outside.join("secret"), "do not touch");

    // `<root>/../<outside>/secret`: the parent canonicalises outside the root, so it goes.
    let escaping = root.join("..").join(
        outside
            .file_name()
            .expect("outside has a name")
            .to_string_lossy()
            .to_string(),
    );

    let refused = delete_confined(&[(escaping.join("secret"), 0)], &root);

    assert!(refused.is_err());
    assert!(outside.join("secret").exists());

    std::fs::remove_dir_all(&root).ok();
    std::fs::remove_dir_all(&outside).ok();
}

#[test]
fn a_symlink_is_deleted_as_a_link_not_as_its_target() {
    let root = temp_dir("symlink");
    let outside = temp_dir("symlink-target");
    let target = outside.join("real-file");
    write(&target, "the file the link points at");

    let link = root.join("link-to-real-file");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let deleted = delete_confined(&[(link.clone(), 0)], &root);

    assert!(deleted.is_ok(), "the link is inside the root, so it goes");
    assert!(
        link.symlink_metadata().is_err(),
        "the link itself must be gone, not left dangling"
    );
    assert!(
        target.exists(),
        "the file the link pointed at is outside the root and must survive"
    );

    std::fs::remove_dir_all(&root).ok();
    std::fs::remove_dir_all(&outside).ok();
}

#[test]
fn a_symlink_inside_the_root_does_not_take_its_neighbour_with_it() {
    let root = temp_dir("symlink-inside");
    let neighbour = root.join("neighbour.bin");
    write(&neighbour, "a different item the user did not select");

    let link = root.join("link");
    std::os::unix::fs::symlink(&neighbour, &link).expect("symlink");

    delete_confined(&[(link.clone(), 0)], &root).expect("the link is deletable");

    assert!(link.symlink_metadata().is_err(), "the link is gone");
    assert!(
        neighbour.exists(),
        "an item the user did not select must not be deleted through a link"
    );

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn a_real_file_inside_the_root_is_deleted() {
    let root = temp_dir("plain");
    let item = root.join("cache-entry.bin");
    let size = write(&item, "0123456789");

    let message = delete_confined(&[(item.clone(), size)], &root).expect("deleted");

    assert!(!item.exists());
    assert!(message.contains("10 bytes"), "reported: {message}");

    std::fs::remove_dir_all(&root).ok();
}

#[test]
fn trash_removes_the_metadata_keyed_by_the_name_under_files() {
    let trash = temp_dir("trash");
    let item = trash.join("files/report.pdf");
    let size = write(&item, "a document");
    let info = trash.join("info/report.pdf.trashinfo");
    write(&info, "[Trash Info]\n");

    delete_trash_in(&trash, &[(item.clone(), size)]).expect("deleted");

    assert!(!item.exists());
    assert!(!info.exists(), "the matching .trashinfo must go too");

    std::fs::remove_dir_all(&trash).ok();
}

#[test]
fn trash_metadata_follows_the_link_name_not_the_target_name() {
    // A trashed symlink: `files/shortcut` points at something called `elsewhere`. The
    // metadata is keyed by `shortcut`, which is what the deletion must remove.
    let trash = temp_dir("trash-symlink");
    let outside = temp_dir("trash-symlink-target");
    let target = outside.join("elsewhere");
    write(&target, "the link's target");

    std::fs::create_dir_all(trash.join("files")).expect("files/");
    let link = trash.join("files/shortcut");
    std::os::unix::fs::symlink(&target, &link).expect("symlink");

    let info = trash.join("info/shortcut.trashinfo");
    write(&info, "[Trash Info]\n");
    let wrong_info = trash.join("info/elsewhere.trashinfo");
    write(&wrong_info, "belongs to a different item\n");

    delete_trash_in(&trash, &[(link.clone(), 0)]).expect("deleted");

    assert!(link.symlink_metadata().is_err(), "the link is gone");
    assert!(target.exists(), "the target is outside the Trash and stays");
    assert!(!info.exists(), "the link's own .trashinfo must go");
    assert!(
        wrong_info.exists(),
        "another item's .trashinfo must not be removed by mistake"
    );

    std::fs::remove_dir_all(&trash).ok();
    std::fs::remove_dir_all(&outside).ok();
}

#[test]
fn trash_refuses_its_own_files_directory() {
    let trash = temp_dir("trash-root");
    let item = trash.join("files/kept.bin");
    write(&item, "still here");

    let refused = delete_trash_in(&trash, &[(trash.join("files"), 0)]);

    assert!(refused.is_err(), "files/ is the root, not an item");
    assert!(item.exists(), "the Trash contents must survive");

    std::fs::remove_dir_all(&trash).ok();
}
