//! Phase 14 — the Used / Cache / Free breakdown `SystemSummary` gained for the Home
//! dashboard's memory card, on top of the total/available/swap fields Phase 1 already
//! covers in `tests/phase-1/system_summary.rs`.

use cleanux_procs::parse_summary;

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
fn reads_cached_and_free_alongside_the_existing_fields() {
    let summary = parse_summary(MEMINFO, LOADAVG, 14).expect("summary not parsed");

    assert_eq!(summary.memory_cached_kilobytes, 6_291_456);
    assert_eq!(summary.memory_free_kilobytes, 812_344);
}

#[test]
fn a_meminfo_without_cached_or_free_lines_reports_zero_rather_than_failing() {
    // Cache/free are a display breakdown, not essential fields — unlike MemTotal/
    // MemAvailable, their absence must not sink the whole summary.
    let minimal = "MemTotal: 8000000 kB\nMemAvailable: 4000000 kB\n";

    let summary = parse_summary(minimal, LOADAVG, 4).expect("summary not parsed");

    assert_eq!(summary.memory_cached_kilobytes, 0);
    assert_eq!(summary.memory_free_kilobytes, 0);
}
