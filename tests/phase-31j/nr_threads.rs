//! Phase 31J — `/proc/loadavg`'s 4th field, `nr_running/nr_threads`.
//!
//! `parse_summary`'s load-average loop (`load.iter_mut().zip(loadavg.split_whitespace())`)
//! stops the moment its 3-slot array is full, so the 4th whitespace field was always being
//! read off disk and thrown away. `nr_threads` is the half after the `/` — the kernel's own
//! live count of every runnable-or-blocked scheduling entity on the system, which is what the
//! Home CPU telemetry strip's "Threads" cell shows.

use cleanux_procs::parse_summary;

const MEMINFO: &str = "MemTotal: 8000000 kB\nMemAvailable: 4000000 kB\n";

#[test]
fn reads_the_second_half_of_the_fourth_field() {
    let summary =
        parse_summary(MEMINFO, "0.48 0.41 0.53 2/1834 98765\n", 4).expect("summary must parse");

    assert_eq!(summary.nr_threads, Some(1834));
}

#[test]
fn a_missing_fourth_field_reports_nothing_rather_than_a_fabricated_count() {
    let summary =
        parse_summary(MEMINFO, "0.48 0.41 0.53\n", 4).expect("the first 3 fields still parse");

    assert_eq!(summary.nr_threads, None);
}

#[test]
fn a_fourth_field_without_a_slash_reports_nothing() {
    let summary = parse_summary(MEMINFO, "0.48 0.41 0.53 nonsense 98765\n", 4)
        .expect("the first 3 fields still parse");

    assert_eq!(summary.nr_threads, None);
}

#[test]
fn an_unparsable_thread_count_reports_nothing() {
    let summary = parse_summary(MEMINFO, "0.48 0.41 0.53 2/not-a-number 98765\n", 4)
        .expect("the first 3 fields still parse");

    assert_eq!(summary.nr_threads, None);
}

#[test]
fn an_entirely_empty_loadavg_still_yields_a_summary_with_no_thread_count() {
    // Mirrors `a_garbled_load_average_does_not_break_the_summary` in phase-1: the memory
    // figures are the point, and a garbled loadavg must not lose them.
    let summary =
        parse_summary(MEMINFO, "not numbers at all", 4).expect("memory fields still parse");

    assert_eq!(summary.nr_threads, None);
    assert_eq!(summary.memory_total_kilobytes, 8_000_000);
}
