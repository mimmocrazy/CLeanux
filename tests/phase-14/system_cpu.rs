//! Phase 14 — system-wide CPU load from `/proc/stat`.
//!
//! Unlike per-process CPU% ([`cleanux_procs::cpu`]), the aggregate busy/idle ratio needs no
//! elapsed-time term: both sides of the ratio advance at the same real-time rate between two
//! samples, so the tick delta alone is enough.

use std::time::Instant;

use cleanux_procs::{parse_stat_lines, CoreTicks, SystemCpuSampler};

/// Aggregate: user=1000 idle=9000. cpu0: user=500 idle=4500. cpu1: user=500 idle=4500.
const STAT_T0: &str = "\
cpu  1000 0 0 9000 0 0 0 0 0 0
cpu0 500 0 0 4500 0 0 0 0 0 0
cpu1 500 0 0 4500 0 0 0 0 0 0
intr 12345 0 0
ctxt 6789
btime 1690000000
processes 100
";

/// Aggregate delta: busy +500, idle +500 -> 50%. cpu0 delta: busy +50, idle +450 -> 10%.
/// cpu1 delta: busy +500, idle +0 -> 100%.
const STAT_T1: &str = "\
cpu  1500 0 0 9500 0 0 0 0 0 0
cpu0 550 0 0 4950 0 0 0 0 0 0
cpu1 1000 0 0 4500 0 0 0 0 0 0
intr 12345 0 0
ctxt 6789
btime 1690000000
processes 100
";

#[test]
fn parses_aggregate_and_per_core_lines_in_order() {
    let ticks = parse_stat_lines(STAT_T0);

    assert_eq!(
        ticks,
        vec![
            CoreTicks {
                busy: 1000,
                idle: 9000
            },
            CoreTicks {
                busy: 500,
                idle: 4500
            },
            CoreTicks {
                busy: 500,
                idle: 4500
            },
        ]
    );
}

#[test]
fn a_line_with_too_few_fields_to_mean_anything_is_skipped() {
    let ticks = parse_stat_lines("cpu  abc def\ncpu0 not numbers\n");
    assert!(ticks.is_empty());
}

#[test]
fn an_eight_field_line_without_guest_counters_still_parses() {
    // Older kernels report only user..steal (8 fields), no guest/guest_nice.
    let ticks = parse_stat_lines("cpu  100 0 0 900 0 0 0 0\n");
    assert_eq!(
        ticks,
        vec![CoreTicks {
            busy: 100,
            idle: 900
        }]
    );
}

#[test]
fn the_first_sample_has_no_baseline_and_reports_nothing() {
    let mut sampler = SystemCpuSampler::new();
    assert!(!sampler.has_baseline());

    let usage = sampler.measure(&parse_stat_lines(STAT_T0), Instant::now());

    assert_eq!(usage, vec![None, None, None]);
    assert!(sampler.has_baseline());
}

#[test]
fn the_second_sample_reports_the_busy_share_of_the_delta() {
    let mut sampler = SystemCpuSampler::new();
    sampler.measure(&parse_stat_lines(STAT_T0), Instant::now());

    let usage = sampler.measure(&parse_stat_lines(STAT_T1), Instant::now());

    assert_eq!(usage.len(), 3);
    let aggregate = usage[0].expect("aggregate percentage missing");
    let core0 = usage[1].expect("core0 percentage missing");
    let core1 = usage[2].expect("core1 percentage missing");

    assert!(
        (aggregate - 50.0).abs() < 0.001,
        "aggregate was {aggregate}"
    );
    assert!((core0 - 10.0).abs() < 0.001, "core0 was {core0}");
    assert!((core1 - 100.0).abs() < 0.001, "core1 was {core1}");
}

#[test]
fn a_core_absent_from_the_previous_reading_reports_none() {
    let mut sampler = SystemCpuSampler::new();
    // Only the aggregate and cpu0 this time.
    sampler.measure(
        &[
            CoreTicks {
                busy: 100,
                idle: 900,
            },
            CoreTicks {
                busy: 50,
                idle: 450,
            },
        ],
        Instant::now(),
    );

    // A second core shows up in the next reading — nothing to diff it against yet.
    let usage = sampler.measure(
        &[
            CoreTicks {
                busy: 200,
                idle: 1800,
            },
            CoreTicks {
                busy: 100,
                idle: 900,
            },
            CoreTicks { busy: 10, idle: 90 },
        ],
        Instant::now(),
    );

    assert!(usage[0].is_some());
    assert!(usage[1].is_some());
    assert_eq!(usage[2], None);
}
