//! Phase 31J — picking the "primary" interface to name beside the Home Network card's summed
//! rate.
//!
//! `NetDevSampler` only ever hands back one system-wide total; `primary_interface` answers a
//! different question over the same two per-interface maps — which single interface that
//! total is actually about, right now.

use std::collections::HashMap;

use cleanux_net::primary_interface;

fn map(pairs: &[(&str, u64, u64)]) -> HashMap<String, (u64, u64)> {
    pairs
        .iter()
        .map(|&(name, rx, tx)| (name.to_string(), (rx, tx)))
        .collect()
}

#[test]
fn the_interface_with_the_largest_delta_wins() {
    let previous = map(&[("eth0", 1_000, 500), ("wlan0", 2_000, 1_000)]);
    let current = map(&[("eth0", 1_100, 600), ("wlan0", 50_000, 40_000)]);

    assert_eq!(
        primary_interface(&current, &previous).as_deref(),
        Some("wlan0")
    );
}

#[test]
fn every_interface_idle_falls_back_to_the_largest_cumulative_total() {
    // No byte moved on either interface this interval — the delta stage has nothing to pick
    // between, so the fallback names the interface that has done the most historically.
    let previous = map(&[("eth0", 1_000, 500), ("wlan0", 90_000, 80_000)]);
    let current = map(&[("eth0", 1_000, 500), ("wlan0", 90_000, 80_000)]);

    assert_eq!(
        primary_interface(&current, &previous).as_deref(),
        Some("wlan0")
    );
}

#[test]
fn no_previous_reading_at_all_still_falls_back_to_the_largest_cumulative_total() {
    // The very first poll: nothing to diff against, but the machine still has interface
    // history worth naming.
    let previous: HashMap<String, (u64, u64)> = HashMap::new();
    let current = map(&[("eth0", 500, 200), ("wlan0", 5_000, 4_000)]);

    assert_eq!(
        primary_interface(&current, &previous).as_deref(),
        Some("wlan0")
    );
}

#[test]
fn a_tied_delta_keeps_the_alphabetically_first_interface() {
    let previous = map(&[("eth0", 0, 0), ("wlan0", 0, 0)]);
    let current = map(&[("eth0", 500, 500), ("wlan0", 500, 500)]);

    assert_eq!(
        primary_interface(&current, &previous).as_deref(),
        Some("eth0"),
        "a tie must resolve deterministically, not by HashMap iteration order"
    );
}

#[test]
fn no_interfaces_at_all_reports_nothing() {
    let empty: HashMap<String, (u64, u64)> = HashMap::new();

    assert_eq!(primary_interface(&empty, &empty), None);
}
