//! Phase 22C — the thread count, out of a `/proc/<pid>/stat` line.
//!
//! `num_threads` is field 20 of proc(5), and the reason it is worth a test file of its own is
//! *where* it sits: after `comm`, which is wrapped in parentheses and may contain spaces,
//! digits, and parentheses of its own. Splitting the line on whitespace — the obvious way to
//! reach field 20 — lands on the wrong field for every process whose name has a space in it,
//! and "Isolated Web Co" is exactly that. It does not fail; it silently reports a browser tab
//! as having 4194304 threads.
//!
//! The other property here is that a thread count is the one field in `ProcStat` allowed to be
//! absent. Everything else is load bearing: a process with no parsable start time cannot be
//! terminated safely, so dropping the row is right. Losing a whole process from the list because
//! an integer at the end of the line was garbled would hide something real to protect something
//! incidental.
//!
//! No `/proc` is read. Every line here is a literal.

use cleanux_procs::{group_processes, DesktopIndex, MemoryKind, MemoryReading, ProcessInfo};
use std::path::PathBuf;

/// A `/proc/<pid>/stat` line with the fields this crate reads set to known values.
///
/// Written out in full rather than assembled, because the whole point of the parse is the
/// *positions*, and a helper that placed the fields would be making the same assumption the
/// code under test makes.
fn stat_line(comm: &str, threads: &str) -> String {
    // pid (comm) state ppid pgrp session tty tpgid flags minflt cminflt majflt cmajflt
    // utime stime cutime cstime priority nice num_threads itrealvalue starttime …
    format!(
        "1234 ({comm}) S 1 1234 1234 0 -1 4194560 8000 0 4 0 \
         500 250 0 0 20 0 {threads} 0 99887766 12345678 900 18446744073709551615"
    )
}

fn parse(line: &str) -> Option<cleanux_procs::ProcStat> {
    cleanux_procs::source::parse_stat(line, 1000)
}

#[test]
fn a_thread_count_is_read_from_the_line_every_other_field_comes_from() {
    let stat = parse(&stat_line("bash", "1")).expect("the line is well formed");

    assert_eq!(stat.threads, Some(1));
    // The neighbours, so a shifted index shows up here as well as in the count itself.
    assert_eq!(stat.pid, 1234);
    assert_eq!(stat.ppid, 1);
    assert_eq!(stat.start_time, 99_887_766);
    assert_eq!(stat.cpu_ticks, 750);
}

#[test]
fn a_process_name_containing_spaces_does_not_shift_the_count() {
    // The failure this exists for. `split_whitespace()` over the whole line puts three extra
    // tokens in front of every field, and field 20 lands on `nice` — which is 0, so a browser
    // renderer would report zero threads and look plausible.
    let stat = parse(&stat_line("Isolated Web Co", "27")).expect("a comm with spaces is legal");

    assert_eq!(stat.threads, Some(27));
    assert_eq!(stat.start_time, 99_887_766);
}

#[test]
fn a_process_name_containing_parentheses_does_not_shift_the_count() {
    // The parser scans to the *last* `)`, which is the only rule that survives this.
    let stat = parse(&stat_line("weird (name) here", "9")).expect("a comm with parens is legal");

    assert_eq!(stat.threads, Some(9));
}

#[test]
fn a_process_name_that_looks_like_a_number_does_not_shift_the_count() {
    let stat = parse(&stat_line("20 30 40", "5")).expect("a numeric comm is legal");

    assert_eq!(stat.threads, Some(5));
    assert_eq!(stat.cpu_ticks, 750);
}

#[test]
fn a_thread_count_that_does_not_parse_costs_the_count_and_not_the_process() {
    let stat = parse(&stat_line("bash", "-")).expect("the process must survive");

    assert_eq!(stat.threads, None);
    // Everything that identifies and terminates the process is still here. This is the whole
    // reason `threads` is an `Option` rather than another `?`.
    assert_eq!(stat.pid, 1234);
    assert_eq!(stat.start_time, 99_887_766);
}

#[test]
fn a_truncated_line_yields_no_count_rather_than_a_wrong_one() {
    // /proc is read without locking and a line can genuinely arrive short.
    let short = "1234 (bash) S 1 1234 1234 0 -1 4194560 8000 0 4 0 500 250 0 0 20 0";

    // Too short for starttime, so there is no process to report at all — the existing rule.
    assert!(parse(short).is_none());
}

#[test]
fn a_kernel_thread_reports_its_one_thread_like_anything_else() {
    let stat = parse(&stat_line("kworker/3:1-events", "1")).expect("a kernel thread parses");

    assert_eq!(stat.threads, Some(1));
}

#[test]
fn a_thread_count_is_never_zero_by_accident() {
    // Not a rule the parser enforces — the kernel never writes 0 — but a guard against a future
    // `unwrap_or(0)` creeping in and turning "not known" into "no threads".
    for threads in ["1", "2", "512"] {
        let stat = parse(&stat_line("bash", threads)).expect("well formed");
        assert!(stat.threads.is_some_and(|count| count > 0));
    }
}

// --- The group total ----------------------------------------------------------------------

fn member(pid: i32, comm: &str, threads: Option<u32>) -> ProcessInfo {
    ProcessInfo {
        pid,
        ppid: 1,
        comm: comm.to_string(),
        uid: 1000,
        start_time: u64::try_from(pid).unwrap_or(0),
        cpu_ticks: 0,
        threads,
        exe: Some(PathBuf::from("/opt/example/example")),
        cgroup: None,
        cmdline: vec!["/opt/example/example".to_string()],
        memory: Some(MemoryReading {
            kilobytes: 1024,
            kind: MemoryKind::Pss,
        }),
    }
}

fn group_of(processes: &[ProcessInfo]) -> cleanux_procs::AppGroup {
    let groups = group_processes(processes, &DesktopIndex::default());
    assert_eq!(groups.len(), 1, "the fixture is one application");
    groups.into_iter().next().expect("one group")
}

#[test]
fn a_groups_threads_are_its_members_added_up() {
    let group = group_of(&[
        member(10, "example", Some(4)),
        member(11, "example", Some(8)),
        member(12, "example", Some(1)),
    ]);

    assert_eq!(group.threads, Some(13));
}

#[test]
fn a_member_with_no_count_is_left_out_of_the_sum_rather_than_counted_as_zero() {
    let group = group_of(&[member(10, "example", Some(4)), member(11, "example", None)]);

    // 4, not 4-and-a-silent-0. The figure undercounts, which is visible next to the process
    // count beside it; a total that included a fabricated zero would not be.
    assert_eq!(group.threads, Some(4));
}

#[test]
fn a_group_where_nothing_could_be_counted_reports_nothing() {
    let group = group_of(&[member(10, "example", None), member(11, "example", None)]);

    // The same rule `cpu_percent` follows: summing an empty set gives 0, and zero threads is
    // not something a running application can have.
    assert_eq!(group.threads, None);
}

#[test]
fn each_process_in_a_group_keeps_its_own_count() {
    let group = group_of(&[
        member(10, "example", Some(4)),
        member(11, "example", None),
        member(12, "example", Some(1)),
    ]);

    let counts: Vec<Option<u32>> = group.processes.iter().map(|p| p.threads).collect();
    // Sorted oldest-first by start_time, which the fixture derives from the pid.
    assert_eq!(counts, vec![Some(4), None, Some(1)]);
}
