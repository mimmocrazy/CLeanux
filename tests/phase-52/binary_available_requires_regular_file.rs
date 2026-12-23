//! Phase 52, bug 3 — `binary_available` (and `cleanux-startup`'s inlined equivalent,
//! `systemd_available`) must require a regular file, not merely a path that `exists()`.
//!
//! `cleanux-dpkg`, `cleanux-dnf` and `cleanux-pacman` already checked `is_file()`; the other
//! three (`cleanux-distro`, `cleanux-snap`, `cleanux-flatpak`) and `cleanux-startup`'s own
//! inlined check used `exists()`, despite doc comments in the `exists()` versions claiming
//! parity with the others. A directory left behind at a binary's expected path — e.g. after
//! the package that put it there was removed but something else left an empty directory in
//! its place — would read as "available" under `exists()`, and the app would then try to
//! execute a directory as a command.

use std::fs;
use std::path::PathBuf;

fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "cleanux-phase52-{tag}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("could not create the temporary directory");
    dir
}

#[test]
fn a_directory_at_the_expected_path_is_not_an_available_binary() {
    let dir = temp_dir("distro-dir");
    let stray_directory = dir.join("dnf");
    fs::create_dir(&stray_directory).expect("could not create the stray directory");

    assert!(
        !cleanux_distro::binary_available(&stray_directory),
        "a directory must not read as an available binary"
    );

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn snap_rejects_a_directory_the_same_way() {
    let dir = temp_dir("snap-dir");
    let stray_directory = dir.join("snap");
    fs::create_dir(&stray_directory).expect("could not create the stray directory");

    assert!(!cleanux_snap::binary_available(&stray_directory));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn flatpak_rejects_a_directory_the_same_way() {
    let dir = temp_dir("flatpak-dir");
    let stray_directory = dir.join("flatpak");
    fs::create_dir(&stray_directory).expect("could not create the stray directory");

    assert!(!cleanux_flatpak::binary_available(&stray_directory));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_real_file_still_counts_as_available_for_all_three() {
    // The fix narrows what counts as "available" — it must not also start rejecting the
    // ordinary case of a real, present binary.
    let dir = temp_dir("real-file");
    let binary = dir.join("something");
    fs::write(&binary, b"#!/bin/sh\n").expect("could not create the fake binary");

    assert!(cleanux_distro::binary_available(&binary));
    assert!(cleanux_snap::binary_available(&binary));
    assert!(cleanux_flatpak::binary_available(&binary));

    fs::remove_dir_all(&dir).ok();
}

#[test]
fn systemd_available_answers_without_panicking() {
    // cleanux-startup has no way to inject a fake path — SYSTEMCTL_BINARY is a constant — so,
    // like the other crates' "real check" tests, this only asserts it returns rather than
    // panics. The is_file() vs exists() fix itself is exercised structurally by the identical
    // change applied (and tested above) to the three crates that do expose an injectable path.
    let _ = cleanux_startup::systemd_available();
}
