//! The system summary: what the machine as a whole is doing.
//!
//! Activity Monitor's footer answers a question the per-application list cannot: is the
//! machine actually short of memory? Without it a user sees "Firefox 1.7 GB" and has no way
//! to know whether that is a problem on a 16 GB machine.
//!
//! `MemAvailable` is used rather than `MemFree` deliberately. Free memory on Linux is
//! almost always small because the kernel uses the rest for cache, and reporting that as
//! "used" is the classic misleading statistic this project refuses to print.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SystemSummary {
    pub memory_total_kilobytes: u64,
    /// What the kernel estimates is available without swapping — the honest figure.
    pub memory_available_kilobytes: u64,
    pub swap_total_kilobytes: u64,
    pub swap_used_kilobytes: u64,
    /// Page cache and slab, reclaimable on demand — `/proc/meminfo`'s `Cached:` line.
    pub memory_cached_kilobytes: u64,
    /// Genuinely untouched memory — `/proc/meminfo`'s `MemFree:` line.
    ///
    /// Almost always small and, on its own, a misleading number (see the module docs); kept
    /// alongside `memory_available_kilobytes` so the Home vitals card can draw a Used / Cache
    /// / Free breakdown rather than the single used-vs-available split this struct started
    /// with.
    pub memory_free_kilobytes: u64,
    /// One-, five- and fifteen-minute load averages.
    pub load_average: [f32; 3],
    pub core_count: u32,
    /// The kernel's own live count of runnable-or-blocked scheduling entities
    /// (`/proc/loadavg`'s 4th field, after the `/`) — effectively every thread on the
    /// system, not just this crate's own process scan. `None` when the field is missing or
    /// unparsable, never a fabricated zero.
    pub nr_threads: Option<u32>,
}

impl SystemSummary {
    /// Memory in use: total minus what is actually available.
    #[must_use]
    pub fn memory_used_kilobytes(&self) -> u64 {
        self.memory_total_kilobytes
            .saturating_sub(self.memory_available_kilobytes)
    }

    /// Share of memory in use, 0.0 to 1.0.
    #[must_use]
    pub fn memory_used_fraction(&self) -> f32 {
        if self.memory_total_kilobytes == 0 {
            return 0.0;
        }
        // A machine's memory in kilobytes can exceed f32's 24-bit mantissa, but this is a
        // fraction for display, not an exact byte count — the relative precision f32 keeps is
        // more than enough for a percentage.
        #[allow(clippy::cast_precision_loss)]
        let used = self.memory_used_kilobytes() as f32;
        #[allow(clippy::cast_precision_loss)]
        let total = self.memory_total_kilobytes as f32;
        used / total
    }
}

/// Parses `/proc/meminfo` and `/proc/loadavg` into a summary.
///
/// Returns `None` when the fields that carry the meaning are missing, rather than
/// substituting zeroes that would render as "0 GB of 0 GB".
#[must_use]
pub fn parse_summary(meminfo: &str, loadavg: &str, core_count: u32) -> Option<SystemSummary> {
    let memory_total_kilobytes = meminfo_field(meminfo, "MemTotal:")?;
    let memory_available_kilobytes = meminfo_field(meminfo, "MemAvailable:")?;

    // Swap is genuinely optional: a machine may have none configured.
    let swap_total_kilobytes = meminfo_field(meminfo, "SwapTotal:").unwrap_or(0);
    let swap_free = meminfo_field(meminfo, "SwapFree:").unwrap_or(swap_total_kilobytes);

    // Cache and free are display-only breakdowns; a missing line reads as "none of this
    // kind" rather than aborting the whole summary the way a missing MemTotal/MemAvailable
    // does above.
    let memory_cached_kilobytes = meminfo_field(meminfo, "Cached:").unwrap_or(0);
    let memory_free_kilobytes = meminfo_field(meminfo, "MemFree:").unwrap_or(0);

    let mut load = [0.0f32; 3];
    for (slot, value) in load.iter_mut().zip(loadavg.split_whitespace()) {
        *slot = value.parse().unwrap_or(0.0);
    }

    // Field 4 is "nr_running/nr_threads" — the loop above only ever fills the 3-slot `load`
    // array, so this field is never touched by it and needs its own read.
    let nr_threads = loadavg
        .split_whitespace()
        .nth(3)
        .and_then(|field| field.split('/').nth(1))
        .and_then(|value| value.parse().ok());

    Some(SystemSummary {
        memory_total_kilobytes,
        memory_available_kilobytes,
        swap_total_kilobytes,
        swap_used_kilobytes: swap_total_kilobytes.saturating_sub(swap_free),
        memory_cached_kilobytes,
        memory_free_kilobytes,
        load_average: load,
        core_count: core_count.max(1),
        nr_threads,
    })
}

fn meminfo_field(meminfo: &str, prefix: &str) -> Option<u64> {
    meminfo
        .lines()
        .find_map(|line| line.strip_prefix(prefix))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

/// How many processes are running, and which one is using the most memory right now.
///
/// A Home-page figure, deliberately built on [`ProcSource`] rather than the heavier
/// `processes.rs` grouping pipeline: it needs a pid count and one memory reading per process,
/// not resolved executables, cgroups, command lines or desktop icons.
///
/// Computing it still costs two file reads per process (see [`task_summary`]'s own doc
/// comment), so `src-tauri/src/vitals.rs` does not call it on every Home-dashboard poll —
/// [`cached_task_summary`] decouples how often this actually runs from the poll cadence, which
/// can be set as low as one second.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TaskSummary {
    pub process_count: u32,
    pub top_by_memory: Option<TopProcess>,
}

/// The single busiest process by memory, at the moment of the scan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TopProcess {
    pub name: String,
    pub memory_kilobytes: u64,
}

/// Walks every pid `source` reports and keeps the running maximum by memory.
///
/// A pid that vanishes mid-scan, or whose memory read is denied (`ProcSource::memory`
/// returning `None` — see its own doc comment), simply does not compete for `top_by_memory`;
/// it still counts toward `process_count`, since the pid itself was real.
///
/// Costs one `ProcSource::memory` call per pid — two file reads each on the real
/// implementation (`smaps_rollup` and `status`, neither short-circuiting the other) — plus a
/// `ProcSource::stat` call on each new running maximum, which is rare after the first few
/// pids. For a few hundred processes that is on the order of a thousand reads, which is why
/// callers on a fast poll cadence should go through [`cached_task_summary`] instead of calling
/// this directly on every tick.
#[must_use]
pub fn task_summary(source: &impl crate::source::ProcSource) -> TaskSummary {
    let pids = source.pids();
    let process_count = u32::try_from(pids.len()).unwrap_or(u32::MAX);

    let mut top_by_memory: Option<TopProcess> = None;
    for pid in pids {
        let Some(memory) = source.memory(pid) else {
            continue;
        };
        let is_new_max = top_by_memory
            .as_ref()
            .is_none_or(|current| memory.kilobytes > current.memory_kilobytes);
        if is_new_max {
            let name = source
                .stat(pid)
                .map(|stat| stat.comm)
                .unwrap_or_else(|| pid.to_string());
            top_by_memory = Some(TopProcess {
                name,
                memory_kilobytes: memory.kilobytes,
            });
        }
    }

    TaskSummary {
        process_count,
        top_by_memory,
    }
}

/// Serves `task_summary` from `cache` when the last computation is still younger than `ttl`,
/// and recomputes (refreshing `cache`) otherwise.
///
/// A pure function of its parameters — no `Mutex`, no wall-clock read of its own. The caller
/// owns both the clock (`now`) and the storage (`cache`), which is what lets a test prove the
/// TTL boundary exactly with a synthetic `Instant` rather than a real sleep. `src-tauri`'s
/// `vitals.rs` is the one real caller: it keeps `cache` behind its own `Mutex` on
/// `VitalsState` and supplies `Instant::now()` on every poll, so `task_summary`'s per-process
/// file reads (see its own doc comment) happen at most once per `ttl`, not once per poll —
/// decoupling the two is the whole point, since the poll cadence is a user preference that can
/// go as low as one second.
///
/// `saturating_duration_since` rather than plain subtraction: `now` is caller-supplied, and a
/// caller passing an `now` earlier than `cache`'s timestamp (a clock that does not monotonically
/// increase between calls should not happen with `Instant`, but nothing here assumes it) must
/// not panic — it is treated as "no time has passed", i.e. still fresh.
#[must_use]
pub fn cached_task_summary(
    source: &impl crate::source::ProcSource,
    cache: &mut Option<(Instant, TaskSummary)>,
    now: Instant,
    ttl: Duration,
) -> TaskSummary {
    if let Some((taken_at, summary)) = cache.as_ref() {
        if now.saturating_duration_since(*taken_at) < ttl {
            return summary.clone();
        }
    }
    let summary = task_summary(source);
    *cache = Some((now, summary.clone()));
    summary
}
