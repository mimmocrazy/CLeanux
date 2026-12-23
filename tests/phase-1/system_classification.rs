//! Phase 1 refinement — telling a background service from a real application.
//!
//! `is_system` started as "runs as root", which is correct but incomplete: GNOME's session
//! daemons (`gsd-sharing`, `gvfsd-http`, `ibus-daemon`, ...) run under the user's own uid,
//! so they landed in the main Applications list next to Firefox and Claude. Each case below
//! was confirmed against a real desktop's live process list, not imagined.

use std::path::PathBuf;

use cleanux_procs::{group_processes, DesktopIndex, MemoryKind, MemoryReading, ProcessInfo};

fn process(pid: i32, comm: &str, uid: u32) -> ProcessInfo {
    ProcessInfo {
        pid,
        ppid: 1,
        comm: comm.to_string(),
        uid,
        start_time: 100,
        cpu_ticks: 0,
        // Phase 22C. System classification reads comm and uid; the thread count is here to
        // keep the fixture whole, not because anything below looks at it.
        threads: Some(1),
        exe: Some(PathBuf::from(format!("/usr/libexec/{comm}"))),
        cgroup: None,
        cmdline: vec![],
        memory: Some(MemoryReading {
            kilobytes: 1024,
            kind: MemoryKind::Pss,
        }),
    }
}

fn is_system_of(process: ProcessInfo) -> bool {
    is_system_of_group(&[process])
}

fn is_system_of_group(processes: &[ProcessInfo]) -> bool {
    let groups = group_processes(processes, &DesktopIndex::default());
    groups.first().expect("no group produced").is_system
}

#[test]
fn known_session_daemons_are_kept_out_of_the_main_list() {
    // Observed live, all user-owned (uid 1000), all resolved via the same weak `Fallback`
    // signal as plenty of real applications — the name is the only thing that tells them
    // apart from something like "Software" or "Gnome-shell".
    for comm in [
        "gsd-sharing",
        "gsd-power",
        "gvfsd-http",
        "gvfs-udisks2-volume-monitor",
        "ibus-daemon",
        "ibus-extension-gtk3",
        "at-spi2-registryd",
        "at-spi-bus-launcher",
        "xdg-desktop-portal",
        "xdg-document-portal",
        "goa-daemon",
        "dconf-service",
        "mutter-x11-frames",
        "wireplumber",
        "pipewire",
        "gnome-session-binary",
        "gnome-shell-calendar-server",
        "gnome-keyring-daemon",
        "bwrap",
        "mpris-proxy",
        "speech-dispatcher",
        "evolution-source-registry",
        "sd_espeak-ng",
        "(sd-pam)",
        "tracker-extract-3",
        "localsearch-3",
    ] {
        assert!(
            is_system_of(process(9000, comm, 1000)),
            "{comm} should be classified as a system process"
        );
    }
}

#[test]
fn a_truncated_session_daemon_name_still_matches() {
    // The kernel caps `comm` at 15 characters. "evolution-source-registry" arrives as
    // "evolution-sourc" — the prefix survives truncation because truncation only cuts the
    // tail, never the start of the name.
    assert!(is_system_of(process(9001, "evolution-sourc", 1000)));
}

#[test]
fn real_applications_that_happen_to_run_unprivileged_stay_visible() {
    // The point of naming specific prefixes rather than guessing from the signal alone:
    // "Software" and "gnome-shell" resolve through the exact same weak signal as the
    // daemons above on a real desktop, yet must not be hidden by default.
    for comm in ["gnome-software", "gnome-shell", "kitty", "firefox-bin"] {
        assert!(
            !is_system_of(process(9002, comm, 1000)),
            "{comm} should not be classified as a system process"
        );
    }
}

#[test]
fn root_owned_processes_are_still_classified_as_system() {
    // The original rule must keep working: this is additive, not a replacement.
    assert!(is_system_of(process(9003, "some-root-daemon", 0)));
}

#[test]
fn dedicated_system_accounts_below_uid_1000_are_classified_as_system() {
    // Modern Ubuntu drops root privileges to a dedicated per-service account rather than
    // staying uid 0 — chronyd, colord, polkitd, cups-browsed and systemd-resolved were all
    // observed running exactly this way on a real desktop. A check for uid 0 alone let every
    // one of them straight into the main Applications list.
    for (comm, uid) in [
        ("chronyd", 988),
        ("colord", 977),
        ("polkitd", 979),
        ("cups-browsed", 110),
        ("systemd-resolve", 989), // truncated at 15 chars from "systemd-resolved"
    ] {
        assert!(
            is_system_of(process(9100, comm, uid)),
            "{comm} (uid {uid}) should be classified as a system process"
        );
    }
}

#[test]
fn the_uid_boundary_matches_ubuntus_own_login_defs_convention() {
    assert!(is_system_of(process(9101, "some-daemon", 999)));
    assert!(!is_system_of(process(9102, "some-daemon", 1000)));
}

#[test]
fn a_per_user_systemd_instance_sharing_a_name_with_the_root_one_is_still_system() {
    // systemd runs one instance as root (pid 1) and a private second one per logged-in user
    // ("systemd --user"). Both report the identical comm, so a group that mixes a root member
    // with a uid-1000 member must still resolve to "system" as a whole, not fail the check
    // because not every member is individually root.
    let processes = vec![process(9103, "systemd", 0), process(9104, "systemd", 1000)];
    assert!(is_system_of_group(&processes));
}

#[test]
fn the_session_and_system_dbus_daemons_merge_into_one_system_group() {
    // Same shape as the systemd case: the system bus (a dedicated low-uid account) and the
    // per-session bus (the user's own uid) share the comm "dbus-daemon".
    let processes = vec![
        process(9105, "dbus-daemon", 995),
        process(9106, "dbus-daemon", 1000),
    ];
    assert!(is_system_of_group(&processes));
}
