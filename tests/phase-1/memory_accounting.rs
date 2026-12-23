//! Phase 1 — honest memory accounting.
//!
//! Summing RSS across the processes of a browser or an Electron app counts every shared
//! page once per process, which can overstate usage several times over. The guiding
//! principle rules out presenting that as "memory used", so the metric travels with its
//! own provenance and the UI has to admit when a total is an over-estimate.

use std::path::{Path, PathBuf};

use cleanux_procs::source::parse_memory;
use cleanux_procs::{
    group_processes, DesktopIndex, FixtureSource, MemoryKind, ProcSource, ProcessInfo,
};

fn fixtures() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/phase-1/fixtures")
}

fn snapshot() -> Vec<ProcessInfo> {
    FixtureSource::new(fixtures().join("proc-snapshot")).snapshot()
}

fn index() -> DesktopIndex {
    let base = fixtures().join("applications");
    DesktopIndex::from_dirs(&[base.join("system"), base.join("user")])
}

#[test]
fn pss_is_preferred_when_available() {
    let reading = parse_memory(
        Some("Rss:  100000 kB\nPss:   40000 kB\n"),
        Some("VmRSS:  100000 kB\n"),
    )
    .expect("no reading produced");

    assert_eq!(reading.kind, MemoryKind::Pss);
    assert_eq!(reading.kilobytes, 40000);
}

#[test]
fn rss_is_the_fallback_when_pss_is_denied() {
    // The kernel refuses smaps_rollup for processes we do not own.
    let reading = parse_memory(None, Some("VmRSS:  100000 kB\n")).expect("no reading produced");

    assert_eq!(reading.kind, MemoryKind::Rss);
    assert_eq!(reading.kilobytes, 100_000);
}

#[test]
fn a_process_with_no_readable_memory_yields_nothing() {
    // Kernel threads have neither. Inventing a zero would be a quiet lie.
    assert!(parse_memory(None, None).is_none());
    assert!(parse_memory(Some("Rss: 10 kB\n"), Some("nothing useful here")).is_none());
}

#[test]
fn a_group_totals_its_processes() {
    let groups = group_processes(&snapshot(), &index());
    let claude = groups
        .iter()
        .find(|g| g.name.starts_with("Claude"))
        .expect("no Claude group");

    let expected: u64 = claude.processes.iter().map(|p| p.memory_kilobytes).sum();

    assert_eq!(claude.memory_kilobytes, expected);
    assert!(expected > 0, "the group totals to zero memory");
}

#[test]
fn a_group_measured_entirely_by_pss_is_marked_exact() {
    // Claude is owned by the user running the tests in the captured snapshot, so PSS was
    // readable for every one of its processes.
    let groups = group_processes(&snapshot(), &index());
    let claude = groups
        .iter()
        .find(|g| g.name.starts_with("Claude"))
        .expect("no Claude group");

    assert!(
        claude.processes.iter().all(|p| p.memory_exact),
        "the fixture no longer exercises the all-PSS case"
    );
    assert!(claude.memory_exact);
}

#[test]
fn one_rss_fallback_makes_the_whole_total_inexact() {
    // Mixing PSS and RSS in one sum produces a number that is neither. The UI must not
    // present it as exact.
    let groups = group_processes(&snapshot(), &index());

    for group in &groups {
        let all_exact = group.processes.iter().all(|p| p.memory_exact);
        assert_eq!(
            group.memory_exact, all_exact,
            "group {} reports exactness {} while its processes say {}",
            group.name, group.memory_exact, all_exact
        );
    }
}

#[test]
fn root_owned_processes_fall_back_to_rss() {
    // Confirms the fixture really contains the case, so the fallback path is exercised
    // rather than merely implemented.
    let inexact = group_processes(&snapshot(), &index())
        .into_iter()
        .filter(|g| !g.memory_exact)
        .count();

    assert!(
        inexact > 0,
        "the snapshot no longer contains any process needing the RSS fallback"
    );
}
