//! Disk I/O, which — like CPU — is a rate and therefore needs two samples.
//!
//! `/proc/<pid>/io` reports bytes moved since the process started. A backup that ran an hour
//! ago and has been idle since still shows gigabytes. What a user wants is what is hitting
//! the disk **now**, which only exists as a difference between two readings.
//!
//! Three cases produce no number, and they are three different facts the UI must not blur:
//!
//! - **no baseline yet** — the first reading after start-up has nothing to subtract from
//! - **`EACCES`** — the process belongs to another user and the kernel denied the read
//! - **counter went backwards** — the pid was recycled, so the difference is meaningless
//!
//! All three surface as `None`, and none of them is `0`. A confident "0 B/s" for a process
//! nobody was allowed to measure is exactly the invented number this project avoids; the UI
//! renders `None` as a dash and says why.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::source::IoCounters;

/// One process's cumulative I/O counters, taken at a moment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IoSample {
    pub counters: IoCounters,
    /// Distinguishes a recycled pid from the process measured last time.
    pub start_time: u64,
}

/// Bytes per second, over an interval that is carried alongside them.
///
/// `interval_seconds` travels with the numbers on purpose: a rate with no window is not a
/// rate, and the UI labels the column with the interval it was actually measured over rather
/// than the one the refresh timer was set to.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct IoRate {
    pub read_bytes_per_second: f64,
    pub write_bytes_per_second: f64,
    pub interval_seconds: f64,
}

/// The previous reading of every process, and when it was taken.
#[derive(Debug, Default)]
pub struct IoSampler {
    previous: HashMap<i32, IoSample>,
    taken_at: Option<Instant>,
}

impl IoSampler {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a new reading and returns each process's rate since the previous one.
    ///
    /// A process absent from the map — because `/proc/<pid>/io` was denied — is absent from
    /// the result too, so "denied" and "idle" stay distinguishable all the way to the UI.
    pub fn measure(
        &mut self,
        current: HashMap<i32, IoSample>,
        now: Instant,
    ) -> HashMap<i32, IoRate> {
        let elapsed = self.taken_at.map(|then| now.duration_since(then));

        let mut rates = HashMap::new();
        if let Some(elapsed) = elapsed {
            for (pid, sample) in &current {
                if let Some(rate) = self.rate_for(*pid, *sample, elapsed) {
                    rates.insert(*pid, rate);
                }
            }
        }

        // Ownership moves straight into `previous` instead of being cloned: the caller has
        // no further use for `current` after this call, so there is no reason to allocate a
        // second copy of a map sized to the whole process count on every poll.
        self.previous = current;
        self.taken_at = Some(now);
        rates
    }

    fn rate_for(&self, pid: i32, sample: IoSample, elapsed: Duration) -> Option<IoRate> {
        let previous = self.previous.get(&pid)?;

        // Same pid, different process: its predecessor's bytes are not this process's.
        if previous.start_time != sample.start_time {
            return None;
        }

        // Cumulative counters only rise. A fall means the pid was reused without the start
        // time changing, or the kernel reset them — either way there is no honest figure to
        // report, so report none rather than wrapping into a nonsense number.
        let read = sample
            .counters
            .read_bytes
            .checked_sub(previous.counters.read_bytes)?;
        let write = sample
            .counters
            .write_bytes
            .checked_sub(previous.counters.write_bytes)?;

        let seconds = elapsed.as_secs_f64();
        if seconds <= 0.0 {
            return None;
        }

        // Byte counters this large are not realistic — it would mean multiple petabytes of I/O
        // since the process started — and even if one were, the relative precision an f64
        // loses at that scale is far below what the UI displays as a rate.
        #[allow(clippy::cast_precision_loss)]
        let read_bytes_per_second = read as f64 / seconds;
        #[allow(clippy::cast_precision_loss)]
        let write_bytes_per_second = write as f64 / seconds;

        Some(IoRate {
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
