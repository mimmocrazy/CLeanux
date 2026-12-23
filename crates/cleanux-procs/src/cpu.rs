//! CPU usage, which is a rate and therefore needs two samples.
//!
//! A process's `/proc/<pid>/stat` reports cumulative CPU time since it started. On its own
//! that number says how much CPU the process has used *in its whole life* — a browser open
//! since this morning always looks busy. What a user wants is how much it is using **now**,
//! which only exists as a difference between two readings.
//!
//! That has an honesty consequence: the very first reading after start-up has nothing to
//! compare against, so usage is genuinely unknown. This module returns `None` for that case
//! rather than `0.0`, and the UI shows a dash. A confident "0%" for a process that might be
//! pinning a core would be exactly the kind of invented number this project avoids.

use std::collections::HashMap;
use std::time::{Duration, Instant};

/// One process's cumulative CPU time, taken at a moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CpuSample {
    /// `utime` + `stime` from `/proc/<pid>/stat`, in clock ticks.
    pub ticks: u64,
    /// Distinguishes a recycled pid from the process we measured last time.
    pub start_time: u64,
}

/// The previous reading of every process, and when it was taken.
#[derive(Debug, Default)]
pub struct CpuSampler {
    previous: HashMap<i32, CpuSample>,
    taken_at: Option<Instant>,
    /// Clock ticks per second, from `sysconf(_SC_CLK_TCK)`. Effectively always 100 on
    /// Linux, but reading it is free and assuming it is not.
    ticks_per_second: u64,
    /// Divides the result so a process saturating one core of many reads as a share of the
    /// machine, matching what Activity Monitor and Task Manager show by default.
    core_count: u64,
}

impl CpuSampler {
    #[must_use]
    pub fn new(ticks_per_second: u64, core_count: u64) -> Self {
        Self {
            previous: HashMap::new(),
            taken_at: None,
            ticks_per_second: ticks_per_second.max(1),
            core_count: core_count.max(1),
        }
    }

    /// Records a new reading and returns each process's usage since the previous one.
    ///
    /// Processes absent from the previous reading — and processes whose pid has been
    /// recycled — are reported as `None`.
    pub fn measure(&mut self, current: HashMap<i32, CpuSample>, now: Instant) -> HashMap<i32, f32> {
        let elapsed = self.taken_at.map(|then| now.duration_since(then));

        let mut usage = HashMap::new();
        if let Some(elapsed) = elapsed {
            for (pid, sample) in &current {
                if let Some(percent) = self.percent_for(*pid, *sample, elapsed) {
                    usage.insert(*pid, percent);
                }
            }
        }

        // Ownership moves straight into `previous` instead of being cloned: the caller has
        // no further use for `current` after this call, so there is no reason to allocate a
        // second copy of a map sized to the whole process count on every poll.
        self.previous = current;
        self.taken_at = Some(now);
        usage
    }

    fn percent_for(&self, pid: i32, sample: CpuSample, elapsed: Duration) -> Option<f32> {
        let previous = self.previous.get(&pid)?;

        // Same pid, different process: the pid was recycled while we were not looking.
        // Its predecessor's CPU time is not this process's, and subtracting would produce a
        // huge negative or a meaningless spike.
        if previous.start_time != sample.start_time {
            return None;
        }

        // Cumulative counters only rise; a fall means something is wrong, so say nothing
        // rather than wrap around into a nonsense figure.
        let used = sample.ticks.checked_sub(previous.ticks)?;

        let seconds = elapsed.as_secs_f64();
        if seconds <= 0.0 {
            return None;
        }

        // `used`, `ticks_per_second` and `core_count` are all small numbers in practice — cpu
        // ticks accumulated between two polls a few seconds apart, clock ticks per second
        // (usually 100), and a machine's core count — nowhere near the 2^52 mantissa limit
        // where an f64 cast would lose precision.
        #[allow(clippy::cast_precision_loss)]
        let cpu_seconds = used as f64 / self.ticks_per_second as f64;
        #[allow(clippy::cast_precision_loss)]
        let percent = (cpu_seconds / seconds / self.core_count as f64) * 100.0;

        // Rounding and timer jitter can push a busy process a hair over 100%. Clamped to
        // [0, 100] first, so the f64-to-f32 narrowing below cannot change the displayed
        // percentage in any way that matters.
        #[allow(clippy::cast_possible_truncation)]
        Some(percent.clamp(0.0, 100.0) as f32)
    }

    /// True once a baseline exists, so the caller can tell "no data yet" from "idle".
    #[must_use]
    pub fn has_baseline(&self) -> bool {
        self.taken_at.is_some()
    }
}

/// Reads `utime` + `stime` from the tail of a `/proc/<pid>/stat` line.
///
/// Fields are located from the last closing parenthesis, because `comm` sits in parentheses
/// and may itself contain spaces.
#[must_use]
pub fn parse_cpu_ticks(stat_line: &str) -> Option<u64> {
    let after_comm = &stat_line[stat_line.rfind(')')? + 1..];
    let fields: Vec<&str> = after_comm.split_whitespace().collect();

    // Counting from the field after comm: index 11 is utime, 12 is stime
    // (fields 14 and 15 in proc(5), which numbers from pid).
    let utime: u64 = fields.get(11)?.parse().ok()?;
    let stime: u64 = fields.get(12)?.parse().ok()?;
    Some(utime + stime)
}

/// Converts a process's start time in clock ticks since boot into seconds since the epoch.
///
/// Needs `btime` from `/proc/stat`, which is when the machine booted.
#[must_use]
pub fn start_time_to_epoch_seconds(
    start_ticks: u64,
    boot_time_epoch: u64,
    ticks_per_second: u64,
) -> u64 {
    boot_time_epoch + start_ticks / ticks_per_second.max(1)
}

/// Extracts `btime` — the boot time in seconds since the epoch — from `/proc/stat`.
#[must_use]
pub fn parse_boot_time(proc_stat: &str) -> Option<u64> {
    proc_stat
        .lines()
        .find_map(|line| line.strip_prefix("btime "))?
        .trim()
        .parse()
        .ok()
}
