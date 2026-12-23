//! Phase 42 — an unreadable source is an error, not "nothing to report".
//!
//! `list_filesystems`/`scan_residual_configs` used to go through `blocking_or(Vec::new(), ...)`,
//! and one layer below that, `cleanux_disk::mounts::list_filesystems`/
//! `cleanux_dpkg::scan_residual_packages` themselves swallow a read failure into an empty
//! `Vec` — correct for those library crates, whose contract is "the entries this file
//! describes", but it left the `src-tauri` command with no way to tell "the file said there is
//! nothing" from "the file could not be read at all". `list_filesystems_at`/
//! `scan_residual_configs_at` close that gap by opening the source path with
//! [`std::fs::File::open`] before delegating — not [`std::fs::metadata`]/`stat()`, which
//! succeeds on a file the caller cannot read (permission is enforced on `open`, not `stat`) and
//! so would silently miss exactly the "could not be read at all" case this exists to catch.
//! These tests exercise that check directly, bypassing the `#[tauri::command]` wrapper (which is
//! hardwired to the real `/proc/mounts` and `/var/lib/dpkg/status`) by calling the
//! path-parametrized functions the wrapper itself calls.
//!
//! `disk` and `dpkg` are `pub mod` in `lib.rs` for exactly this — see the comment there.

use std::path::Path;

use cleanux_lib::disk::list_filesystems_at;
use cleanux_lib::dpkg::scan_residual_configs_at;

fn temp_dir(name: &str) -> std::path::PathBuf {
    let root = std::env::temp_dir().join(format!(
        "cleanux-phase42-honest-failures-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).expect("temp root");
    root
}

// --- list_filesystems_at ----------------------------------------------------------------

#[test]
fn a_missing_mount_table_is_reported_as_an_error() {
    let root = temp_dir("disk-missing");
    let mounts = root.join("does-not-exist");
    let sys_block = root.join("sys-block");

    let result = list_filesystems_at(&mounts, &sys_block);

    assert!(
        result.is_err(),
        "a missing mount table must not read as empty"
    );
    let message = result.unwrap_err();
    assert!(
        message.contains(&mounts.display().to_string()),
        "the error must name the path it could not read: {message}"
    );
}

#[test]
fn an_unreadable_mount_table_is_reported_as_an_error() {
    use std::os::unix::fs::PermissionsExt;

    let root = temp_dir("disk-unreadable");
    let mounts = root.join("mounts");
    std::fs::write(&mounts, "tmpfs /run tmpfs rw 0 0\n").expect("write mounts");
    std::fs::set_permissions(&mounts, std::fs::Permissions::from_mode(0o000)).expect("chmod 000");

    // Root (and this sandbox may well run as root) ignores file permissions, so this
    // assertion only holds for a genuinely unprivileged process — skip rather than false-fail.
    if unsafe { libc::geteuid() } == 0 {
        let _ = std::fs::set_permissions(&mounts, std::fs::Permissions::from_mode(0o644));
        return;
    }

    let result = list_filesystems_at(&mounts, root.join("sys-block").as_path());

    // Restore permissions before any panic unwinds so `temp_dir`'s next run can clean up.
    let _ = std::fs::set_permissions(&mounts, std::fs::Permissions::from_mode(0o644));

    assert!(
        result.is_err(),
        "an unreadable mount table must not read as empty"
    );
}

#[test]
fn a_present_and_empty_mount_table_is_ok_with_no_filesystems() {
    let root = temp_dir("disk-empty");
    let mounts = root.join("mounts");
    std::fs::write(&mounts, "").expect("write empty mounts");

    let result = list_filesystems_at(&mounts, root.join("sys-block").as_path());

    assert_eq!(
        result.expect("empty mount table must be Ok, not Err").len(),
        0,
        "an empty-but-readable mount table is genuinely 'nothing to report', not an error"
    );
}

// --- scan_residual_configs_at ------------------------------------------------------------

#[test]
fn a_missing_dpkg_status_file_is_reported_as_an_error() {
    let root = temp_dir("dpkg-missing");
    let status = root.join("does-not-exist");
    let info_dir = root.join("info");

    let result = scan_residual_configs_at(&status, &info_dir);

    assert!(
        result.is_err(),
        "a missing status database must not read as empty"
    );
    let message = result.unwrap_err();
    assert!(
        message.contains(&status.display().to_string()),
        "the error must name the path it could not read: {message}"
    );
}

#[test]
fn an_unreadable_dpkg_status_file_is_reported_as_an_error() {
    use std::os::unix::fs::PermissionsExt;

    let root = temp_dir("dpkg-unreadable");
    let status = root.join("status");
    std::fs::write(&status, "Package: example\n").expect("write status");
    std::fs::set_permissions(&status, std::fs::Permissions::from_mode(0o000)).expect("chmod 000");

    if unsafe { libc::geteuid() } == 0 {
        let _ = std::fs::set_permissions(&status, std::fs::Permissions::from_mode(0o644));
        return;
    }

    let result = scan_residual_configs_at(&status, root.join("info").as_path());

    let _ = std::fs::set_permissions(&status, std::fs::Permissions::from_mode(0o644));

    assert!(
        result.is_err(),
        "an unreadable status database must not read as empty"
    );
}

#[test]
fn a_present_and_empty_dpkg_status_file_is_ok_with_no_residual_packages() {
    let root = temp_dir("dpkg-empty");
    let status = root.join("status");
    std::fs::write(&status, "").expect("write empty status");
    let info_dir = root.join("info");
    std::fs::create_dir_all(&info_dir).expect("info dir");

    let result = scan_residual_configs_at(Path::new(&status), Path::new(&info_dir));

    assert_eq!(
        result,
        Ok(Vec::new()),
        "an empty-but-readable status database is genuinely 'nothing residual', not an error"
    );
}
