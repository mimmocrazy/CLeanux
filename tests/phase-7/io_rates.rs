//! Phase 7 — disk I/O as a rate, and the three different reasons there may be no number.
//!
//! The distinction these tests defend is the one the UI depends on: `None` is "no honest
//! figure exists", and it must never become `0`. On this developer's machine 72% of
//! processes return `EACCES` from `/proc/<pid>/io`, so a parser that folded that into zero
//! would render most of the list as idle.

use std::collections::HashMap;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use cleanux_procs::source::parse_io;
use cleanux_procs::{FixtureSource, IoCounters, IoSample, IoSampler, ProcSource};

fn fixture() -> FixtureSource {
    FixtureSource::new(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../tests/phase-7/fixtures/procfs")
            .canonicalize()
            .expect("the phase-7 procfs fixture must exist"),
    )
}

fn sample(read: u64, write: u64, start_time: u64) -> IoSample {
    IoSample {
        counters: IoCounters {
            read_bytes: read,
            write_bytes: write,
        },
        start_time,
    }
}

#[test]
fn the_block_layer_counters_are_read_and_the_page_cache_ones_are_not() {
    // rchar/wchar count everything, cache hits included, so a process re-reading a file it
    // just read would show as hammering a disk it never touched. read_bytes/write_bytes are
    // what actually reached storage.
    let text = "rchar: 90000\nwchar: 40000\nsyscr: 20\nsyscw: 10\n\
                read_bytes: 4096000\nwrite_bytes: 1024000\ncancelled_write_bytes: 0\n";

    let counters = parse_io(text).expect("must parse");

    assert_eq!(counters.read_bytes, 4_096_000);
    assert_eq!(counters.write_bytes, 1_024_000);
    assert_ne!(counters.read_bytes, 90_000, "rchar must not be used");
    assert_ne!(counters.write_bytes, 40_000, "wchar must not be used");
}

#[test]
fn a_file_missing_either_counter_is_not_a_usable_reading() {
    // Filling the missing half with zero would report a writing process as idle.
    assert!(parse_io("rchar: 1\nwchar: 2\n").is_none());
    assert!(parse_io("read_bytes: 10\n").is_none());
    assert!(parse_io("write_bytes: 10\n").is_none());
    assert!(parse_io("").is_none());
    assert!(parse_io("read_bytes: not-a-number\nwrite_bytes: 0\n").is_none());
}

#[test]
fn a_process_whose_io_file_cannot_be_read_reports_none_not_zero() {
    // pid 1000 in the fixture is root's cupsd, captured with no `io` file — exactly what
    // EACCES looks like to an unprivileged reader.
    assert_eq!(fixture().io(1000), None);
}

#[test]
fn a_readable_and_genuinely_idle_process_is_a_different_answer() {
    // pid 3000 is readable and really is at zero. Same rendering as pid 1000 would be a lie
    // about both of them.
    assert_eq!(
        fixture().io(3000),
        Some(IoCounters {
            read_bytes: 0,
            write_bytes: 0
        })
    );
}

#[test]
fn the_first_reading_has_nothing_to_subtract_from_so_there_is_no_rate() {
    let mut sampler = IoSampler::new();
    assert!(!sampler.has_baseline());

    let now = Instant::now();
    let rates = sampler.measure(HashMap::from([(2000, sample(0, 0, 4500))]), now);

    assert!(rates.is_empty(), "a first sample is not a rate");
    assert!(sampler.has_baseline());
}

#[test]
// The byte and second counts here divide evenly (20_000/2, 10_000/2), so the result is exact
// in floating point — there is no rounding for a strict comparison to be wrong about.
#[allow(clippy::float_cmp)]
fn the_rate_is_the_difference_over_the_interval() {
    let mut sampler = IoSampler::new();
    let start = Instant::now();

    sampler.measure(HashMap::from([(2000, sample(1_000, 500, 4500))]), start);
    let rates = sampler.measure(
        HashMap::from([(2000, sample(21_000, 10_500, 4500))]),
        start + Duration::from_secs(2),
    );

    let rate = rates[&2000];
    assert_eq!(rate.read_bytes_per_second, 10_000.0);
    assert_eq!(rate.write_bytes_per_second, 5_000.0);
    assert_eq!(
        rate.interval_seconds, 2.0,
        "a rate with no window is not a rate, so the window travels with it"
    );
}

#[test]
// A zero byte delta over any interval is exactly 0.0, never an approximation of it, so there
// is no rounding for a strict comparison to be wrong about.
#[allow(clippy::float_cmp)]
fn an_idle_process_reports_zero_which_is_a_number_the_ui_may_show() {
    let mut sampler = IoSampler::new();
    let start = Instant::now();

    sampler.measure(HashMap::from([(3000, sample(4_096, 0, 6000))]), start);
    let rates = sampler.measure(
        HashMap::from([(3000, sample(4_096, 0, 6000))]),
        start + Duration::from_secs(1),
    );

    assert_eq!(rates[&3000].read_bytes_per_second, 0.0);
}

#[test]
fn a_recycled_pid_produces_no_rate_rather_than_a_spike() {
    let mut sampler = IoSampler::new();
    let start = Instant::now();

    sampler.measure(HashMap::from([(2000, sample(9_000_000, 0, 4500))]), start);
    // Same pid, different process: the counters restart from near zero.
    let rates = sampler.measure(
        HashMap::from([(2000, sample(4_096, 0, 99_999))]),
        start + Duration::from_secs(1),
    );

    assert!(
        !rates.contains_key(&2000),
        "the predecessor's bytes are not this process's"
    );
}

#[test]
fn a_counter_that_went_backwards_is_reported_as_unknown_not_as_a_negative() {
    // Should not happen with a stable start time, and if it does there is no honest figure —
    // certainly not one produced by wrapping a subtraction round u64.
    let mut sampler = IoSampler::new();
    let start = Instant::now();

    sampler.measure(HashMap::from([(2000, sample(9_000, 9_000, 4500))]), start);
    let rates = sampler.measure(
        HashMap::from([(2000, sample(10, 10, 4500))]),
        start + Duration::from_secs(1),
    );

    assert!(!rates.contains_key(&2000));
}

#[test]
fn a_process_that_vanished_between_the_two_readings_simply_has_no_rate() {
    let mut sampler = IoSampler::new();
    let start = Instant::now();

    sampler.measure(HashMap::from([(2000, sample(0, 0, 4500))]), start);
    let rates = sampler.measure(HashMap::new(), start + Duration::from_secs(1));

    assert!(rates.is_empty());
}

#[test]
fn a_process_denied_on_the_second_read_drops_out_instead_of_reading_as_idle() {
    // The map only carries processes whose io file could be read, so "denied" never arrives
    // at the sampler as a zero sample.
    let mut sampler = IoSampler::new();
    let start = Instant::now();

    sampler.measure(
        HashMap::from([(2000, sample(1_000, 0, 4500)), (3000, sample(0, 0, 6000))]),
        start,
    );
    let rates = sampler.measure(
        HashMap::from([(3000, sample(0, 0, 6000))]),
        start + Duration::from_secs(1),
    );

    assert!(!rates.contains_key(&2000));
    assert!(rates.contains_key(&3000));
}
