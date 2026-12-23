//! The commands the UI calls to list, measure and terminate processes.
//!
//! This module runs **unprivileged**, like the rest of the app. Terminating a process the
//! user owns needs no elevation and is done here directly. Anything else is handed to the
//! privileged helper through polkit — see [`crate::helper`].

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use cleanux_concurrency::with_timeout;
use cleanux_procs::cpu::{parse_boot_time, start_time_to_epoch_seconds};
use cleanux_procs::icons::{to_data_uri, IconSearchPath};
use cleanux_procs::{
    desktop_directories, group_processes_with_cpu, resolve_icon, AppGroup, CpuSample, CpuSampler,
    DesktopIndex, ProcSource, ProcfsSource, SystemSummary,
};
use serde::Serialize;
use tauri::State;

use crate::blocking::try_blocking;
use crate::helper;

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// State that has to survive between calls.
///
/// CPU usage is a rate, so it only exists as a difference between two readings — the
/// sampler holds the previous one. The icon cache exists because resolving an icon walks
/// several theme directories and reads a file, which is wasteful to repeat every few
/// seconds for a list that rarely changes.
pub struct ProcessState {
    sampler: Mutex<CpuSampler>,
    icon_cache: Mutex<HashMap<String, Option<String>>>,
    desktop_index: Mutex<DesktopIndex>,
    /// Read once at start-up. It used to be read on every listing, which spawned a
    /// `gsettings` process every few seconds for an answer that changes when somebody opens
    /// the appearance settings — and a slow `dconf` would have stalled the whole list. The
    /// cost of caching it is that changing the theme takes effect at the next start.
    icon_theme: Option<String>,
    boot_time_epoch: u64,
    ticks_per_second: u64,
}

impl ProcessState {
    pub fn new() -> Self {
        let ticks_per_second = clock_ticks_per_second();
        let core_count = core_count();

        let boot_time_epoch = std::fs::read_to_string("/proc/stat")
            .ok()
            .and_then(|stat| parse_boot_time(&stat))
            .unwrap_or(0);

        Self {
            sampler: Mutex::new(CpuSampler::new(ticks_per_second, u64::from(core_count))),
            icon_cache: Mutex::new(HashMap::new()),
            desktop_index: Mutex::new(DesktopIndex::from_dirs(&desktop_directories(
                &home_directory(),
            ))),
            icon_theme: current_icon_theme(),
            boot_time_epoch,
            ticks_per_second,
        }
    }
}

impl Default for ProcessState {
    fn default() -> Self {
        Self::new()
    }
}

impl ProcessState {
    /// Resolves one `Icon=` name to an inline image, memoising misses as well as hits.
    ///
    /// A negative result is worth caching precisely because it is the expensive one: a name no
    /// installed theme has costs a walk of every theme directory before it can be called a
    /// miss, and repeating that walk on every refresh is the cost this cache exists to stop.
    ///
    /// Shared with the Startup tab from Phase 19E onwards. An autostart entry and a running
    /// application very often name the same icon — the same `.desktop` file is frequently
    /// behind both — so a second lookup table would have paid twice for one answer.
    pub(crate) fn icon_data_uri(&self, name: &str) -> Option<String> {
        let mut cache = self.icon_cache.lock().ok()?;

        cache
            .entry(name.to_string())
            .or_insert_with(|| {
                let search = IconSearchPath::system(&home_directory(), self.icon_theme.clone());
                resolve_icon(name, &search).as_deref().and_then(to_data_uri)
            })
            .clone()
    }

    /// Resolves a snap's icon the same way process grouping already does — via its
    /// `<name>_<name>`-shaped `.desktop` entry — then through the shared icon cache. `None`
    /// when the snap ships no discoverable icon, or none is installed under that name.
    ///
    /// Shared with the unified uninstaller (Phase 33): a snap's listing carries no icon name
    /// of its own, so this is the only way it gets one at all.
    pub(crate) fn icon_for_snap(&self, name: &str) -> Option<String> {
        let icon_name = {
            let index = self.desktop_index.lock().ok()?;
            index.by_snap(name)?.icon.clone()
        }?;
        self.icon_data_uri(&icon_name)
    }

    /// Resolves an application's icon by `.desktop` id — a Flatpak app id doubles as its
    /// desktop id — then through the shared icon cache.
    ///
    /// Shared with the unified uninstaller (Phase 33), for the same reason as
    /// [`icon_for_snap`](Self::icon_for_snap): a Flatpak listing carries no icon name of its
    /// own.
    pub(crate) fn icon_for_desktop_id(&self, id: &str) -> Option<String> {
        let icon_name = {
            let index = self.desktop_index.lock().ok()?;
            index.by_id(id)?.icon.clone()
        }?;
        self.icon_data_uri(&icon_name)
    }
}

/// The application list, plus the facts the UI needs to explain itself.
#[derive(Debug, Serialize)]
pub struct ProcessListing {
    pub groups: Vec<AppGroup>,
    /// The uid the app is running as, so the UI can tell which processes will need
    /// authentication before they can be terminated.
    pub current_uid: u32,
    /// True when at least one group's memory total had to fall back to RSS. The UI says so
    /// rather than presenting an over-estimate as exact.
    pub has_inexact_memory: bool,
    /// False on the first listing after start-up, when no CPU figures exist yet. The UI
    /// shows a dash instead of a misleading 0%.
    pub has_cpu_baseline: bool,
    /// Seconds since the epoch when the machine booted, so the frontend can turn each
    /// group's start ticks into "running for 3h 12m".
    pub boot_time_epoch: u64,
    pub ticks_per_second: u64,
    pub system: Option<SystemSummary>,
}

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

/// Reads `/proc`, groups it into applications, and measures CPU against the previous call.
///
/// Async because it stats every process on the machine and may resolve icons from the session's
/// theme directories. The Applications tab polls this, so on the main thread it would stutter the
/// window on a timer rather than once.
#[tauri::command]
pub async fn list_applications(
    state: State<'_, Arc<ProcessState>>,
) -> Result<ProcessListing, String> {
    let state = Arc::clone(&state);

    try_blocking(move || listing(&state)).await
}

/// The body of [`list_applications`], with the state as a parameter rather than reached through
/// `tauri::State` — the same shape [`crate::disk::last_disk_scan`] uses, and what lets the work
/// move onto a thread that is allowed to block.
fn listing(state: &ProcessState) -> Result<ProcessListing, String> {
    let source = ProcfsSource::default();
    let processes = source.snapshot();

    // Measure CPU before grouping: the sampler works in pids, the groups do not.
    let samples: HashMap<i32, CpuSample> = processes
        .iter()
        .map(|p| {
            (
                p.pid,
                CpuSample {
                    ticks: p.cpu_ticks,
                    start_time: p.start_time,
                },
            )
        })
        .collect();

    let (usage, has_cpu_baseline) = {
        let mut guard = state
            .sampler
            .lock()
            .map_err(|_| "cpu sampler unavailable")?;
        let had_baseline = guard.has_baseline();
        let usage = guard.measure(samples, Instant::now());
        (usage, had_baseline)
    };

    let mut groups = {
        let index = state
            .desktop_index
            .lock()
            .map_err(|_| "desktop index unavailable")?;
        group_processes_with_cpu(&processes, &index, &usage)
    };

    attach_icons(state, &mut groups);

    let has_inexact_memory = has_inexact_memory(&groups);

    Ok(ProcessListing {
        groups,
        current_uid: current_uid(),
        has_inexact_memory,
        has_cpu_baseline,
        boot_time_epoch: state.boot_time_epoch,
        ticks_per_second: state.ticks_per_second,
        system: read_system_summary(),
    })
}

/// True when at least one group's memory total had to fall back to RSS — pulled out of
/// `listing` as a pure aggregation over already-computed groups, so it can be tested against
/// fixture `AppGroup`s without a real `/proc` scan.
fn has_inexact_memory(groups: &[AppGroup]) -> bool {
    groups.iter().any(|g| !g.memory_exact)
}

/// Resolves each group's icon name to an inline image through the shared cache.
fn attach_icons(state: &ProcessState, groups: &mut [AppGroup]) {
    for group in groups.iter_mut() {
        let Some(name) = group.icon.clone() else {
            continue;
        };

        group.icon_data_uri = state.icon_data_uri(&name);
    }
}

/// How long [`current_icon_theme`] waits for `gsettings` before giving up. Generous for a
/// local IPC call to a running session bus, short enough that a hung dconf no longer holds
/// up app startup.
const GSETTINGS_TIMEOUT: Duration = Duration::from_millis(500);

/// By full path, like every other program CLeanux runs: a `gsettings` placed earlier in `PATH`
/// is never picked up. Where it is missing, icons come from the default theme.
const GSETTINGS_BINARY: &str = "/usr/bin/gsettings";

/// The desktop's configured icon theme, so icons match the rest of the session.
///
/// Called once, from [`ProcessState::new`]: it spawns a process, and the listing it feeds is
/// polled every few seconds. Bounded by [`GSETTINGS_TIMEOUT`] — a hung dconf must not hang
/// the app's startup; a timeout is treated exactly like the spawn/IO failure already handled
/// by `.ok()?`, leaving the icon theme absent rather than blocking on it.
fn current_icon_theme() -> Option<String> {
    let output = with_timeout(GSETTINGS_TIMEOUT, || {
        std::process::Command::new(GSETTINGS_BINARY)
            .args(["get", "org.gnome.desktop.interface", "icon-theme"])
            .env("LC_ALL", "C")
            .output()
    })?
    .ok()?;

    parse_icon_theme_output(&output.stdout)
}

/// `gsettings get` prints the value quoted (`'Yaru'`) and newline-terminated. Pulled out of
/// [`current_icon_theme`] as a pure function over the captured bytes, so the quote-stripping
/// and empty-value fallback can be tested without spawning the real binary.
fn parse_icon_theme_output(stdout: &[u8]) -> Option<String> {
    let value = String::from_utf8(stdout.to_vec()).ok()?;
    let trimmed = value
        .trim()
        .trim_matches('\'')
        .trim_matches('"')
        .to_string();
    (!trimmed.is_empty()).then_some(trimmed)
}

fn read_system_summary() -> Option<SystemSummary> {
    let meminfo = std::fs::read_to_string("/proc/meminfo").ok()?;
    // A missing loadavg degrades to "no load figures" rather than failing the whole summary
    // — memory is the half of this reading nothing else on the card can show.
    let loadavg = std::fs::read_to_string("/proc/loadavg").unwrap_or_default();
    build_system_summary(&meminfo, &loadavg)
}

/// The aggregation half of [`read_system_summary`], as a pure function over the two files'
/// contents so the loadavg-missing-means-empty-string fallback can be tested without real
/// `/proc` files. `parse_summary` itself already has its own fixture-driven tests in
/// `cleanux-procs`; this only covers the degradation `read_system_summary` adds on top.
fn build_system_summary(meminfo: &str, loadavg: &str) -> Option<SystemSummary> {
    cleanux_procs::parse_summary(meminfo, loadavg, core_count())
}

/// Turns a group's start ticks into seconds since the epoch, for the UI's "running for".
///
/// **Deliberately not async** (see `tests/phase-20/no_blocking_commands.rs`): two integer
/// divisions over values read once at start-up. There is no file, socket or process here to wait
/// for, so moving it to another thread would cost more than the work itself.
#[tauri::command]
pub fn started_at_epoch(state: State<'_, Arc<ProcessState>>, start_ticks: u64) -> u64 {
    start_time_to_epoch_seconds(start_ticks, state.boot_time_epoch, state.ticks_per_second)
}

/// Sends a termination signal to one process.
///
/// `start_time` comes from the listing the user was looking at. It travels all the way
/// down to the kill so that a pid recycled in the meantime cannot be signalled by mistake —
/// the same guard applies whether the kill happens here or in the helper.
/// Async because the helper branch waits for the polkit dialog before anything is signalled.
#[tauri::command]
pub async fn terminate_process(
    pid: i32,
    start_time: u64,
    owner_uid: u32,
    force: bool,
) -> Result<String, String> {
    if pid < cleanux_protocol::MIN_TERMINABLE_PID {
        return Err(format!("refusing to signal pid {pid}"));
    }

    let signal = if force {
        cleanux_protocol::Signal::Kill
    } else {
        cleanux_protocol::Signal::Term
    };

    try_blocking(move || {
        if owner_uid == current_uid() {
            terminate_own_process(pid, start_time, signal)
        } else {
            // Someone else's process: this is what the privileged helper exists for.
            helper::terminate_via_helper(HELPER_PATH, pid, start_time, signal)
        }
    })
    .await
}

/// Terminates a process belonging to the current user, without any elevation.
///
/// Mirrors the privileged helper's own `terminate` (`crates/cleanux-helper/src/main.rs`)
/// pid-reuse guard exactly, because a `kill(pid, ...)` here is exposed to precisely the same
/// race the helper was built to close: the pid this function was handed can be recycled between
/// the moment the frontend read the process list and the moment this runs. Opening a `pidfd`
/// first pins the identity of whatever currently holds `pid`; re-reading the start time and
/// comparing it with what the caller saw confirms it is still the right process; signalling
/// *through the pidfd* rather than by number again means that even if the pid is recycled
/// between the check and the signal, delivery still targets the process the fd was opened
/// against, never whatever now holds that number. There is deliberately no `kill(2)` fallback
/// for a kernel too old to have `pidfd_send_signal` (Linux < 5.1): falling back would silently
/// reopen the exact race this closes, and the privileged path this mirrors has never had one.
fn terminate_own_process(
    pid: i32,
    expected_start_time: u64,
    signal: cleanux_protocol::Signal,
) -> Result<String, String> {
    let pidfd = pidfd_open(pid).map_err(|_| format!("process {pid} no longer exists"))?;

    let actual = read_start_time(pid).ok_or_else(|| format!("process {pid} no longer exists"))?;

    // The same pid reuse guard the helper applies. A process the user owns is no less
    // capable of having exited and had its pid recycled while the confirmation dialog was
    // on screen.
    if actual != expected_start_time {
        return Err(format!(
            "pid {pid} has been reused since the list was read; nothing was terminated"
        ));
    }

    pidfd_send_signal(&pidfd, signal.number())
        .map(|()| format!("Signal sent to process {pid}"))
        .map_err(|e| format!("could not signal process {pid}: {e}"))
}

/// Opens a stable handle to whatever process currently holds `pid`.
///
/// Ported from the privileged helper's own `pidfd_open`: a `pidfd` refers to the process
/// itself, not to the number, so it stays valid (or reports the process gone) regardless of
/// what the kernel does with `pid` afterwards — which is what makes the signal in
/// [`pidfd_send_signal`] immune to pid reuse.
fn pidfd_open(pid: i32) -> std::io::Result<std::os::fd::OwnedFd> {
    // SAFETY: pidfd_open has no memory-safety preconditions — it takes a pid and flags (0, the
    // only defined value today) and returns either a valid fd or -1/errno. The pid was already
    // checked to be at least `cleanux_protocol::MIN_TERMINABLE_PID` by `terminate_process`.
    let fd = unsafe { libc::syscall(libc::SYS_pidfd_open, pid, 0) };

    if fd < 0 {
        return Err(std::io::Error::last_os_error());
    }

    // SAFETY: fd is a valid, open, otherwise-unowned file descriptor returned by the
    // pidfd_open syscall above, which this function exclusively owns from this point on —
    // exactly OwnedFd::from_raw_fd's precondition. Wrapping it here means it closes via Drop on
    // every return path, including the early returns in `terminate_own_process`.
    Ok(unsafe { <std::os::fd::OwnedFd as std::os::fd::FromRawFd>::from_raw_fd(fd as i32) })
}

/// Sends `signal` to the process referenced by `pidfd`, not to a pid number.
///
/// Ported from the privileged helper's own `pidfd_send_signal`.
fn pidfd_send_signal(pidfd: &std::os::fd::OwnedFd, signal: i32) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;

    // SAFETY: pidfd_send_signal has no memory-safety preconditions of its own; the `info`
    // argument is documented to accept NULL (equivalent to a plain kill-style signal with no
    // extra siginfo), and `flags` must currently be 0. `pidfd` is a valid, open descriptor for
    // the lifetime of this call since it is borrowed from an OwnedFd the caller holds.
    let result = unsafe {
        libc::syscall(
            libc::SYS_pidfd_send_signal,
            pidfd.as_raw_fd(),
            signal,
            std::ptr::null_mut::<libc::siginfo_t>(),
            0,
        )
    };

    if result == 0 {
        Ok(())
    } else {
        Err(std::io::Error::last_os_error())
    }
}

/// Reads field 22 of `/proc/<pid>/stat`, the process start time.
fn read_start_time(pid: i32) -> Option<u64> {
    // Bytes first, as in the helper: a process name need not be valid UTF-8.
    let stat = std::fs::read(format!("/proc/{pid}/stat")).ok()?;
    let stat = String::from_utf8_lossy(&stat);
    let after_comm = &stat[stat.rfind(')')? + 1..];
    after_comm.split_whitespace().nth(19)?.parse().ok()
}

fn current_uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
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

fn clock_ticks_per_second() -> u64 {
    // SAFETY: sysconf with a valid name has no preconditions.
    let ticks = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
    if ticks > 0 {
        // Checked positive above, so widening to u64 cannot lose the sign.
        #[allow(clippy::cast_sign_loss)]
        let ticks = ticks as u64;
        ticks
    } else {
        100
    }
}

#[cfg(test)]
#[path = "../../tests/phase-34/processes_tests.rs"]
mod processes_tests;

#[cfg(test)]
#[path = "../../tests/phase-41/pidfd_signal.rs"]
mod pidfd_signal;
