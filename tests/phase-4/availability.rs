//! Phase 4 — graceful degradation when snap or flatpak is not installed.
//!
//! Neither is guaranteed to exist: Phases 1–3 could assume `/proc` and dpkg, this one
//! cannot. A missing binary must be a fact the UI states, never an error it raises.
//!
//! The checks are exercised against a temporary directory rather than `/usr/bin`, so the
//! result does not depend on what happens to be installed on the machine running the suite.

use std::fs;
use std::path::PathBuf;

use cleanux_snap::binary_available;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase4-{tag}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("could not create the temporary directory");
    dir
}

#[test]
fn a_present_binary_is_reported_as_available() {
    let dir = temp_dir("present");
    let binary = dir.join("snap");
    fs::write(&binary, b"#!/bin/sh\n").expect("could not create the fake binary");

    assert!(binary_available(&binary));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn an_absent_binary_is_reported_as_missing_rather_than_erroring() {
    let dir = temp_dir("absent");

    assert!(!binary_available(&dir.join("snap")));
    assert!(!binary_available(&dir.join("flatpak")));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_path_under_a_directory_that_does_not_exist_is_simply_missing() {
    // No panic, no io::Error surfacing: the question has a plain answer.
    assert!(!binary_available(&PathBuf::from(
        "/nonexistent-cleanux-test/usr/bin/snap"
    )));
}

#[test]
fn the_flatpak_check_behaves_identically() {
    let dir = temp_dir("flatpak");
    let binary = dir.join("flatpak");

    assert!(!cleanux_flatpak::binary_available(&binary));
    fs::write(&binary, b"#!/bin/sh\n").expect("could not create the fake binary");
    assert!(cleanux_flatpak::binary_available(&binary));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn the_real_checks_answer_without_panicking() {
    // Whatever this machine has, both must return a bool rather than failing. Asserting a
    // particular value here would make the suite depend on the developer's install.
    let _ = cleanux_snap::snap_available();
    let _ = cleanux_flatpak::flatpak_available();
}
