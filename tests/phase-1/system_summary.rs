//! Phase 1 — the system summary.
//!
//! The figure that matters here is "memory in use". Linux keeps free memory low on purpose
//! by using it for cache, so `MemTotal - MemFree` reports a nearly-full machine almost
//! always. `MemAvailable` is the kernel's own estimate of what a new process could actually
//! get, and it is the only honest basis for the number.

use cleanux_procs::parse_summary;

/// Trimmed to the fields we read, in the format the kernel actually emits.
const MEMINFO: &str = "\
MemTotal:       15330700 kB
MemFree:          812344 kB
MemAvailable:   10845824 kB
Buffers:          204800 kB
Cached:          6291456 kB
SwapTotal:       4194300 kB
SwapFree:        3334748 kB
";

const LOADAVG: &str = "0.48 0.41 0.53 2/1834 98765\n";

#[test]
fn reads_the_fields_it_needs() {
    let summary = parse_summary(MEMINFO, LOADAVG, 14).expect("summary not parsed");

    assert_eq!(summary.memory_total_kilobytes, 15_330_700);
    assert_eq!(summary.memory_available_kilobytes, 10_845_824);
    assert_eq!(summary.core_count, 14);
}

#[test]
fn memory_in_use_is_based_on_available_not_free() {
    // Free memory here is 812 MB but 10.8 GB is actually available, because the rest is
    // reclaimable cache. Reporting ~14.5 GB "used" would be alarming and wrong.
    let summary = parse_summary(MEMINFO, LOADAVG, 14).unwrap();

    assert_eq!(summary.memory_used_kilobytes(), 15_330_700 - 10_845_824);
    assert!(
        summary.memory_used_fraction() < 0.35,
        "used fraction looks like it came from MemFree: {}",
        summary.memory_used_fraction()
    );
}

#[test]
fn swap_in_use_is_the_difference() {
    let summary = parse_summary(MEMINFO, LOADAVG, 14).unwrap();

    assert_eq!(summary.swap_used_kilobytes, 4_194_300 - 3_334_748);
}

#[test]
fn a_machine_without_swap_reports_none_rather_than_failing() {
    let no_swap = "MemTotal: 8000000 kB\nMemAvailable: 4000000 kB\n";

    let summary = parse_summary(no_swap, LOADAVG, 4).expect("summary not parsed");

    assert_eq!(summary.swap_total_kilobytes, 0);
    assert_eq!(summary.swap_used_kilobytes, 0);
}

#[test]
fn the_load_average_is_read() {
    let summary = parse_summary(MEMINFO, LOADAVG, 14).unwrap();

    assert!((summary.load_average[0] - 0.48).abs() < 0.001);
    assert!((summary.load_average[2] - 0.53).abs() < 0.001);
}

#[test]
fn missing_essential_fields_yield_nothing_rather_than_zeroes() {
    // "0 GB of 0 GB" is worse than showing no summary at all.
    assert!(parse_summary("Buffers: 100 kB\n", LOADAVG, 4).is_none());
    assert!(parse_summary("MemTotal: 100 kB\n", LOADAVG, 4).is_none());
    assert!(parse_summary("", "", 4).is_none());
}

#[test]
// The zero-total guard returns the literal 0.0, never an arithmetic result, so there is no
// rounding for a strict comparison to be wrong about.
#[allow(clippy::float_cmp)]
fn a_zero_total_does_not_divide_by_zero() {
    let summary = parse_summary("MemTotal: 0 kB\nMemAvailable: 0 kB\n", LOADAVG, 4).unwrap();

    assert_eq!(summary.memory_used_fraction(), 0.0);
}

#[test]
// A garbled loadavg falls back to the literal [0.0, 0.0, 0.0], never an arithmetic result, so
// there is no rounding for a strict comparison to be wrong about.
#[allow(clippy::float_cmp)]
fn a_garbled_load_average_does_not_break_the_summary() {
    // The memory figures are the point; a malformed loadavg must not lose them.
    let summary = parse_summary(MEMINFO, "not numbers at all", 14).expect("summary not parsed");

    assert_eq!(summary.load_average, [0.0, 0.0, 0.0]);
    assert_eq!(summary.memory_total_kilobytes, 15_330_700);
}
