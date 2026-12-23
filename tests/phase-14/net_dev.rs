//! Phase 14 — system-wide network throughput from `/proc/net/dev`.

use std::time::{Duration, Instant};

use cleanux_net::{parse_net_dev, NetDevSampler};

const HEADER: &str = "\
Inter-|   Receive                                                |  Transmit
 face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed
";

fn dev_text(lo_rx: u64, eth0_rx: u64, eth0_tx: u64) -> String {
    format!(
        "{HEADER}\
    lo: {lo_rx}       5    0    0    0     0          0         0  {lo_rx}       5    0    0    0     0       0          0
  eth0: {eth0_rx}     100    0    0    0     0          0         0  {eth0_tx}      80    0    0    0     0       0          0
"
    )
}

#[test]
fn loopback_is_excluded() {
    let interfaces = parse_net_dev(&dev_text(999_999, 1000, 2000));

    assert!(!interfaces.contains_key("lo"));
    assert_eq!(interfaces.get("eth0"), Some(&(1000, 2000)));
}

#[test]
fn header_lines_are_ignored() {
    let interfaces = parse_net_dev(HEADER);
    assert!(interfaces.is_empty());
}

#[test]
fn the_first_sample_has_no_baseline() {
    let mut sampler = NetDevSampler::new();
    assert!(!sampler.has_baseline());

    let rate = sampler.measure(
        &parse_net_dev(&dev_text(0, 1_000_000, 200_000)),
        Instant::now(),
    );

    assert_eq!(rate, None);
    assert!(sampler.has_baseline());
}

#[test]
// The byte and second counts here divide evenly, so the result is exact in floating point —
// there is no rounding for a strict comparison to be wrong about.
#[allow(clippy::float_cmp)]
fn the_second_sample_reports_the_summed_delta_over_the_interval() {
    let mut sampler = NetDevSampler::new();
    let start = Instant::now();
    sampler.measure(&parse_net_dev(&dev_text(0, 1_000_000, 200_000)), start);

    let rate = sampler
        .measure(
            &parse_net_dev(&dev_text(0, 1_100_000, 250_000)),
            start + Duration::from_secs(2),
        )
        .expect("expected a rate on the second sample");

    assert_eq!(rate.down_bytes_per_second, 50_000.0);
    assert_eq!(rate.up_bytes_per_second, 25_000.0);
    assert_eq!(rate.interval_seconds, 2.0);
}

#[test]
#[allow(clippy::float_cmp)]
fn an_interface_that_only_exists_in_the_new_reading_is_not_diffed() {
    let mut sampler = NetDevSampler::new();
    let start = Instant::now();
    let mut first = std::collections::HashMap::new();
    first.insert("eth0".to_string(), (1000, 500));
    sampler.measure(&first, start);

    // wlan0 appears for the first time carrying history from before this process watched it.
    let mut second = std::collections::HashMap::new();
    second.insert("eth0".to_string(), (1000, 500));
    second.insert("wlan0".to_string(), (5_000_000, 5_000_000));

    let rate = sampler
        .measure(&second, start + Duration::from_secs(1))
        .expect("eth0 alone should still produce a rate");

    // eth0 did not move at all; wlan0's history must not be folded in as a spike.
    assert_eq!(rate.down_bytes_per_second, 0.0);
    assert_eq!(rate.up_bytes_per_second, 0.0);
}

#[test]
fn a_counter_that_went_backwards_contributes_nothing_rather_than_a_negative() {
    let mut sampler = NetDevSampler::new();
    let start = Instant::now();
    let mut first = std::collections::HashMap::new();
    first.insert("eth0".to_string(), (5000, 5000));
    sampler.measure(&first, start);

    let mut second = std::collections::HashMap::new();
    second.insert("eth0".to_string(), (100, 100));

    let rate = sampler.measure(&second, start + Duration::from_secs(1));
    assert_eq!(rate, None);
}
