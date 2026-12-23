//! The command behind the Home dashboard's live vitals: CPU, memory, temperature, network
//! and disk throughput, gathered into one [`SystemVitals`] snapshot per poll.
//!
//! Every rate here — CPU%, network, disk I/O — only exists as a difference between two
//! readings, so [`VitalsState`] holds the previous one for each, the same way
//! [`crate::processes::ProcessState`] and [`crate::network::NetworkState`] already carry
//! their own samplers between calls.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cleanux_disk::{parse_diskstats, DiskIoSampler, DiskRate};
use cleanux_net::{
    classify_iface, parse_net_dev, primary_interface, IfaceKind, NetDevSampler, NetRate,
};
use cleanux_procs::{
    cached_task_summary, cpu_frequency_ghz, cpu_model_name, highest_cpu_zone, parse_stat_lines,
    parse_summary, readable_zones, ProcfsSource, SystemCpuSampler, SystemSummary, TaskSummary,
};
use serde::Serialize;
use tauri::State;

use crate::blocking::try_blocking;
use crate::helper;

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// How long a `task_summary` reading is served from cache before [`vitals`] recomputes it.
///
/// Deliberately a fixed constant, **not** derived from `Preferences.vitals_poll_ms`: the whole
/// point of caching is that a user who turns the poll interval down to its 1-second minimum —
/// exactly the setting that would otherwise multiply `task_summary`'s per-process file reads by
/// five — still only pays that cost once every five real seconds. Coupling the two would defeat
/// the fix for the one setting most likely to need it.
const TASK_SUMMARY_CACHE_TTL: Duration = Duration::from_secs(5);

/// State that has to survive between calls: every rate here is a delta, and the previous
/// reading has to come from somewhere. `task_summary_cache` is not a delta, but the same
/// principle applies — what it holds must outlive a single call to be useful.
pub struct VitalsState {
    cpu_sampler: Mutex<SystemCpuSampler>,
    net_sampler: Mutex<NetDevSampler>,
    disk_sampler: Mutex<DiskIoSampler>,
    /// See [`cached_task_summary`] and [`TASK_SUMMARY_CACHE_TTL`].
    task_summary_cache: Mutex<Option<(Instant, TaskSummary)>>,
}

impl VitalsState {
    pub fn new() -> Self {
        Self {
            cpu_sampler: Mutex::new(SystemCpuSampler::new()),
            net_sampler: Mutex::new(NetDevSampler::new()),
            disk_sampler: Mutex::new(DiskIoSampler::new()),
            task_summary_cache: Mutex::new(None),
        }
    }
}

impl Default for VitalsState {
    fn default() -> Self {
        Self::new()
    }
}

/// One thermal zone worth showing: a label, a temperature, and — when the kernel exposes one —
/// the ceiling a bar can be drawn against.
#[derive(Debug, Serialize)]
pub struct Temperature {
    pub label: String,
    pub celsius: f32,
    /// The lowest `passive` or `critical` trip point for this zone, in millidegrees Celsius.
    /// `None` when the zone has neither — a VM's synthetic zone, or hardware that exposes a
    /// reading with no documented limit — in which case the UI draws the figure with no bar
    /// rather than invent a ceiling that was never measured.
    pub ceiling_millicelsius: Option<i32>,
}

/// What kind of link the network card's `.header-aside` names, mirrored 1:1 into a
/// serializable copy of [`cleanux_net::IfaceKind`] — that enum carries no `Serialize` of its
/// own, since every other consumer of the crate only ever reads it in-process.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum IfaceKindWire {
    Wifi,
    Ethernet,
    Other,
}

impl From<IfaceKind> for IfaceKindWire {
    fn from(kind: IfaceKind) -> Self {
        match kind {
            IfaceKind::Wifi => IfaceKindWire::Wifi,
            IfaceKind::Ethernet => IfaceKindWire::Ethernet,
            IfaceKind::Other => IfaceKindWire::Other,
        }
    }
}

/// The interface the Home Network card's `.header-aside` names, next to the summed
/// [`NetRate`] — see [`primary_interface`] for how "the" interface is picked.
#[derive(Debug, Serialize)]
pub struct NetworkInterfaceInfo {
    pub name: String,
    pub kind: IfaceKindWire,
}

/// One poll's worth of system-wide vitals for the Home dashboard.
#[derive(Debug, Serialize)]
pub struct SystemVitals {
    pub summary: SystemSummary,
    /// `None` on the first poll, and whenever `/proc/stat` had nothing to read.
    pub cpu_overall_percent: Option<f32>,
    /// Same order as the machine's cores; empty if `/proc/stat` had no per-core lines.
    pub cpu_per_core_percent: Vec<Option<f32>>,
    /// `None` when no thermal zone was readable at all — common on VMs.
    pub temperature: Option<Temperature>,
    /// Every zone that reported a number, the CPU package first so the first entry is the
    /// zone `temperature` names. Empty on a machine with no thermal driver.
    pub temperatures: Vec<Temperature>,
    pub network: Option<NetRate>,
    pub disk_io: Option<DiskRate>,
    /// `None` when neither `cpufreq` sysfs nor `/proc/cpuinfo` yielded a usable reading —
    /// some virtualized environments expose neither.
    pub cpu_frequency_ghz: Option<f32>,
    /// The processor's marketing name, for the CPU card's `.header-aside`. `None` on the
    /// (rare, but real) machines whose `/proc/cpuinfo` has no `"model name"` field.
    pub cpu_model_name: Option<String>,
    /// Process count and the single busiest process by memory, for the CPU telemetry strip
    /// and the Memory card's de-boxed "Top process" row. Cached: can lag the rest of this
    /// snapshot by up to [`TASK_SUMMARY_CACHE_TTL`] — see [`cached_task_summary`].
    pub task_summary: TaskSummary,
    /// The busiest network interface right now, for the Network card's `.header-aside`.
    /// `None` before any interface has moved a byte and the machine has no history either —
    /// see [`primary_interface`]'s fallback rule for when this can still be `Some` at 0 B/s.
    pub network_interface: Option<NetworkInterfaceInfo>,
    /// False on the first poll, when none of the rates above can exist yet.
    pub has_baseline: bool,
}

/// Reads `/proc/stat`, `/proc/meminfo`, `/proc/loadavg`, `/proc/net/dev`, `/proc/diskstats`
/// and every `/sys/class/thermal/thermal_zone*/` directory, and measures every rate against
/// the previous poll.
///
/// # Errors
///
/// Fails only when `/proc/meminfo` cannot be read or parsed — the one figure this snapshot
/// cannot do without. Every other reading degrades to `None`/empty rather than failing the
/// whole poll, since a missing `/proc/net/dev` or thermal zone is common (containers, VMs)
/// and should not blank out the memory and CPU figures that are still available.
/// Async because it reads five files under `/proc` and `/sys`, once a second, for as long as the
/// dashboard is open. Cheap reads — but a poll on the thread that draws the window is a stutter
/// with a schedule.
#[tauri::command]
pub async fn system_vitals(state: State<'_, Arc<VitalsState>>) -> Result<SystemVitals, String> {
    let state = Arc::clone(&state);

    try_blocking(move || vitals(&state)).await
}

/// The body of [`system_vitals`], with the state as a parameter so the work can move onto a
/// thread that is allowed to block.
fn vitals(state: &VitalsState) -> Result<SystemVitals, String> {
    let now = Instant::now();

    let meminfo = std::fs::read_to_string("/proc/meminfo").map_err(|_| "meminfo unavailable")?;
    let loadavg = std::fs::read_to_string("/proc/loadavg").unwrap_or_default();
    let summary = parse_summary(&meminfo, &loadavg, core_count())
        .ok_or("could not read the system summary")?;

    let proc_stat = std::fs::read_to_string("/proc/stat").unwrap_or_default();
    let core_ticks = parse_stat_lines(&proc_stat);

    let (had_baseline, cpu_usage) = {
        let mut guard = state
            .cpu_sampler
            .lock()
            .map_err(|_| "the CPU sampler is unavailable")?;
        let had_baseline = guard.has_baseline();
        (had_baseline, guard.measure(&core_ticks, now))
    };

    let cpu_overall_percent = cpu_usage.first().copied().flatten();
    let cpu_per_core_percent = cpu_usage.into_iter().skip(1).collect();

    let net_dev = std::fs::read_to_string("/proc/net/dev").unwrap_or_default();
    let current_interfaces = parse_net_dev(&net_dev);
    let (network, network_interface) = {
        let mut guard = state
            .net_sampler
            .lock()
            .map_err(|_| "the network sampler is unavailable")?;
        // `previous()` must be read before `measure` — see its own doc comment: `measure`
        // overwrites it with `current_interfaces` as its very next step.
        let previous_interfaces = guard.previous().clone();
        let rate = guard.measure(&current_interfaces, now);
        let interface = primary_interface(&current_interfaces, &previous_interfaces).map(|name| {
            let kind = classify_iface(&name, std::path::Path::new("/sys/class/net")).into();
            NetworkInterfaceInfo { name, kind }
        });
        (rate, interface)
    };

    let diskstats = std::fs::read_to_string("/proc/diskstats").unwrap_or_default();
    let disk_io = {
        let mut guard = state
            .disk_sampler
            .lock()
            .map_err(|_| "the disk sampler is unavailable")?;
        guard.measure(&parse_diskstats(&diskstats), now)
    };

    let zones = read_zones(std::path::Path::new("/sys/class/thermal"));

    let scaling_cur_freq_khz =
        read_scaling_cur_freq_khz(std::path::Path::new("/sys/devices/system/cpu"));
    let cpuinfo = std::fs::read_to_string("/proc/cpuinfo").unwrap_or_default();

    // `task_summary` itself costs roughly two file reads per process (see its own doc
    // comment) — too much to redo on every poll of a dashboard that can be configured down to
    // a 1-second cadence. `cached_task_summary` serves the last reading until it is more than
    // `TASK_SUMMARY_CACHE_TTL` old, so this line runs the real scan at most once per five real
    // seconds regardless of how often `vitals()` itself is called.
    let tasks = {
        let mut guard = state
            .task_summary_cache
            .lock()
            .map_err(|_| "the task summary cache is unavailable")?;
        cached_task_summary(
            &ProcfsSource::default(),
            &mut guard,
            now,
            TASK_SUMMARY_CACHE_TTL,
        )
    };

    Ok(SystemVitals {
        summary,
        cpu_overall_percent,
        cpu_per_core_percent,
        temperature: highest_cpu_zone(&zones).map(|(label, celsius, ceiling_millicelsius)| {
            Temperature {
                label,
                celsius,
                ceiling_millicelsius,
            }
        }),
        temperatures: readable_zones(&zones)
            .into_iter()
            .map(|(label, celsius, ceiling_millicelsius)| Temperature {
                label,
                celsius,
                ceiling_millicelsius,
            })
            .collect(),
        network,
        disk_io,
        cpu_frequency_ghz: cpu_frequency_ghz(&scaling_cur_freq_khz, &cpuinfo),
        cpu_model_name: cpu_model_name(&cpuinfo),
        task_summary: tasks,
        network_interface,
        has_baseline: had_baseline,
    })
}

/// Reads every `cpuN/cpufreq/scaling_cur_freq` under `root` (normally
/// `/sys/devices/system/cpu`), in kHz — the kernel's own record of the frequency it is
/// currently running each core at, including turbo boost and power-saving throttling.
///
/// An unreadable directory, or a `cpuN` entry with no `cpufreq` support (some VMs, some
/// governors), yields an empty vector rather than a fabricated reading — [`cpu_frequency_ghz`]
/// falls back to `/proc/cpuinfo` in that case.
fn read_scaling_cur_freq_khz(root: &std::path::Path) -> Vec<u64> {
    let Ok(dir) = std::fs::read_dir(root) else {
        return Vec::new();
    };

    dir.flatten()
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            name.strip_prefix("cpu")
                .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit()))
        })
        .filter_map(|entry| {
            std::fs::read_to_string(entry.path().join("cpufreq/scaling_cur_freq")).ok()
        })
        .filter_map(|contents| contents.trim().parse::<u64>().ok())
        .collect()
}

/// Reads every `thermal_zone*/` under `root` into the `(type, temp, ceiling)` triples both
/// [`highest_cpu_zone`] and [`readable_zones`] consume.
///
/// The directory is walked **once** and sorted by the number in `thermal_zoneN`, not by the
/// order `read_dir` happened to return: the card shows these zones side by side, and a row of
/// temperatures that reorders itself between polls is unreadable. `zone10` sorting after
/// `zone9` is why the suffix is compared as a number rather than as text.
///
/// An unreadable directory yields an empty vector — common on VMs and containers, which often
/// have no thermal driver loaded — never a fabricated temperature.
pub fn read_zones(root: &std::path::Path) -> Vec<(String, String, Option<i32>)> {
    let Ok(dir) = std::fs::read_dir(root) else {
        return Vec::new();
    };

    let mut zones: Vec<(u64, String, String, Option<i32>)> = Vec::new();

    for entry in dir.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let Some(index) = name.strip_prefix("thermal_zone") else {
            continue;
        };
        // A directory named `thermal_zonefoo` is not one the kernel made. Sorting it last is
        // enough; dropping it would be a guess about a tree this code did not create.
        let index = index.parse::<u64>().unwrap_or(u64::MAX);

        let path = entry.path();
        let Ok(zone_type) = std::fs::read_to_string(path.join("type")) else {
            continue;
        };
        let Ok(temp) = std::fs::read_to_string(path.join("temp")) else {
            continue;
        };
        let ceiling = read_ceiling(&path);
        zones.push((index, zone_type, temp, ceiling));
    }

    zones.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    zones
        .into_iter()
        .map(|(_, zone_type, temp, ceiling)| (zone_type, temp, ceiling))
        .collect()
}

/// The lowest `passive` or `critical` trip point under one `thermal_zoneN/` directory, in
/// millidegrees Celsius — the ceiling a bar for that zone can be drawn against.
///
/// Trip points are numbered `trip_point_0_type`/`trip_point_0_temp`,
/// `trip_point_1_type`/`trip_point_1_temp`, and so on, with no guarantee of how many exist or
/// in what order the kernel lists them — a zone can expose `active`, `active1`, `hot`,
/// `passive` and `critical` in any mix. Only `passive` (thermal throttling begins) and
/// `critical` (the kernel is about to act) describe an actual ceiling; `hot` and the numbered
/// `active` points are fan-curve steps, not limits, and are ignored. The **lowest** of the
/// qualifying points is taken because throttling starting is the more useful ceiling to draw a
/// bar against than the point where the kernel shuts the machine down.
///
/// Returns `None` when the zone has no `passive` or `critical` trip point, when none of its
/// trip files parse, or when the directory has no trip points at all — a VM's synthetic zone,
/// most commonly. Never a fabricated ceiling.
fn read_ceiling(zone_dir: &std::path::Path) -> Option<i32> {
    let mut lowest: Option<i32> = None;

    for index in 0.. {
        let type_path = zone_dir.join(format!("trip_point_{index}_type"));
        let Ok(trip_type) = std::fs::read_to_string(&type_path) else {
            break;
        };

        let trip_type = trip_type.trim();
        if trip_type == "passive" || trip_type == "critical" {
            let temp_path = zone_dir.join(format!("trip_point_{index}_temp"));
            if let Ok(temp) = std::fs::read_to_string(&temp_path) {
                if let Ok(millidegrees) = temp.trim().parse::<i32>() {
                    lowest = Some(lowest.map_or(millidegrees, |current| current.min(millidegrees)));
                }
            }
        }
    }

    lowest
}

/// Drops the kernel's reclaimable page cache — the Home dashboard's "RAM Page Cache" card.
///
/// Goes through the helper and raises a polkit prompt: only root can write to
/// `/proc/sys/vm/drop_caches`. This reclaims **page cache only**, never dentries or inodes —
/// see [`cleanux_protocol::DROP_CACHES_PATH`]'s own doc for why that distinction is the whole
/// point. Async because the helper call waits for the polkit dialog.
#[tauri::command]
pub async fn drop_page_cache() -> Result<String, String> {
    try_blocking(|| helper::drop_page_cache_via_helper(HELPER_PATH)).await
}

fn core_count() -> u32 {
    // SAFETY: sysconf with a valid name has no preconditions.
    let count = unsafe { libc::sysconf(libc::_SC_NPROCESSORS_ONLN) };
    if count > 0 {
        // Checked positive above, and a core count in the billions is not a real machine —
        // safe on both counts this cast is warned about.
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        let cores = count as u32;
        cores
    } else {
        1
    }
}
