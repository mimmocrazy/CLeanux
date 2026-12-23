//! Phase 1 — CPU usage, which only exists as a difference between two readings.
//!
//! The cases that matter here are the ones where an implementation is tempted to invent a
//! number: no baseline yet, and a pid that has been recycled. Both must produce "unknown",
//! never a confident zero or a spike.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use cleanux_procs::cpu::{parse_boot_time, parse_cpu_ticks, start_time_to_epoch_seconds};
use cleanux_procs::{CpuSample, CpuSampler};

const TICKS_PER_SECOND: u64 = 100;

fn sample(ticks: u64, start_time: u64) -> CpuSample {
    CpuSample { ticks, start_time }
}

fn one(pid: i32, s: CpuSample) -> HashMap<i32, CpuSample> {
    HashMap::from([(pid, s)])
}

#[test]
fn the_first_reading_yields_no_usage_at_all() {
    // Nothing to compare against. Reporting 0% here would tell the user a process is idle
    // when we simply have not measured it yet.
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 4);

    let usage = sampler.measure(one(100, sample(500, 42)), Instant::now());

    assert!(usage.is_empty(), "usage was invented without a baseline");
    assert!(
        sampler.has_baseline(),
        "the first reading should establish a baseline"
    );
}

#[test]
fn a_process_using_one_core_of_four_reads_as_a_quarter() {
    // One second of CPU time over one second of wall clock, on a four-core machine.
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 4);
    let start = Instant::now();

    sampler.measure(one(100, sample(0, 42)), start);
    let usage = sampler.measure(
        one(100, sample(TICKS_PER_SECOND, 42)),
        start + Duration::from_secs(1),
    );

    assert!(
        (usage[&100] - 25.0).abs() < 0.01,
        "expected 25%, got {}",
        usage[&100]
    );
}

#[test]
fn an_idle_process_reads_as_zero() {
    // Zero is a legitimate answer once a baseline exists — the distinction this whole
    // module is built around.
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 4);
    let start = Instant::now();

    sampler.measure(one(100, sample(500, 42)), start);
    let usage = sampler.measure(one(100, sample(500, 42)), start + Duration::from_secs(1));

    assert_eq!(usage.get(&100), Some(&0.0));
}

#[test]
fn a_recycled_pid_discards_its_predecessors_history() {
    // Same pid, different start time: a different process. Subtracting the old process's
    // cumulative time would produce a wild spike or a negative.
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 4);
    let start = Instant::now();

    sampler.measure(one(100, sample(50_000, 42)), start);
    let usage = sampler.measure(one(100, sample(10, 99)), start + Duration::from_secs(1));

    assert!(
        !usage.contains_key(&100),
        "a recycled pid produced a usage figure: {usage:?}"
    );
}

#[test]
fn a_process_that_appears_between_readings_has_no_figure_yet() {
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 4);
    let start = Instant::now();

    sampler.measure(one(100, sample(0, 42)), start);
    let current = HashMap::from([
        (100, sample(TICKS_PER_SECOND, 42)),
        (200, sample(300, 77)), // newly spawned
    ]);
    let usage = sampler.measure(current, start + Duration::from_secs(1));

    assert!(usage.contains_key(&100));
    assert!(
        !usage.contains_key(&200),
        "a brand new process reported usage"
    );
}

#[test]
// `clamp(0.0, 100.0)` returns the literal 100.0 bound on overshoot, never an approximation of
// it, so there is no rounding for a strict comparison to be wrong about.
#[allow(clippy::float_cmp)]
fn usage_never_exceeds_one_hundred_percent() {
    // Timer jitter can make the arithmetic overshoot; the display must stay sane.
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 1);
    let start = Instant::now();

    sampler.measure(one(100, sample(0, 42)), start);
    let usage = sampler.measure(
        one(100, sample(TICKS_PER_SECOND * 5, 42)),
        start + Duration::from_secs(1),
    );

    assert_eq!(usage[&100], 100.0);
}

#[test]
fn a_counter_going_backwards_produces_nothing() {
    // Cumulative counters only rise. A fall means something is wrong, and the honest
    // response is silence rather than a fabricated figure.
    let mut sampler = CpuSampler::new(TICKS_PER_SECOND, 4);
    let start = Instant::now();

    sampler.measure(one(100, sample(5_000, 42)), start);
    let usage = sampler.measure(one(100, sample(100, 42)), start + Duration::from_secs(1));

    assert!(!usage.contains_key(&100));
}

#[test]
fn cpu_ticks_are_read_from_the_right_stat_fields() {
    // comm contains spaces and parentheses here, which is exactly what breaks a naive
    // whitespace split — and "Isolated Web Co" is a real process name.
    let line = "12545 (Isolated Web Co) S 8679 8679 8679 0 -1 4194560 9591365 206761 2271 77 \
                6927 5171 159 429 20 0 56 0 60188 1555611209728 91947";

    // Fields 14 and 15 are utime=6927 and stime=5171.
    assert_eq!(parse_cpu_ticks(line), Some(6927 + 5171));
}

#[test]
fn boot_time_turns_start_ticks_into_a_wall_clock() {
    let proc_stat = "cpu  1 2 3\nbtime 1784711569\nprocesses 12345\n";

    let boot = parse_boot_time(proc_stat).expect("btime not found");
    assert_eq!(boot, 1_784_711_569);

    // 60188 ticks at 100 per second is ~602 seconds after boot.
    assert_eq!(
        start_time_to_epoch_seconds(60_188, boot, TICKS_PER_SECOND),
        1_784_711_569 + 601
    );
}

#[test]
fn a_stat_file_without_btime_is_reported_as_missing() {
    assert!(parse_boot_time("cpu 1 2 3\nprocesses 5\n").is_none());
}
