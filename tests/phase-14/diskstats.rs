//! Phase 14 — system-wide disk read/write throughput from `/proc/diskstats`.

use std::time::{Duration, Instant};

use cleanux_disk::{parse_diskstats, DiskIoSampler};

/// Columns: major minor name reads_completed reads_merged sectors_read time_reading
/// writes_completed writes_merged sectors_written time_writing ios_in_progress time_ios
/// weighted_time_ios.
fn diskstats_text(sda_read: u64, sda_write: u64, sda1_read: u64, nvme_read: u64) -> String {
    format!(
        "\
   8       0 sda {sda_read} 10 {sda_read} 100 {sda_write} 5 {sda_write} 50 0 10 20
   8       1 sda1 {sda1_read} 2 {sda1_read} 20 0 0 0 0 0 2 4
 259       0 nvme0n1 {nvme_read} 0 {nvme_read} 10 0 0 0 0 0 1 1
 259       1 nvme0n1p1 100 0 100 5 0 0 0 0 0 1 1
   7       0 loop0 500 0 500 5 0 0 0 0 0 0 0
 253       0 dm-0 300 0 300 5 0 0 0 0 0 0 0
"
    )
}

#[test]
fn partitions_loop_and_dm_devices_are_excluded() {
    let devices = parse_diskstats(&diskstats_text(1000, 200, 999_999, 5000));

    assert!(devices.contains_key("sda"));
    assert!(devices.contains_key("nvme0n1"));
    assert!(!devices.contains_key("sda1"));
    assert!(!devices.contains_key("nvme0n1p1"));
    assert!(!devices.contains_key("loop0"));
    assert!(!devices.contains_key("dm-0"));
}

#[test]
fn sectors_read_and_written_are_read_from_the_right_columns() {
    let devices = parse_diskstats(&diskstats_text(1000, 200, 0, 0));

    assert_eq!(devices.get("sda"), Some(&(1000, 200)));
}

#[test]
fn mmcblk_whole_disk_is_kept_and_its_partition_is_not() {
    let text = "\
 179       0 mmcblk0 4000 0 4000 40 0 0 0 0 0 0 0
 179       1 mmcblk0p1 100 0 100 1 0 0 0 0 0 0 0
";
    let devices = parse_diskstats(text);

    assert!(devices.contains_key("mmcblk0"));
    assert!(!devices.contains_key("mmcblk0p1"));
}

#[test]
fn the_first_sample_has_no_baseline() {
    let mut sampler = DiskIoSampler::new();
    assert!(!sampler.has_baseline());

    let rate = sampler.measure(
        &parse_diskstats(&diskstats_text(1000, 200, 0, 0)),
        Instant::now(),
    );

    assert_eq!(rate, None);
    assert!(sampler.has_baseline());
}

#[test]
#[allow(clippy::float_cmp)]
fn the_second_sample_reports_the_summed_delta_in_bytes_over_the_interval() {
    let mut sampler = DiskIoSampler::new();
    let start = Instant::now();
    sampler.measure(&parse_diskstats(&diskstats_text(1000, 200, 0, 0)), start);

    // sda: +100 sectors read, +50 sectors written. nvme0n1 unused here (kept at 0/0 in the
    // fixture helper), so the whole delta comes from sda.
    let rate = sampler
        .measure(
            &parse_diskstats(&diskstats_text(1100, 250, 0, 0)),
            start + Duration::from_secs(1),
        )
        .expect("expected a rate on the second sample");

    assert_eq!(rate.read_bytes_per_second, 100.0 * 512.0);
    assert_eq!(rate.write_bytes_per_second, 50.0 * 512.0);
    assert_eq!(rate.interval_seconds, 1.0);
}

#[test]
fn a_device_that_only_exists_in_the_new_reading_is_not_diffed() {
    let mut sampler = DiskIoSampler::new();
    let start = Instant::now();
    let mut first = std::collections::HashMap::new();
    first.insert("sda".to_string(), (1000, 500));
    sampler.measure(&first, start);

    // A USB drive plugged in mid-run carries history from before this process watched it.
    let mut second = std::collections::HashMap::new();
    second.insert("sda".to_string(), (1000, 500));
    second.insert("sdb".to_string(), (9_000_000, 9_000_000));

    let rate = sampler
        .measure(&second, start + Duration::from_secs(1))
        .expect("sda alone should still produce a rate");

    assert_eq!(rate.read_bytes_per_second, 0.0);
    assert_eq!(rate.write_bytes_per_second, 0.0);
}

#[test]
fn a_counter_that_went_backwards_contributes_nothing_rather_than_a_negative() {
    let mut sampler = DiskIoSampler::new();
    let start = Instant::now();
    let mut first = std::collections::HashMap::new();
    first.insert("sda".to_string(), (5000, 5000));
    sampler.measure(&first, start);

    let mut second = std::collections::HashMap::new();
    second.insert("sda".to_string(), (100, 100));

    let rate = sampler.measure(&second, start + Duration::from_secs(1));
    assert_eq!(rate, None);
}
