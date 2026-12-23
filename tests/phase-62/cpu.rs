use cleanux_procs::{parse_stat_lines, SystemCpuSampler};
use std::time::Instant;

#[test]
fn aggregate_is_not_replaced_by_a_core_when_a_counter_is_missing_or_invalid() {
    assert!(parse_stat_lines("cpu0 1 2 3 4").is_empty());
    assert!(parse_stat_lines("cpu 1 bad 3 4 5 6 7 8\ncpu0 1 2 3 4").is_empty());
    assert!(parse_stat_lines("cpu 18446744073709551615 1 0 0").is_empty());
}

#[test]
fn offline_or_invalid_cores_do_not_shift_the_remaining_baselines() {
    let mut sampler = SystemCpuSampler::new();
    let first = "cpu 100 0 0 900\ncpu0 10 0 0 90\ncpu1 20 0 0 80\ncpu2 70 0 0 730";
    let next = "cpu 150 0 0 950\ncpu2 80 0 0 770\ncpu0 50 0 0 100";
    let last = "cpu 200 0 0 1000\ncpu0 60 0 0 110\ncpu1 60 0 0 100\ncpu2 90 0 0 780";
    sampler.measure(&parse_stat_lines(first), Instant::now());
    assert_eq!(
        sampler.measure(&parse_stat_lines(next), Instant::now()),
        [Some(50.0), Some(80.0), None, Some(20.0)]
    );
    assert_eq!(
        sampler.measure(&parse_stat_lines(last), Instant::now()),
        [Some(50.0), Some(50.0), None, Some(50.0)]
    );
}

#[test]
fn guest_ticks_are_not_double_counted_and_iowait_is_idle() {
    let mut sampler = SystemCpuSampler::new();
    sampler.measure(&parse_stat_lines("cpu 100 0 0 100"), Instant::now());
    let next = parse_stat_lines("cpu 120 5 5 150 10 5 3 2 10 4");
    assert_eq!(sampler.measure(&next, Instant::now()), [Some(40.0)]);
}
