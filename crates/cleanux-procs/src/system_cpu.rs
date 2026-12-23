//! System-wide CPU load, from `/proc/stat`.
//!
//! Same rate problem as [`crate::cpu`], one level up: `/proc/stat`'s `cpu`/`cpuN` lines are
//! cumulative tick counters since boot, so "how busy is core 3 right now" only exists as a
//! difference between two readings. Unlike per-process CPU%, the aggregate ratio needs no
//! `ticks_per_second` or elapsed-time term at all — busy ticks over (busy + idle) ticks is
//! dimensionless on its own, since both sides advance at the same real-time rate between
//! the two samples.

use std::time::Instant;

/// One core's (or the aggregate line's) ticks at a moment, split into the two buckets that
/// matter for a load percentage.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct CoreTicks {
    /// `user + nice + system + irq + softirq + steal`.
    pub busy: u64,
    /// `idle + iowait`.
    pub idle: u64,
}

// A gap in CPU numbering must retain its position. This pair cannot be a valid
// reading because the parser requires the total to fit in u64.
const OFFLINE: CoreTicks = CoreTicks {
    busy: u64::MAX,
    idle: u64::MAX,
};

/// Index 0 holds the aggregate. Index N + 1 always identifies cpuN, even across hotplug.
#[derive(Debug, Default)]
pub struct SystemCpuSampler {
    previous: Vec<CoreTicks>,
    taken_at: Option<Instant>,
}

impl SystemCpuSampler {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Records a new reading and returns each entry's busy percentage since the previous
    /// one, in the same order as `current` (index 0 = aggregate).
    ///
    /// A core absent from the previous reading — including the very first call — reports
    /// `None`, the same "no data yet" honesty rule [`crate::cpu::CpuSampler`] follows.
    pub fn measure(&mut self, current: &[CoreTicks], now: Instant) -> Vec<Option<f32>> {
        let have_baseline = self.taken_at.is_some();

        let usage = current
            .iter()
            .enumerate()
            .map(|(index, sample)| {
                if !have_baseline {
                    return None;
                }
                percent_for(self.previous.get(index).copied(), *sample)
            })
            .collect();

        self.previous = current.to_vec();
        self.taken_at = Some(now);
        usage
    }

    /// True once a baseline exists, so the caller can tell "no data yet" from "idle".
    #[must_use]
    pub fn has_baseline(&self) -> bool {
        self.taken_at.is_some()
    }
}

fn percent_for(previous: Option<CoreTicks>, sample: CoreTicks) -> Option<f32> {
    let previous = previous?;
    if sample == OFFLINE || previous == OFFLINE {
        return None;
    }

    // Cumulative counters only rise; a fall (a counter reset, an unplugged core) means
    // something is wrong, so say nothing rather than wrap around into a nonsense figure.
    let busy = sample.busy.checked_sub(previous.busy)?;
    let idle = sample.idle.checked_sub(previous.idle)?;

    let total = busy.checked_add(idle)?;
    if total == 0 {
        return None;
    }

    // `busy` and `total` are tick deltas between two polls a few seconds apart — nowhere
    // near the 2^24 mantissa limit where an f32 cast would lose meaningful precision.
    #[allow(clippy::cast_precision_loss)]
    let percent = (busy as f32 / total as f32) * 100.0;
    Some(percent.clamp(0.0, 100.0))
}

/// Parses every `cpu`/`cpuN` line of `/proc/stat` into [`CoreTicks`], aggregate first.
///
/// Fields are `user nice system idle iowait irq softirq steal [guest guest_nice]` in that
/// order (`proc(5)`); `guest`/`guest_nice` are already counted inside `user`/`nice` by the
/// kernel and are not added again here.
#[must_use]
pub fn parse_stat_lines(proc_stat: &str) -> Vec<CoreTicks> {
    let mut result = vec![OFFLINE];
    for line in proc_stat.lines() {
        let Some(rest) = line.strip_prefix("cpu") else {
            continue;
        };
        let Some((id, counters)) = rest.split_once(char::is_whitespace) else {
            continue;
        };
        let index = if id.is_empty() {
            0
        } else {
            // Bound the allocation even for corrupt input containing a huge core ID.
            let Ok(core) = id.parse::<u16>() else {
                continue;
            };
            usize::from(core) + 1
        };
        if let Some(ticks) = parse_core_ticks(counters) {
            if index >= result.len() {
                result.resize(index + 1, OFFLINE);
            }
            result[index] = ticks;
        }
    }

    if result[0] == OFFLINE {
        return Vec::new();
    }
    result
}

/// Averages the CPU's current clock speed into a single headline figure, in GHz.
///
/// `scaling_cur_freq_khz` — one reading per core from
/// `/sys/devices/system/cpu/cpu*/cpufreq/scaling_cur_freq` — is preferred when any core
/// reported one: `cpufreq` reflects the frequency the kernel is actually running the core at
/// right now, including turbo boost and power-saving throttling. `cpuinfo` (the raw text of
/// `/proc/cpuinfo`) is the fallback for the (increasingly rare, but real — some virtualized
/// and older-kernel environments) case where no `cpufreq` sysfs entries exist: `proc(5)`'s
/// "cpu MHz" field is a coarser, sometimes stale figure, but still a genuine reading rather
/// than a guess. `None` when neither source yields a single usable number, so the caller can
/// hide the figure rather than print a fabricated one.
#[must_use]
pub fn cpu_frequency_ghz(scaling_cur_freq_khz: &[u64], cpuinfo: &str) -> Option<f32> {
    if !scaling_cur_freq_khz.is_empty() {
        let sum: u64 = scaling_cur_freq_khz.iter().sum();
        #[allow(clippy::cast_precision_loss)]
        let average_khz = sum as f64 / scaling_cur_freq_khz.len() as f64;
        return Some((average_khz / 1_000_000.0) as f32);
    }

    let readings: Vec<f64> = cpuinfo
        .lines()
        .filter_map(|line| line.strip_prefix("cpu MHz"))
        .filter_map(|rest| rest.split(':').nth(1))
        .filter_map(|value| value.trim().parse::<f64>().ok())
        .collect();

    if readings.is_empty() {
        return None;
    }

    let average_mhz = readings.iter().sum::<f64>() / readings.len() as f64;
    #[allow(clippy::cast_possible_truncation)]
    Some((average_mhz / 1_000.0) as f32)
}

/// The processor's marketing name, straight from `/proc/cpuinfo`'s `"model name"` field.
///
/// Every core reports the same string on real hardware, so the first match is enough — no
/// need to read past it or to reconcile disagreeing cores. `None` when the field is entirely
/// absent, which happens on some virtualized/ARM environments that expose CPU identity
/// differently; the caller hides the figure rather than showing a blank or fabricated name.
#[must_use]
pub fn cpu_model_name(cpuinfo: &str) -> Option<String> {
    let name = cpuinfo
        .lines()
        .find_map(|line| line.strip_prefix("model name"))?
        .split(':')
        .nth(1)?
        .trim();

    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

fn parse_core_ticks(counters: &str) -> Option<CoreTicks> {
    // Older kernels omit trailing fields. A malformed field must never shift the
    // positions of the following counters (in particular, idle and iowait).
    let mut fields = [0_u64; 8];
    let mut tokens = counters.split_whitespace();
    for (index, field) in fields.iter_mut().enumerate() {
        match tokens.next() {
            Some(value) => *field = value.parse().ok()?,
            None if index < 4 => return None,
            None => break,
        }
    }
    let [user, nice, system, idle, iowait, irq, softirq, steal] = fields;
    let busy = [user, nice, system, irq, softirq, steal]
        .into_iter()
        .try_fold(0_u64, u64::checked_add)?;
    let idle = idle.checked_add(iowait)?;
    busy.checked_add(idle)?;
    Some(CoreTicks { busy, idle })
}
