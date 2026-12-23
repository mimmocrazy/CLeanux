//! CPU and memory for a running container, and why the figure is sometimes absent.
//!
//! `GET /containers/{id}/stats` streams one JSON sample per second. Neither number in it can be
//! read straight out: CPU is a pair of monotonic counters that only mean something as a
//! difference, and memory needs a subtraction the daemon does not do for you.
//!
//! **CPU.** Every sample carries `cpu_stats` and `precpu_stats` — the current reading and the
//! one before it. The percentage is
//!
//! ```text
//! cpu_delta / system_delta × online_cpus × 100
//! ```
//!
//! and the first sample of a stream has no predecessor: `precpu_stats` is zeros. `docker stats`
//! itself prints `--` there for exactly one tick. This crate returns [`None`] with a reason
//! attached, and the UI renders a dash. A `0.0%` for a container nobody has measured yet is the
//! same invented number this project refused in the process manager.
//!
//! **Memory.** `memory_stats.usage` includes page cache the container merely read, which the
//! kernel would drop under pressure without the process noticing. `docker stats` subtracts
//! `inactive_file` (cgroup v2, or `total_inactive_file` on v1) and so does this. The difference
//! is not cosmetic: a container that has read a large file can show several gigabytes of
//! "usage" while its working set is a few dozen megabytes.
//!
//! **The limit.** A container with no memory limit reports the host's total RAM as its limit.
//! Rendering "82% of 31 GB" there implies a cap that does not exist and a threshold that will
//! never be hit. Given the host total, [`parse_stats`] flags that case so the UI can say "no
//! limit set" and show the absolute figure instead of a percentage of nothing.

use serde::{Deserialize, Serialize};

use crate::DockerError;

/// Why there is no CPU figure in a sample.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Unmeasured {
    /// The first sample of a stream: there is nothing to subtract from yet.
    NoBaseline,
    /// The host CPU counter did not move between the two readings. Rare, and real on an idle
    /// machine with a coarse clock — a division would produce infinity, not a measurement.
    CounterStalled,
    /// The container is not running, so there is nothing to measure.
    NotRunning,
    /// The daemon sent a sample without the fields the calculation needs.
    Missing,
}

/// One reading, with everything that could not be measured marked as such.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct StatsSample {
    /// Percentage of one CPU core × the number of cores — so a container using two cores fully
    /// on an eight-core machine reads 200%, exactly as `docker stats` reports it.
    pub cpu_percent: Option<f64>,
    /// Present precisely when `cpu_percent` is `None`.
    pub cpu_unmeasured: Option<Unmeasured>,
    /// Working-set memory: usage minus reclaimable page cache.
    pub memory_bytes: Option<u64>,
    /// The container's limit, or the host's RAM when no limit was set.
    pub memory_limit_bytes: Option<u64>,
    /// `true` when the limit above is really just the size of the machine.
    pub memory_limit_is_host: bool,
    /// Only computed against a limit that is a real limit.
    pub memory_percent: Option<f64>,
    /// How many cores the figure is spread across, for the UI to say "of 8 cores".
    pub online_cpus: Option<u32>,
}

impl StatsSample {
    /// A sample for a container that is not running: every figure absent, and the reason given.
    #[must_use]
    pub fn not_running() -> Self {
        Self {
            cpu_percent: None,
            cpu_unmeasured: Some(Unmeasured::NotRunning),
            memory_bytes: None,
            memory_limit_bytes: None,
            memory_limit_is_host: false,
            memory_percent: None,
            online_cpus: None,
        }
    }
}

/// Parses one sample from the stats stream.
///
/// `host_memory_bytes` is what the daemon reported as `MemTotal`; pass `None` when it could not
/// be read, and the limit is then reported without the "this is not really a limit" flag rather
/// than guessed at.
///
/// # Errors
///
/// Returns [`DockerError::Parse`] if `json` is not valid JSON.
pub fn parse_stats(
    json: &[u8],
    host_memory_bytes: Option<u64>,
) -> Result<StatsSample, DockerError> {
    let value: serde_json::Value = serde_json::from_slice(json)
        .map_err(|error| DockerError::Parse(format!("stats sample: {error}")))?;
    Ok(sample_from_value(&value, host_memory_bytes))
}

fn sample_from_value(value: &serde_json::Value, host_memory_bytes: Option<u64>) -> StatsSample {
    let (cpu_percent, cpu_unmeasured, online_cpus) = cpu(value);
    let (memory_bytes, memory_limit_bytes, memory_limit_is_host, memory_percent) =
        memory(value, host_memory_bytes);

    StatsSample {
        cpu_percent,
        cpu_unmeasured,
        memory_bytes,
        memory_limit_bytes,
        memory_limit_is_host,
        memory_percent,
        online_cpus,
    }
}

fn cpu(value: &serde_json::Value) -> (Option<f64>, Option<Unmeasured>, Option<u32>) {
    let Some(current) = value.get("cpu_stats") else {
        return (None, Some(Unmeasured::Missing), None);
    };
    let previous = value.get("precpu_stats");

    let total = current
        .get("cpu_usage")
        .and_then(|usage| usage.get("total_usage"))
        .and_then(serde_json::Value::as_u64);
    let system = current
        .get("system_cpu_usage")
        .and_then(serde_json::Value::as_u64);

    let online = current
        .get("online_cpus")
        .and_then(serde_json::Value::as_u64)
        .or_else(|| {
            // Older daemons and cgroup v1 report per-CPU counters instead of a count. The
            // length of that array is the same number.
            current
                .get("cpu_usage")
                .and_then(|usage| usage.get("percpu_usage"))
                .and_then(|per_cpu| per_cpu.as_array())
                .map(|per_cpu| per_cpu.len() as u64)
        })
        .and_then(|count| u32::try_from(count).ok())
        .filter(|count| *count > 0);

    let (Some(total), Some(system)) = (total, system) else {
        return (None, Some(Unmeasured::Missing), online);
    };

    let previous_total = previous
        .and_then(|previous| previous.get("cpu_usage"))
        .and_then(|usage| usage.get("total_usage"))
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);
    let previous_system = previous
        .and_then(|previous| previous.get("system_cpu_usage"))
        .and_then(serde_json::Value::as_u64)
        .unwrap_or(0);

    // Zero is what the daemon sends in the first sample of a stream, and it is also what a
    // restarted counter looks like. Both mean the same thing here: there is no interval yet.
    if previous_total == 0 || previous_system == 0 {
        return (None, Some(Unmeasured::NoBaseline), online);
    }

    let cpu_delta = total.saturating_sub(previous_total);
    let system_delta = system.saturating_sub(previous_system);
    if system_delta == 0 {
        return (None, Some(Unmeasured::CounterStalled), online);
    }

    let cores = f64::from(online.unwrap_or(1));
    // `cpu_delta` and `system_delta` are tick counters accumulated between two stats samples
    // roughly a second apart — nowhere near the 2^52 mantissa limit where an f64 cast would
    // lose precision.
    #[allow(clippy::cast_precision_loss)]
    let percent = (cpu_delta as f64 / system_delta as f64) * cores * 100.0;
    if !percent.is_finite() {
        return (None, Some(Unmeasured::CounterStalled), online);
    }

    // A counter that went backwards after a restart can produce a negative-looking delta once;
    // saturating subtraction turns that into 0, which is a true statement about the interval.
    (Some(percent.max(0.0)), None, online)
}

fn memory(
    value: &serde_json::Value,
    host_memory_bytes: Option<u64>,
) -> (Option<u64>, Option<u64>, bool, Option<f64>) {
    let Some(memory) = value.get("memory_stats") else {
        return (None, None, false, None);
    };
    let Some(usage) = memory.get("usage").and_then(serde_json::Value::as_u64) else {
        return (None, None, false, None);
    };

    let inner = memory.get("stats");
    // cgroup v2 calls it `inactive_file`; v1 calls it `total_inactive_file`. Whichever is
    // present is page cache the kernel can reclaim without the container noticing.
    let inactive_file = inner
        .and_then(|stats| stats.get("inactive_file"))
        .and_then(serde_json::Value::as_u64)
        .or_else(|| {
            inner
                .and_then(|stats| stats.get("total_inactive_file"))
                .and_then(serde_json::Value::as_u64)
        })
        .unwrap_or(0);

    let working_set = usage.saturating_sub(inactive_file.min(usage));
    let limit = memory
        .get("limit")
        .and_then(serde_json::Value::as_u64)
        .filter(|limit| *limit > 0);

    // "Within a percent of the host's RAM" rather than an exact match: the daemon reports the
    // cgroup's view, which can differ from MemTotal by the odd page.
    let limit_is_host = match (limit, host_memory_bytes) {
        (Some(limit), Some(host)) if host > 0 => {
            let difference = limit.abs_diff(host);
            difference * 100 <= host
        }
        _ => false,
    };

    // `working_set` and `limit` are a container's memory usage and cgroup limit in bytes —
    // realistic values are nowhere near the 2^52 mantissa limit where an f64 cast would lose
    // precision.
    #[allow(clippy::cast_precision_loss)]
    let percent = match limit {
        Some(limit) if !limit_is_host => Some((working_set as f64 / limit as f64) * 100.0),
        _ => None,
    };

    (Some(working_set), limit, limit_is_host, percent)
}

/// The host's total memory, from `GET /info`.
///
/// Only used to recognise a limit that is not a limit, so an unreadable value costs a label and
/// nothing else.
#[must_use]
pub fn parse_host_memory(json: &[u8]) -> Option<u64> {
    let value: serde_json::Value = serde_json::from_slice(json).ok()?;
    value
        .get("MemTotal")
        .and_then(serde_json::Value::as_i64)
        .and_then(|total| u64::try_from(total).ok())
        .filter(|total| *total > 0)
}
