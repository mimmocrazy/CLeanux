//! Phase 1 — grouping processes into applications.
//!
//! These run against a real `/proc` snapshot captured from a running desktop and
//! anonymised (`tests/phase-1/fixtures/proc-snapshot/`). Nothing here reads the live
//! `/proc`, the real home directory or dpkg.
//!
//! The snapshot was chosen for the cases that break naive grouping: an Electron app with a
//! helper reparented to init, a snap browser, and a web app whose cgroup names the wrong
//! application entirely.

use std::path::{Path, PathBuf};

use cleanux_procs::{
    group_processes, AppGroup, DesktopIndex, FixtureSource, GroupSignal, PackageOrigin, ProcSource,
    ProcessInfo,
};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/phase-1/fixtures")
}

fn snapshot() -> Vec<ProcessInfo> {
    FixtureSource::new(fixtures().join("proc-snapshot")).snapshot()
}

fn index() -> DesktopIndex {
    let base = fixtures().join("applications");
    DesktopIndex::from_dirs(&[
        base.join("system"),
        base.join("snap"),
        base.join("flatpak"),
        base.join("user"),
    ])
}

fn groups() -> Vec<AppGroup> {
    group_processes(&snapshot(), &index())
}

fn find<'a>(groups: &'a [AppGroup], name: &str) -> Option<&'a AppGroup> {
    groups.iter().find(|g| g.name == name)
}

#[test]
fn the_snapshot_actually_loaded() {
    // A fixture that silently fails to load would make every other test in this file pass
    // for the wrong reason.
    let processes = snapshot();

    assert!(
        processes.len() > 20,
        "fixture snapshot looks empty: {} processes",
        processes.len()
    );
    assert!(!index().is_empty(), "desktop fixture corpus failed to load");
}

#[test]
fn electron_app_collapses_into_a_single_group() {
    // The headline requirement: Claude runs many processes, the user should see one app.
    let groups = groups();

    let claude = find(&groups, "Claude").expect("no group named Claude");

    assert!(
        claude.processes.len() >= 8,
        "expected Claude's many processes to be gathered, got {}",
        claude.processes.len()
    );
    assert_eq!(
        groups.iter().filter(|g| g.name == "Claude").count(),
        1,
        "Claude was split across several groups"
    );
}

#[test]
fn the_electron_app_is_named_from_its_desktop_entry() {
    // Without .desktop resolution this group would read "claude-desktop".
    let groups = groups();
    let claude = find(&groups, "Claude").expect("no group named Claude");

    assert_eq!(claude.signal, GroupSignal::CgroupApp);
    assert_eq!(claude.icon.as_deref(), Some("claude-desktop"));
}

#[test]
fn a_helper_reparented_to_init_still_joins_its_application() {
    // chrome_crashpad_handler belongs to Claude but its parent is systemd, so the process
    // tree loses it. Only the shared private executable directory recovers it.
    let groups = groups();
    let claude = find(&groups, "Claude").expect("no group named Claude");

    let crashpad = claude.processes.iter().find(|p| {
        p.exe
            .as_ref()
            .is_some_and(|e| e.to_string_lossy().contains("crashpad"))
    });

    let crashpad = crashpad.expect("crashpad handler did not join the Claude group");
    assert!(
        crashpad.ppid == 1 || crashpad.ppid > 1000,
        "fixture no longer exercises the reparenting case (ppid {})",
        crashpad.ppid
    );
}

#[test]
fn snap_processes_group_by_their_snap() {
    let groups = groups();

    let firefox = groups
        .iter()
        .find(|g| matches!(&g.origin, PackageOrigin::Snap { name } if name == "firefox"))
        .expect("no snap group for firefox");

    assert!(
        firefox.processes.len() >= 5,
        "expected the snap browser's processes to be gathered, got {}",
        firefox.processes.len()
    );
    assert!(matches!(
        firefox.signal,
        GroupSignal::CgroupSnap | GroupSignal::ExePath
    ));
}

#[test]
fn a_misleading_cgroup_does_not_swallow_an_unrelated_app() {
    // The web app's cgroup names GNOME Shell. Trusting the cgroup alone would file its
    // processes under the desktop shell and make the memory attribution nonsense.
    let groups = groups();

    let pwa_group = groups.iter().find(|g| {
        g.processes.iter().any(|p| {
            p.exe
                .as_ref()
                .is_some_and(|e| e.to_string_lossy().contains("firefoxpwa"))
        })
    });

    let pwa_group = pwa_group.expect("the web app's processes vanished from the listing");

    assert!(
        !pwa_group.name.to_lowercase().contains("shell"),
        "the web app was absorbed into the desktop shell group: {}",
        pwa_group.name
    );
    assert!(
        pwa_group.processes.iter().all(|p| p
            .exe
            .as_ref()
            .is_some_and(|e| e.to_string_lossy().contains("firefoxpwa"))),
        "the web app group picked up unrelated processes"
    );
}

#[test]
fn kernel_threads_are_hidden() {
    // Listing 200 kernel threads would bury everything the user came to look at.
    let groups = groups();

    let kernel_names = ["kthreadd", "kworker", "rcu_gp", "ksoftirqd"];
    for group in &groups {
        for process in &group.processes {
            assert!(
                !kernel_names
                    .iter()
                    .any(|k| group.name.contains(k) && process.exe.is_none()),
                "kernel thread leaked into the listing: {} (pid {})",
                group.name,
                process.pid
            );
        }
    }
}

#[test]
fn a_root_process_is_not_mistaken_for_a_kernel_thread() {
    // Both lack a readable executable when we are unprivileged. Only the kernel thread has
    // an empty command line; conflating them would hide every system daemon.
    let processes = snapshot();

    let init = processes
        .iter()
        .find(|p| p.pid == 1)
        .expect("pid 1 missing from the fixture");

    assert!(init.exe.is_none(), "fixture no longer exercises this case");
    assert!(
        !init.is_kernel_thread(),
        "pid 1 was misclassified as a kernel thread"
    );

    let kernel_thread = processes
        .iter()
        .find(|p| p.pid == 2)
        .expect("pid 2 missing from the fixture");
    assert!(
        kernel_thread.is_kernel_thread(),
        "kthreadd was not recognised as a kernel thread"
    );
}

#[test]
fn every_group_has_a_readable_name_never_a_path() {
    // The PROMPT is explicit: when nothing matches, show a short name, not a truncated path.
    for group in groups() {
        assert!(!group.name.is_empty(), "group {} has no name", group.key);
        assert!(
            !group.name.contains('/'),
            "group name looks like a path: {}",
            group.name
        );
        assert!(
            !group.name.starts_with('.'),
            "group name looks like a hidden file: {}",
            group.name
        );
    }
}

#[test]
fn every_visible_process_lands_in_exactly_one_group() {
    // A process appearing twice would double-count its memory; one disappearing would make
    // the listing quietly incomplete.
    let processes = snapshot();
    let expected: Vec<i32> = processes
        .iter()
        .filter(|p| !p.is_kernel_thread())
        .map(|p| p.pid)
        .collect();

    let mut seen: Vec<i32> = groups()
        .iter()
        .flat_map(|g| g.processes.iter().map(|p| p.pid))
        .collect();
    seen.sort_unstable();

    let mut deduplicated = seen.clone();
    deduplicated.dedup();
    assert_eq!(
        seen.len(),
        deduplicated.len(),
        "a process appears in two groups"
    );

    let mut expected_sorted = expected.clone();
    expected_sorted.sort_unstable();
    assert_eq!(seen, expected_sorted, "processes were lost or invented");
}

#[test]
fn groups_are_ordered_by_memory() {
    // The reason to open this screen is finding what is eating memory.
    let groups = groups();

    for pair in groups.windows(2) {
        assert!(
            pair[0].memory_kilobytes >= pair[1].memory_kilobytes,
            "groups are not ordered by memory: {} then {}",
            pair[0].name,
            pair[1].name
        );
    }
}

#[test]
fn chromium_children_get_meaningful_labels() {
    // "claude-desktop" repeated 13 times tells the user nothing; "renderer" and
    // "gpu-process" tell them what each one is for.
    let groups = groups();
    let claude = find(&groups, "Claude").expect("no group named Claude");

    let labels: Vec<&str> = claude.processes.iter().map(|p| p.label.as_str()).collect();

    assert!(
        labels
            .iter()
            .any(|l| *l == "renderer" || *l == "gpu-process" || *l == "zygote"),
        "no child process was labelled by its type: {labels:?}"
    );
}
