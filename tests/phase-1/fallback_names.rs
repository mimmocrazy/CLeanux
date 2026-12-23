//! Phase 1 — readable names when nothing in the desktop database matches.
//!
//! The requirement is explicit: a short readable name, never a truncated path. Each case
//! here is one that a naive implementation gets wrong, and each was found by running the
//! grouping against a real system rather than by imagining what might go wrong.

use std::path::PathBuf;

use cleanux_procs::{group_processes, DesktopIndex, MemoryKind, MemoryReading, ProcessInfo};

fn process(pid: i32, comm: &str, exe: Option<&str>, cmdline: &[&str]) -> ProcessInfo {
    ProcessInfo {
        pid,
        ppid: 1,
        comm: comm.to_string(),
        uid: 1000,
        start_time: 100,
        cpu_ticks: 0,
        // Phase 22C. Naming has nothing to do with the thread count; one keeps the fixture
        // realistic without making any assertion here depend on it.
        threads: Some(1),
        exe: exe.map(PathBuf::from),
        cgroup: None,
        cmdline: cmdline.iter().map(|s| (*s).to_string()).collect(),
        memory: Some(MemoryReading {
            kilobytes: 1024,
            kind: MemoryKind::Pss,
        }),
    }
}

fn name_of(process: ProcessInfo) -> String {
    let groups = group_processes(&[process], &DesktopIndex::default());
    groups.first().expect("no group produced").name.clone()
}

#[test]
fn a_versioned_executable_is_named_after_its_application() {
    // A CLI installed as ~/.local/share/claude/versions/2.1.217 must not be listed as
    // "2.1.217": a version number tells the user nothing about what is running.
    let name = name_of(process(
        4001,
        "claude",
        Some("/home/testuser/.local/share/claude/versions/2.1.217"),
        &["claude"],
    ));

    assert_eq!(name, "Claude");
}

#[test]
fn a_truncated_comm_is_repaired_from_the_command_line() {
    // The kernel caps comm at 15 characters, so "unattended-upgrade-shutdown" arrives as
    // "unattended-upgr". For a root-owned process the executable is unreadable, but the
    // command line is not.
    let name = name_of(process(
        4002,
        "unattended-upgr",
        None,
        &[
            "/usr/bin/python3",
            "/usr/share/unattended-upgrades/unattended-upgrade-shutdown",
            "--wait-for-signal",
        ],
    ));

    assert_eq!(name, "Unattended-upgrade-shutdown");
}

#[test]
fn an_interpreter_is_not_mistaken_for_the_application() {
    // Naming every Python daemon "python3" would merge unrelated things under one useless
    // label.
    let name = name_of(process(
        4003,
        "backup-tool",
        None,
        &["/usr/bin/python3", "/opt/backup/backup-tool.py"],
    ));

    assert_eq!(name, "Backup-tool");
}

#[test]
fn an_interpreter_alone_is_still_better_than_nothing() {
    let name = name_of(process(4004, "python3", None, &["/usr/bin/python3"]));

    assert_eq!(name, "Python3");
}

#[test]
fn a_name_is_never_a_path() {
    // The failure mode the requirement calls out by name.
    for exe in [
        "/usr/lib/firefox/firefox",
        "/home/testuser/.local/share/app/runtime/2.0/thing",
        "/opt/vendor/bin/tool",
    ] {
        let name = name_of(process(4005, "x", Some(exe), &[]));

        assert!(!name.contains('/'), "name is a path: {name}");
        assert!(!name.is_empty());
    }
}

#[test]
fn structural_directories_are_skipped_but_real_names_are_not() {
    // Walking up past a version must not walk up so far that it reaches something generic.
    let name = name_of(process(
        4006,
        "x",
        Some("/opt/vendor-tool/versions/3.14.1"),
        &[],
    ));

    assert_eq!(name, "Vendor-tool");
}

#[test]
fn a_bin_suffix_is_stripped_so_two_installs_read_as_the_same_application() {
    // `firefox-bin` is the real binary behind Mozilla's `firefox` wrapper script — a
    // second, independent install (e.g. unpacked by hand) must not read as an unrelated
    // "Firefox-bin" app next to the packaged "Firefox".
    let name = name_of(process(
        4008,
        "firefox-bin",
        Some("/home/testuser/firefox/firefox-bin"),
        &[],
    ));

    assert_eq!(name, "Firefox");
}

#[test]
fn a_name_that_is_only_the_bin_suffix_is_kept_as_is() {
    // Stripping must not produce an empty name for the (pathological) case of a binary
    // literally called "bin" or "-bin".
    let name = name_of(process(4009, "bin", Some("/opt/vendor/-bin"), &[]));

    assert_eq!(name, "-bin");
}

#[test]
fn flags_and_assignments_are_not_treated_as_names() {
    let name = name_of(process(
        4007,
        "svc",
        None,
        &["env", "LANG=C", "--daemon", "/usr/lib/myservice/myservice"],
    ));

    assert_eq!(name, "Myservice");
}
