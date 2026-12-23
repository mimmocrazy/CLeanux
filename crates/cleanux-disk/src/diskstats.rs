//! System-wide disk read/write throughput, from `/proc/diskstats`.
//!
//! Unlike [`crate::mounts`]'s capacity figures, which are a snapshot, `/proc/diskstats`
//! reports sectors moved since boot — a rate only exists as a difference between two
//! readings, the same problem every other throughput figure in this project has.
//!
//! `/proc/diskstats` lists whole disks *and* every one of their partitions as separate rows,
//! each counting the same underlying I/O. Summing all rows would double- (or triple-, or
//! more-) count every read and write; this module keeps only whole-disk rows.
//!
//! Deltas are computed **per device** and only summed for devices present in both readings —
//! the same reasoning `cleanux_net::net_dev` uses for interfaces, and for the same reason: a
//! device that first appears between two polls (a USB drive plugged in) carries history from
//! before this process was watching, and diffing raw totals would fold that into the rate as
//! a bogus spike.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// A block count from `/proc/diskstats` is always in 512-byte sectors, regardless of the
/// device's own block size — the same convention `stat(2)` uses, and the reason
/// `crate::BYTES_PER_BLOCK` exists for the disk-usage walker.
const BYTES_PER_SECTOR: u64 = 512;

/// Bytes per second, summed across every whole disk measured, over an interval that travels
/// alongside the numbers — same reasoning as `cleanux_procs::io::IoRate`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct DiskRate {
    pub read_bytes_per_second: f64,
    pub write_bytes_per_second: f64,
    pub interval_seconds: f64,
}

/// Parses `/proc/diskstats` into `(sectors_read, sectors_written)` per whole-disk device.
///
/// Partitions (`sda1`, `nvme0n1p1`, `mmcblk0p1`, ...) and non-disk devices (`loop*`, `ram*`,
/// `dm-*`, the kernel's own device-mapper and loopback nodes) are excluded, since every one of
/// them re-reports I/O a whole-disk row already counts.
#[must_use]
pub fn parse_diskstats(text: &str) -> HashMap<String, (u64, u64)> {
    let mut devices = HashMap::new();

    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        // major minor name reads_completed reads_merged sectors_read ... writes_completed
        // writes_merged sectors_written ... — at least 10 fields for the columns this project
        // has ever seen in the wild, old kernels included.
        if fields.len() < 10 {
            continue;
        }

        let name = fields[2];
        if !is_whole_disk(name) {
            continue;
        }

        let Ok(sectors_read) = fields[5].parse::<u64>() else {
            continue;
        };
        let Ok(sectors_written) = fields[9].parse::<u64>() else {
            continue;
        };

        devices.insert(name.to_string(), (sectors_read, sectors_written));
    }

    devices
}

/// Whether `name` names a whole disk rather than a partition or a non-disk pseudo-device.
fn is_whole_disk(name: &str) -> bool {
    if name.starts_with("loop") || name.starts_with("ram") || name.starts_with("dm-") {
        return false;
    }

    if let Some(rest) = name.strip_prefix("nvme") {
        return is_nvme_whole_disk(rest);
    }

    if let Some(rest) = name.strip_prefix("mmcblk") {
        // Whole disk: "mmcblk<digits>". A partition appends "p<digits>" ("mmcblk0p1").
        return !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit());
    }

    for prefix in ["sd", "vd", "xvd"] {
        if let Some(rest) = name.strip_prefix(prefix) {
            // Whole disk: letters only ("sda", "sdaa"). A partition appends digits ("sda1").
            return !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_lowercase());
        }
    }

    false
}

/// `rest` is an NVMe device name with the `"nvme"` prefix already stripped: `"0n1"` for the
/// whole disk `nvme0n1`, `"0n1p1"` for its first partition.
fn is_nvme_whole_disk(rest: &str) -> bool {
    let Some(n_index) = rest.find('n') else {
        return false;
    };
    let (controller, after_n) = rest.split_at(n_index);
    let namespace = &after_n[1..];

    !controller.is_empty()
        && controller.bytes().all(|b| b.is_ascii_digit())
        && !namespace.is_empty()
        && namespace.bytes().all(|b| b.is_ascii_digit())
}

/// The previous reading of every whole disk, and when it was taken.
#[derive(Debug, Default)]
pub struct DiskIoSampler {
    previous: HashMap<String, (u64, u64)>,
    taken_at: Option<Instant>,
}

impl DiskIoSampler {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a new reading and returns the system-wide rate since the previous one.
    ///
    /// `None` on the first call, and `None` again if every device present now is new since
    /// the last reading (nothing to diff against yet) — never a fabricated `0 B/s`.
    pub fn measure(
        &mut self,
        current: &HashMap<String, (u64, u64)>,
        now: Instant,
    ) -> Option<DiskRate> {
        let elapsed = self.taken_at.map(|then| now.duration_since(then));
        let rate = elapsed.and_then(|elapsed| self.rate_for(current, elapsed));

        self.previous.clone_from(current);
        self.taken_at = Some(now);
        rate
    }

    fn rate_for(
        &self,
        current: &HashMap<String, (u64, u64)>,
        elapsed: Duration,
    ) -> Option<DiskRate> {
        let seconds = elapsed.as_secs_f64();
        if seconds <= 0.0 {
            return None;
        }

        let mut read_sectors_total = 0u64;
        let mut write_sectors_total = 0u64;
        let mut measured_any = false;

        for (name, &(read_sectors, write_sectors)) in current {
            let Some(&(previous_read, previous_write)) = self.previous.get(name) else {
                continue;
            };
            // Cumulative counters only rise; a device reset or replaced mid-run leaves no
            // honest delta to report for it this interval.
            let (Some(read_delta), Some(write_delta)) = (
                read_sectors.checked_sub(previous_read),
                write_sectors.checked_sub(previous_write),
            ) else {
                continue;
            };
            read_sectors_total += read_delta;
            write_sectors_total += write_delta;
            measured_any = true;
        }

        if !measured_any {
            return None;
        }

        let read_bytes = read_sectors_total * BYTES_PER_SECTOR;
        let write_bytes = write_sectors_total * BYTES_PER_SECTOR;

        // Disk I/O this large between two polls a few seconds apart is not realistic, and even
        // if it happened the relative precision an f64 loses at that scale is far below what
        // the UI displays as a rate.
        #[allow(clippy::cast_precision_loss)]
        let read_bytes_per_second = read_bytes as f64 / seconds;
        #[allow(clippy::cast_precision_loss)]
        let write_bytes_per_second = write_bytes as f64 / seconds;

        Some(DiskRate {
            read_bytes_per_second,
            write_bytes_per_second,
            interval_seconds: seconds,
        })
    }

    /// True once a baseline exists, so the caller can tell "no data yet" from "idle".
    #[must_use]
    pub fn has_baseline(&self) -> bool {
        self.taken_at.is_some()
    }
}
