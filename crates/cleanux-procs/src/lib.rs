//! Reading Linux processes and presenting them as applications.
//!
//! A stock process list shows thirteen rows called `claude-desktop` and seventeen called
//! `Isolated Web Co`. This crate turns that into "Claude — 13 processes" and
//! "Firefox — 17 processes", which is the whole point of `CLeanux`'s process manager.
//!
//! The layout separates facts from judgement:
//!
//! - [`source`] — what a process is, and the [`source::ProcSource`] trait facts arrive through
//! - [`procfs`] — the real `/proc` reader
//! - [`fixture`] — a reader for captured snapshots, so the heuristics can be tested
//!   against real-world messiness without touching the running system
//! - [`io`] — disk I/O, which like CPU only exists as a difference between two readings
//! - [`desktop`] — `.desktop` files, which supply real names and icons
//! - [`passwd`] — uid → login name, so the one column an unprivileged scan can always fill
//!   says `systemd-resolve` rather than `uid 989`
//! - [`grouping`] — the cascade that decides which processes are one application
//!
//! Nothing here terminates anything. Ending a process is a separate, explicit, confirmed
//! action; for processes the user does not own it goes through the privileged helper.

pub mod cpu;
pub mod desktop;
pub mod fixture;
pub mod grouping;
pub mod icons;
pub mod io;
pub mod passwd;
pub mod procfs;
pub mod source;
pub mod system;
pub mod system_cpu;
pub mod thermal;

pub use cpu::{CpuSample, CpuSampler};
pub use desktop::{DesktopEntry, DesktopIndex};
pub use fixture::FixtureSource;
pub use grouping::{
    group_processes, group_processes_with_cpu, AppGroup, GroupSignal, GroupedProcess, PackageOrigin,
};
pub use icons::{resolve as resolve_icon, IconSearchPath};
pub use io::{IoRate, IoSample, IoSampler};
pub use passwd::UserNames;
pub use procfs::ProcfsSource;
pub use source::{IoCounters, MemoryKind, MemoryReading, ProcSource, ProcStat, ProcessInfo};
pub use system::{
    cached_task_summary, parse_summary, task_summary, SystemSummary, TaskSummary, TopProcess,
};
pub use system_cpu::{
    cpu_frequency_ghz, cpu_model_name, parse_stat_lines, CoreTicks, SystemCpuSampler,
};
pub use thermal::{highest_cpu_zone, readable_zones};

use std::path::PathBuf;

/// The directories holding `.desktop` files, in ascending precedence order.
///
/// System entries come first and the user's own last, so a user override wins — the order
/// the XDG desktop entry specification requires.
#[must_use]
pub fn desktop_directories(home: &std::path::Path) -> Vec<PathBuf> {
    vec![
        PathBuf::from("/usr/share/applications"),
        PathBuf::from("/usr/local/share/applications"),
        PathBuf::from("/var/lib/snapd/desktop/applications"),
        PathBuf::from("/var/lib/flatpak/exports/share/applications"),
        home.join(".local/share/flatpak/exports/share/applications"),
        home.join(".local/share/applications"),
    ]
}
