//! Phase 31J — `task_summary`, the Home Memory card's "Top process" and the CPU telemetry
//! strip's "Tasks" cell.
//!
//! Built on `ProcSource` rather than the heavier `processes.rs` grouping pipeline: it needs a
//! pid count and one memory reading per process, not resolved executables, cgroups, command
//! lines or desktop icons. Runs against a small, dedicated fixture directory
//! (`tests/phase-31j/fixtures/task-summary/`) — never the real `/proc` of the machine running
//! the suite.

use std::path::{Path, PathBuf};

use cleanux_procs::{task_summary, FixtureSource, TopProcess};

fn fixture() -> FixtureSource {
    FixtureSource::new(
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/phase-31j/fixtures/task-summary")
            .canonicalize()
            .expect("the phase-31j task-summary fixture must exist"),
    )
}

#[test]
fn counts_every_pid_the_source_reports() {
    let summary = task_summary(&fixture());

    // 100, 200, 300, 400, 500 — five pids on disk, including 400, whose status/smaps_rollup
    // are both absent (the fixture's stand-in for another user's EACCES-denied process). A
    // pid the kernel reports is still a real process even when its memory is unreadable.
    assert_eq!(summary.process_count, 5);
}

#[test]
fn the_top_process_is_the_one_with_the_most_memory() {
    let summary = task_summary(&fixture());

    // pid 200 (firefox) reads 120,000 kB via smaps_rollup's Pss line — the true top, ahead
    // of shell (5,000 kB via VmRSS) and idle (200 kB).
    assert_eq!(
        summary.top_by_memory,
        Some(TopProcess {
            name: "firefox".to_string(),
            memory_kilobytes: 120_000
        })
    );
}

#[test]
fn a_tie_keeps_the_first_encountered_maximum() {
    // pid 500 (chrome) is also 120,000 kB Pss — tied with firefox (pid 200) — and pids are
    // walked in ascending order, so firefox must still win: `>` is strict, a later equal
    // reading never displaces the earlier one.
    let summary = task_summary(&fixture());

    assert_eq!(
        summary.top_by_memory.as_ref().map(|top| top.name.as_str()),
        Some("firefox"),
        "a tie must keep the first pid seen, not the last"
    );
}

#[test]
fn an_empty_process_list_reports_no_top_process_rather_than_a_fabricated_one() {
    let empty = FixtureSource::new(PathBuf::from(
        "/nonexistent/path/for/an/empty/task-summary/fixture",
    ));

    let summary = task_summary(&empty);

    assert_eq!(summary.process_count, 0);
    assert_eq!(summary.top_by_memory, None);
}
