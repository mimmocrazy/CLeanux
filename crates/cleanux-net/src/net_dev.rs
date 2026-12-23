//! System-wide network throughput, from `/proc/net/dev`.
//!
//! Same rate problem as everywhere else in this codebase: the file reports cumulative bytes
//! per interface since it came up, so "how fast is the network right now" only exists as a
//! difference between two readings. `lo` is excluded at the parsing stage — loopback traffic
//! is not what a user means by "network activity."
//!
//! Deltas are computed **per interface** and only summed for interfaces present in both
//! readings, rather than diffing two summed totals. An interface that appears between two
//! polls (a VPN connecting, a container's veth coming up) already carries whatever bytes
//! accumulated before this process ever saw it; diffing raw totals would fold that history
//! into the rate as a bogus spike. Skipping it for one interval — the same "no baseline, no
//! number" rule applied to per-process figures elsewhere in this project — is the honest
//! answer.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

/// Bytes per second, summed across every interface measured, over an interval that travels
/// alongside the numbers — same reasoning as `cleanux_procs::io::IoRate`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct NetRate {
    pub down_bytes_per_second: f64,
    pub up_bytes_per_second: f64,
    pub interval_seconds: f64,
}

/// Parses `/proc/net/dev` into `(rx_bytes, tx_bytes)` per interface, `lo` excluded.
///
/// A line the kernel only half-wrote, or a header line, is skipped rather than failing the
/// whole read — the same tolerance `cleanux_net::parse_proc_net` gives its own unlocked file.
#[must_use]
pub fn parse_net_dev(text: &str) -> HashMap<String, (u64, u64)> {
    let mut interfaces = HashMap::new();

    for line in text.lines() {
        let Some((name, rest)) = line.split_once(':') else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() || name == "lo" {
            continue;
        }

        // Receive: bytes packets errs drop fifo frame compressed multicast (8 fields), then
        // Transmit: bytes packets errs drop fifo colls carrier compressed (8 fields).
        let fields: Vec<&str> = rest.split_whitespace().collect();
        let Some(rx_bytes) = fields.first().and_then(|f| f.parse().ok()) else {
            continue;
        };
        let Some(tx_bytes) = fields.get(8).and_then(|f| f.parse().ok()) else {
            continue;
        };

        interfaces.insert(name.to_string(), (rx_bytes, tx_bytes));
    }

    interfaces
}

/// The previous reading of every interface, and when it was taken.
#[derive(Debug, Default)]
pub struct NetDevSampler {
    previous: HashMap<String, (u64, u64)>,
    taken_at: Option<Instant>,
}

impl NetDevSampler {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a new reading and returns the system-wide rate since the previous one.
    ///
    /// `None` on the first call, and `None` again if every interface present now is new
    /// since the last reading (nothing to diff against yet) — never a fabricated `0 B/s`.
    pub fn measure(
        &mut self,
        current: &HashMap<String, (u64, u64)>,
        now: Instant,
    ) -> Option<NetRate> {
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
    ) -> Option<NetRate> {
        let seconds = elapsed.as_secs_f64();
        if seconds <= 0.0 {
            return None;
        }

        let mut down_total = 0u64;
        let mut up_total = 0u64;
        let mut measured_any = false;

        for (name, &(rx, tx)) in current {
            let Some(&(previous_rx, previous_tx)) = self.previous.get(name) else {
                continue;
            };
            // Cumulative counters only rise; an interface reset or replaced mid-run leaves
            // no honest delta to report for it this interval.
            let (Some(down), Some(up)) = (rx.checked_sub(previous_rx), tx.checked_sub(previous_tx))
            else {
                continue;
            };
            down_total += down;
            up_total += up;
            measured_any = true;
        }

        if !measured_any {
            return None;
        }

        // Interface byte counters this large would mean petabytes moved between two polls a
        // few seconds apart — unrealistic, and even if it happened the relative precision an
        // f64 loses at that scale is far below what the UI displays as a rate.
        #[allow(clippy::cast_precision_loss)]
        let down_bytes_per_second = down_total as f64 / seconds;
        #[allow(clippy::cast_precision_loss)]
        let up_bytes_per_second = up_total as f64 / seconds;

        Some(NetRate {
            down_bytes_per_second,
            up_bytes_per_second,
            interval_seconds: seconds,
        })
    }

    /// True once a baseline exists, so the caller can tell "no data yet" from "idle".
    #[must_use]
    pub fn has_baseline(&self) -> bool {
        self.taken_at.is_some()
    }

    /// The per-interface reading the *next* `measure` call will diff against.
    ///
    /// The only consumer beyond this crate is [`crate::iface::primary_interface`]: it needs
    /// the same "previous" map `measure` itself diffs against, to name which single interface
    /// a summed [`NetRate`] is actually about, without duplicating this sampler's own diffing
    /// logic. **Must be read before calling `measure`** — `measure` overwrites this map with
    /// `current` as its very next step, so reading it afterwards returns the reading that was
    /// just taken, not the one it was compared to.
    #[must_use]
    pub fn previous(&self) -> &HashMap<String, (u64, u64)> {
        &self.previous
    }
}
