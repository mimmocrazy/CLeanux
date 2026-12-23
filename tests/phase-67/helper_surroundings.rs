//! Phase 67 — where the helper is started must not change what it does.
//!
//! `pkexec` keeps the caller's folder. dnf takes a name such as `tree.rpm` for a file when the
//! folder has one, so a package prepared by an ordinary program could have been installed as
//! root in place of the one the user picked.

use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use cleanux_protocol::validate_rpm_package_selector;

#[test]
fn the_helper_leaves_the_callers_folder() {
    let mut process = Command::new(env!("CARGO_BIN_EXE_cleanux-helper"))
        .current_dir(env!("CARGO_TARGET_TMPDIR"))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("could not start the helper");
    // It waits for a request on stdin, so its folder can be looked at.
    let link = format!("/proc/{}/cwd", process.id());
    let limit = Instant::now() + Duration::from_secs(10);
    let mut folder = std::fs::read_link(&link).expect("the helper is running");
    while folder != Path::new("/") && Instant::now() < limit {
        std::thread::sleep(Duration::from_millis(5));
        folder = std::fs::read_link(&link).expect("the helper is running");
    }
    drop(process.stdin.take());
    process.wait().expect("the helper ends");
    assert_eq!(folder, Path::new("/"));
}

#[test]
fn a_package_file_is_not_a_package_name() {
    for file in ["tree.rpm", "tree.RPM", "tree-2.1.0-1.x86_64.rpm", ".rpm"] {
        assert!(validate_rpm_package_selector(file).is_err(), "{file}");
    }
    for package in ["rpm", "librpm", "rpm-libs", "python3.13"] {
        assert!(validate_rpm_package_selector(package).is_ok(), "{package}");
    }
}
