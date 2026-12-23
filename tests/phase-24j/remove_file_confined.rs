//! Phase 24J — `remove_file_confined`, the parent-fd-pinned replacement for
//! `std::fs::remove_file` inside `delete_apt_archives`.
//!
//! `remove_file` re-walks every path component, parent directory included, at the moment of
//! the syscall — a containment check performed earlier gives no guarantee about what that walk
//! will actually find. `remove_file_confined` opens the parent once and removes by name
//! relative to that pinned descriptor (`unlinkat`), with an `fstatat`/`AT_SYMLINK_NOFOLLOW`
//! check immediately before removal refusing anything that is not a plain regular file by
//! then. These tests exercise that function directly, in a scratch temporary directory —
//! never against the real `/var/cache/apt/archives`, per the project's test-isolation rule.

use std::os::unix::fs::symlink;
use std::path::PathBuf;

use super::remove_file_confined;

/// A fresh temporary directory named after the test using it.
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-remove-file-confined-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

#[test]
fn removes_a_regular_file() {
    let dir = temp_dir("regular");
    let target = dir.join("archive.deb");
    std::fs::write(&target, b"package bytes").expect("write fixture");

    remove_file_confined(&target).expect("removal should succeed");

    assert!(!target.exists(), "the file should be gone");

    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn refuses_a_symlink_swapped_in_for_the_final_component() {
    let dir = temp_dir("symlink");
    let real_target = dir.join("elsewhere.deb");
    std::fs::write(&real_target, b"decoy").expect("write decoy");

    let swapped = dir.join("archive.deb");
    symlink(&real_target, &swapped).expect("create symlink");

    let result = remove_file_confined(&swapped);

    assert!(
        result.is_err(),
        "a symlink standing in for the target must be refused, not followed"
    );
    assert!(swapped.exists(), "the symlink itself must be left in place");
    assert!(
        real_target.exists(),
        "the symlink's target must never be touched by a request naming the symlink"
    );

    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn refuses_a_directory() {
    let dir = temp_dir("directory");
    let subdir = dir.join("not-a-file.deb");
    std::fs::create_dir(&subdir).expect("create subdir");

    let result = remove_file_confined(&subdir);

    assert!(result.is_err(), "a directory is not a plain file to delete");
    assert!(subdir.exists(), "the directory must be left in place");

    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_missing_file_is_an_error_not_a_silent_success() {
    let dir = temp_dir("missing");
    let ghost = dir.join("never-existed.deb");

    let result = remove_file_confined(&ghost);

    assert!(result.is_err(), "nothing to remove must not report success");

    std::fs::remove_dir_all(&dir).ok();
}
