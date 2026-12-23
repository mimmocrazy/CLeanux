//! Phase 9 — live CPU and memory, and every reason a figure can be absent.
//!
//! This is the file that decides whether the Docker tab tells the truth while it is running.
//! Both numbers in a stats sample are traps: CPU is a pair of counters that mean nothing on
//! their own, and memory includes page cache the container merely read. The tests below pin the
//! arithmetic against hand-computed values, and — just as important — pin the cases where the
//! honest answer is *no number at all*.

use cleanux_docker::stats::{parse_stats, Unmeasured};

/// A sample with a usable interval: 1% of the machine's total CPU time, across 8 cores.
const WITH_BASELINE: &str = r#"{
  "cpu_stats": {
    "cpu_usage": {"total_usage": 2000000000},
    "system_cpu_usage": 200000000000,
    "online_cpus": 8
  },
  "precpu_stats": {
    "cpu_usage": {"total_usage": 1000000000},
    "system_cpu_usage": 100000000000
  },
  "memory_stats": {
    "usage": 500000000,
    "limit": 2000000000,
    "stats": {"inactive_file": 100000000}
  }
}"#;

#[test]
fn cpu_is_the_delta_over_the_system_delta_times_the_cores() {
    // 1e9 / 1e11 = 1% of the machine, × 8 cores = 8% of one core.
    let sample = parse_stats(WITH_BASELINE.as_bytes(), None).expect("parses");

    let cpu = sample
        .cpu_percent
        .expect("there is an interval to divide by");
    assert!((cpu - 8.0).abs() < 1e-9, "expected 8%, got {cpu}");
    assert_eq!(sample.cpu_unmeasured, None);
    assert_eq!(sample.online_cpus, Some(8));
}

#[test]
fn the_first_sample_of_a_stream_has_no_cpu_figure() {
    // `docker stats` prints `--` here for exactly one tick. A `0.0%` would be a measurement
    // nobody took — the same invented number this project refused in the process manager.
    let first = r#"{
      "cpu_stats": {"cpu_usage": {"total_usage": 1000000}, "system_cpu_usage": 500000000, "online_cpus": 4},
      "precpu_stats": {"cpu_usage": {"total_usage": 0}, "system_cpu_usage": 0},
      "memory_stats": {"usage": 1000, "limit": 2000}
    }"#;

    let sample = parse_stats(first.as_bytes(), None).expect("parses");

    assert_eq!(sample.cpu_percent, None);
    assert_eq!(sample.cpu_unmeasured, Some(Unmeasured::NoBaseline));
    // Memory, unlike CPU, is an instantaneous reading and is available immediately.
    assert_eq!(sample.memory_bytes, Some(1000));
}

#[test]
fn a_system_counter_that_did_not_move_yields_no_figure_rather_than_infinity() {
    let stalled = r#"{
      "cpu_stats": {"cpu_usage": {"total_usage": 2000}, "system_cpu_usage": 100, "online_cpus": 2},
      "precpu_stats": {"cpu_usage": {"total_usage": 1000}, "system_cpu_usage": 100}
    }"#;

    let sample = parse_stats(stalled.as_bytes(), None).expect("parses");

    assert_eq!(sample.cpu_percent, None);
    assert_eq!(sample.cpu_unmeasured, Some(Unmeasured::CounterStalled));
}

#[test]
fn a_counter_that_went_backwards_reads_as_zero_not_as_a_negative() {
    // A container restart resets the counter. Zero for that interval is true; a negative
    // percentage is not a thing.
    let restarted = r#"{
      "cpu_stats": {"cpu_usage": {"total_usage": 500}, "system_cpu_usage": 200000},
      "precpu_stats": {"cpu_usage": {"total_usage": 100000}, "system_cpu_usage": 100000}
    }"#;

    let sample = parse_stats(restarted.as_bytes(), None).expect("parses");

    assert_eq!(sample.cpu_percent, Some(0.0));
}

#[test]
fn the_core_count_falls_back_to_the_per_cpu_array() {
    // cgroup v1 and older daemons report per-CPU counters instead of `online_cpus`; the length
    // of that array is the same number, and without it the percentage is eight times too small.
    let v1 = r#"{
      "cpu_stats": {
        "cpu_usage": {"total_usage": 2000000000, "percpu_usage": [1,2,3,4,5,6,7,8]},
        "system_cpu_usage": 200000000000
      },
      "precpu_stats": {"cpu_usage": {"total_usage": 1000000000}, "system_cpu_usage": 100000000000}
    }"#;

    let sample = parse_stats(v1.as_bytes(), None).expect("parses");

    assert_eq!(sample.online_cpus, Some(8));
    assert!((sample.cpu_percent.expect("computed") - 8.0).abs() < 1e-9);
}

#[test]
fn a_sample_without_the_cpu_fields_says_so() {
    let sample = parse_stats(br#"{"memory_stats":{"usage":10}}"#, None).expect("parses");

    assert_eq!(sample.cpu_percent, None);
    assert_eq!(sample.cpu_unmeasured, Some(Unmeasured::Missing));
}

#[test]
fn memory_excludes_the_page_cache_the_kernel_would_drop() {
    // 500 MB reported, 100 MB of it reclaimable cache: the working set is 400 MB. Reporting the
    // raw figure makes a container that read a large file look like it is about to be killed.
    let sample = parse_stats(WITH_BASELINE.as_bytes(), None).expect("parses");

    assert_eq!(sample.memory_bytes, Some(400_000_000));
    assert_eq!(sample.memory_limit_bytes, Some(2_000_000_000));
    assert_eq!(sample.memory_percent, Some(20.0));
}

#[test]
fn the_cgroup_v1_field_name_is_understood_too() {
    let v1 = r#"{"memory_stats":{"usage":300,"limit":1000,"stats":{"total_inactive_file":100}}}"#;

    let sample = parse_stats(v1.as_bytes(), None).expect("parses");

    assert_eq!(sample.memory_bytes, Some(200));
}

#[test]
fn a_limit_that_is_just_the_machines_ram_is_not_reported_as_a_limit() {
    // An unconstrained container reports the host's memory as its limit. "83% of 31 GB" implies
    // a cap that does not exist and a threshold that will never be reached.
    let unlimited = r#"{"memory_stats":{"usage":8000000000,"limit":33000000000}}"#;

    let sample = parse_stats(unlimited.as_bytes(), Some(33_000_000_000)).expect("parses");

    assert!(sample.memory_limit_is_host);
    assert_eq!(
        sample.memory_percent, None,
        "a percentage of a limit that is not a limit is not a measurement"
    );
    assert_eq!(sample.memory_bytes, Some(8_000_000_000));
}

#[test]
fn a_real_limit_is_still_a_percentage_on_the_same_machine() {
    let limited = r#"{"memory_stats":{"usage":1000000000,"limit":2000000000}}"#;

    let sample = parse_stats(limited.as_bytes(), Some(33_000_000_000)).expect("parses");

    assert!(!sample.memory_limit_is_host);
    assert_eq!(sample.memory_percent, Some(50.0));
}

#[test]
fn without_the_host_total_a_limit_is_reported_without_the_flag() {
    // Guessing would be worse than not labelling it.
    let sample = parse_stats(
        br#"{"memory_stats":{"usage":1000,"limit":33000000000}}"#,
        None,
    )
    .expect("parses");

    assert!(!sample.memory_limit_is_host);
}

#[test]
fn a_sample_without_memory_stats_reports_nothing_rather_than_zero() {
    let sample = parse_stats(br#"{"cpu_stats":{}}"#, None).expect("parses");

    assert_eq!(sample.memory_bytes, None);
    assert_eq!(sample.memory_limit_bytes, None);
    assert_eq!(sample.memory_percent, None);
}

#[test]
fn a_stopped_container_has_a_sample_that_says_why_it_is_empty() {
    let sample = cleanux_docker::StatsSample::not_running();

    assert_eq!(sample.cpu_percent, None);
    assert_eq!(sample.cpu_unmeasured, Some(Unmeasured::NotRunning));
    assert_eq!(sample.memory_bytes, None);
}

#[test]
fn garbage_is_an_error_not_a_zeroed_sample() {
    assert!(parse_stats(b"not json", None).is_err());
}

#[test]
fn the_host_memory_total_is_read_from_info() {
    assert_eq!(
        cleanux_docker::stats::parse_host_memory(br#"{"MemTotal":33000000000,"NCPU":8}"#),
        Some(33_000_000_000)
    );
    assert_eq!(
        cleanux_docker::stats::parse_host_memory(br#"{"NCPU":8}"#),
        None
    );
    assert_eq!(cleanux_docker::stats::parse_host_memory(b"{"), None);
}
