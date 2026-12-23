//! Grouping processes into applications.
//!
//! The problem, measured on a real desktop: Claude runs 13 processes all called
//! `claude-desktop`, Firefox runs 17 called things like `Isolated Web Co`, and neither the
//! process tree nor any single kernel-provided label identifies either as one application.
//!
//! No single signal is enough, and each one fails in a specific way:
//!
//! - **cgroup** is authoritative when the app was launched by the desktop shell, but lies
//!   for a web app launched from a shell session, where it names GNOME Shell instead.
//! - **the process tree** loses helper processes that get reparented to init:
//!   `chrome_crashpad_handler` belongs to Claude but its parent is systemd.
//! - **the executable path** groups those strays correctly but says nothing about the
//!   application's real name.
//!
//! So grouping runs as a cascade of signals in a fixed precedence, and every group records
//! [`GroupSignal`] — which signal actually decided it. That record is what makes the
//! heuristics testable rather than a black box.

use std::collections::HashMap;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::desktop::DesktopIndex;
use crate::source::{MemoryKind, ProcessInfo};

/// Which signal decided a process's group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum GroupSignal {
    /// systemd app scope naming a desktop entry, e.g. `app-gnome-com.anthropic.Claude-123.scope`.
    CgroupApp,
    /// Snap scope, e.g. `snap.firefox.firefox-<uuid>.scope`.
    CgroupSnap,
    /// Flatpak scope, e.g. `app-flatpak-org.example.App-123.scope`.
    CgroupFlatpak,
    /// Executable living inside a snap or flatpak install tree.
    ExePath,
    /// Shared a private executable directory with an already-identified process.
    ExeDirectory,
    /// Inherited from the nearest already-grouped ancestor.
    Ancestry,
    /// Nothing matched: grouped under its own readable short name.
    Fallback,
}

/// Where an application came from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PackageOrigin {
    Deb,
    Snap {
        name: String,
    },
    Flatpak {
        app_id: String,
    },
    /// Installed under the user's home directory rather than by a package manager.
    User,
    Unknown,
}

/// One application: a name, and the processes that belong to it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppGroup {
    /// Stable identity, used by the UI to keep rows expanded across refreshes.
    pub key: String,
    /// What the user should read: "Claude", not "claude-desktop" or a truncated path.
    pub name: String,
    /// The icon *name* from the desktop entry, e.g. `claude-desktop`.
    pub icon: Option<String>,
    /// The icon inlined as a `data:` URI, resolved by the caller. Separate from `icon`
    /// because resolution touches the filesystem and is cached outside the grouping logic.
    pub icon_data_uri: Option<String>,
    pub origin: PackageOrigin,
    pub signal: GroupSignal,
    pub processes: Vec<GroupedProcess>,
    /// Total memory in kilobytes.
    pub memory_kilobytes: u64,
    /// False when any process in the group could only be measured by RSS, meaning shared
    /// memory is counted more than once and the total is an over-estimate. The UI must say
    /// so rather than presenting the number as exact.
    pub memory_exact: bool,
    /// True for kernel-adjacent and system-owned processes, which the UI keeps out of the
    /// way so the user's own applications stay in the foreground.
    pub is_system: bool,
    /// Share of total CPU across the group. `None` until a second sample exists — see
    /// [`crate::cpu`]. Never faked as zero.
    pub cpu_percent: Option<f32>,
    /// When the oldest process in the group started, in clock ticks since boot. The caller
    /// converts it to a wall clock, which needs the machine's boot time.
    pub started_ticks: u64,
    /// Threads across the group. `None` when not one member reported a count, on the same
    /// rule as `cpu_percent`: a sum over an empty set is zero, and zero threads is not a
    /// thing a running application can have.
    pub threads: Option<u32>,
}

/// A process as presented inside a group.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GroupedProcess {
    pub pid: i32,
    pub ppid: i32,
    /// A readable label for this individual process, e.g. "renderer" or "gpu-process".
    pub label: String,
    pub uid: u32,
    /// Needed to terminate safely: pid plus start time identifies one process run.
    pub start_time: u64,
    pub memory_kilobytes: u64,
    pub memory_exact: bool,
    pub exe: Option<PathBuf>,
    pub cpu_percent: Option<f32>,
    /// Threads in this one process, straight from `/proc/<pid>/stat`. `None` when the field
    /// did not parse — never 0, which no live process has.
    pub threads: Option<u32>,
}

/// Groups a process snapshot into applications.
///
/// Kernel threads are dropped up front: they are not applications and listing 200 of them
/// would bury everything the user cares about.
#[must_use]
pub fn group_processes(processes: &[ProcessInfo], index: &DesktopIndex) -> Vec<AppGroup> {
    group_processes_with_cpu(processes, index, &HashMap::new())
}

/// Groups processes and attaches CPU usage measured by [`crate::cpu::CpuSampler`].
///
/// A pid missing from `cpu_usage` has no usage figure yet — the first reading after
/// start-up, or a process that has just appeared. Those stay `None` rather than being
/// reported as idle.
#[must_use]
pub fn group_processes_with_cpu<S: std::hash::BuildHasher>(
    processes: &[ProcessInfo],
    index: &DesktopIndex,
    cpu_usage: &HashMap<i32, f32, S>,
) -> Vec<AppGroup> {
    let visible: Vec<&ProcessInfo> = processes.iter().filter(|p| !p.is_kernel_thread()).collect();

    let mut assignment: HashMap<i32, (String, GroupSignal)> = HashMap::new();

    // Pass 1 — signals that identify an application on their own.
    for process in &visible {
        if let Some((key, signal)) = identify_directly(process) {
            assignment.insert(process.pid, (key, signal));
        }
    }

    // Pass 2 — map private executable directories to the groups found in pass 1, then
    // adopt any process sharing one. This is what recovers helper processes that were
    // reparented away from their application, such as chrome_crashpad_handler.
    let mut dir_to_key: HashMap<PathBuf, String> = HashMap::new();
    for process in &visible {
        if let (Some((key, _)), Some(dir)) =
            (assignment.get(&process.pid), process.private_exe_dir())
        {
            dir_to_key
                .entry(dir.to_path_buf())
                .or_insert_with(|| key.clone());
        }
    }

    for process in &visible {
        if assignment.contains_key(&process.pid) {
            continue;
        }
        if let Some(dir) = process.private_exe_dir() {
            // Either join a known group, or start one keyed by the directory so that
            // sibling processes with no other signal still end up together. A web app run
            // from its own runtime directory lands here, which is what keeps it out of the
            // GNOME Shell group its cgroup wrongly claims.
            let key = dir_to_key
                .entry(dir.to_path_buf())
                .or_insert_with(|| format!("dir:{}", dir.display()))
                .clone();
            assignment.insert(process.pid, (key, GroupSignal::ExeDirectory));
        }
    }

    // Pass 3 — inherit from the nearest grouped ancestor.
    let parents: HashMap<i32, i32> = visible.iter().map(|p| (p.pid, p.ppid)).collect();
    for process in &visible {
        if assignment.contains_key(&process.pid) {
            continue;
        }
        if let Some(key) = nearest_grouped_ancestor(process.pid, &parents, &assignment) {
            assignment.insert(process.pid, (key, GroupSignal::Ancestry));
        }
    }

    // Pass 4 — everything left gets its own readable name.
    for process in &visible {
        assignment
            .entry(process.pid)
            .or_insert_with(|| (format!("name:{}", process.comm), GroupSignal::Fallback));
    }

    assemble(&visible, &assignment, index, cpu_usage)
}

/// Name prefixes of desktop-session background infrastructure: GNOME's settings daemon,
/// `IBus`, GVFS, the accessibility bus, portals, and similar plumbing.
///
/// None of these are launched by the user and none are meaningfully something to "quit",
/// but they run under the user's own uid (1000+), so a check on the owning uid alone does
/// not catch them.
///
/// Found by grouping a real desktop's process list end to end: roughly half of what came
/// out as separate "applications" were entries like `gsd-sharing` or `gvfsd-http`, sitting
/// in the main list right next to Firefox and Claude. Every one of them shared the same
/// `Fallback` signal and `Deb` origin as plenty of things that *are* real applications
/// (`Gnome-shell`, `Software` on that same system resolved identically) — so no signal
/// already in this module tells them apart. Only the name does, which is why this is a
/// plain list rather than a cleverer heuristic: nothing clever was actually available.
///
/// This list will not be complete on every desktop, which is expected rather than a defect
/// to chase — the UI lets a user move a specific group between the two sections by hand for
/// exactly the entries this misses.
const SESSION_BACKGROUND_PREFIXES: &[&str] = &[
    "gsd-",
    "gvfs",
    "ibus-",
    "at-spi",
    "xdg-",
    "goa-",
    "dconf-service",
    "mutter-x11-frames",
    "wireplumber",
    "pipewire",
    "gnome-session",
    "gnome-shell-calendar-server",
    "gnome-keyring-daemon",
    "bwrap",
    "mpris-proxy",
    "speech-dispatcher",
    "evolution-",
    "sd_espeak",
    "(sd-pam)",
    "tracker-",
    "localsearch",
    // Found on the same live system, but only after fixing the uid check below exposed a
    // second gap: systemd runs a private instance per logged-in user (`systemd --user`) in
    // addition to PID 1, and the session D-Bus daemon runs under the user's own uid too. Both
    // share their exact `comm` with a root-owned instance of the same name, which used to
    // split one logical thing into a "some members root, some members not" group that neither
    // the uid check nor this list alone could call all-system — hence matching by name here.
    "systemd",
    "dbus-daemon",
];

/// Whether a process's kernel-reported name matches known session-infrastructure prefixes.
///
/// Matching on `comm` rather than the executable works even for processes we do not own,
/// and survives the kernel's 15-character truncation: a prefix match only needs the start
/// of the name, and truncation only ever cuts the tail.
fn is_session_background_service(comm: &str) -> bool {
    let lower = comm.to_ascii_lowercase();
    SESSION_BACKGROUND_PREFIXES
        .iter()
        .any(|prefix| lower.starts_with(prefix))
}

/// Ubuntu, and effectively every current Linux distribution, reserves uids below 1000 for
/// system and service accounts (`/etc/login.defs`' `UID_MIN`) — `chronyd`, `colord`,
/// `polkitd`, `cups-browsed`, `systemd-resolved` and friends each drop root privileges to
/// their own dedicated account rather than staying uid 0, which is exactly why checking for
/// uid 0 alone let all of them straight into the main list. A uid below this line was
/// provisioned by the system at install time, never by the person using the desktop today.
const SYSTEM_UID_CEILING: u32 = 1000;

fn is_system_process(comm: &str, uid: u32) -> bool {
    uid < SYSTEM_UID_CEILING || is_session_background_service(comm)
}

/// Signals that identify an application without reference to other processes.
fn identify_directly(process: &ProcessInfo) -> Option<(String, GroupSignal)> {
    if let Some(cgroup) = &process.cgroup {
        let scope = cgroup_leaf(cgroup);

        if let Some(snap) = snap_name_from_scope(scope) {
            return Some((format!("snap:{snap}"), GroupSignal::CgroupSnap));
        }
        if let Some((id, launcher)) = desktop_id_from_scope(scope) {
            let signal = if launcher == Some("flatpak") {
                GroupSignal::CgroupFlatpak
            } else {
                GroupSignal::CgroupApp
            };
            return Some((format!("desktop:{id}"), signal));
        }
    }

    if let Some(exe) = &process.exe {
        if let Some(origin) = origin_from_path(exe) {
            return match origin {
                PackageOrigin::Snap { name } => {
                    Some((format!("snap:{name}"), GroupSignal::ExePath))
                }
                PackageOrigin::Flatpak { app_id } => {
                    Some((format!("flatpak:{app_id}"), GroupSignal::ExePath))
                }
                _ => None,
            };
        }
    }

    None
}

/// The last path segment of a cgroup line, which carries the scope or service name.
fn cgroup_leaf(cgroup: &str) -> &str {
    let line = cgroup.lines().next().unwrap_or(cgroup);
    line.rsplit('/').next().unwrap_or(line).trim()
}

/// `snap.firefox.firefox-<uuid>.scope` → `firefox`.
fn snap_name_from_scope(scope: &str) -> Option<&str> {
    scope.strip_prefix("snap.")?.split('.').next()
}

/// `app-gnome-com.anthropic.Claude-12545.scope` → (`com.anthropic.Claude`, Some("gnome")).
///
/// The launcher segment is optional and the desktop id itself may contain dashes, so the
/// trailing `-<pid>.scope` is stripped from the right rather than splitting on dashes.
///
/// The id comes out systemd-escaped and is unescaped last, once the separators have done
/// their job — see [`unescape_systemd`].
fn desktop_id_from_scope(scope: &str) -> Option<(String, Option<&str>)> {
    const LAUNCHERS: &[&str] = &["gnome", "flatpak", "kde", "xfce"];

    let rest = scope.strip_prefix("app-")?.strip_suffix(".scope")?;

    // Drop the trailing -<pid> that systemd appends.
    let rest = match rest.rsplit_once('-') {
        Some((head, tail)) if tail.chars().all(|c| c.is_ascii_digit()) && !tail.is_empty() => head,
        _ => rest,
    };

    for launcher in LAUNCHERS {
        if let Some(id) = rest.strip_prefix(&format!("{launcher}-")) {
            return Some((unescape_systemd(id), Some(launcher)));
        }
    }

    if rest.is_empty() {
        return None;
    }
    Some((unescape_systemd(rest), None))
}

/// Undoes systemd's unit-name escaping, which encodes every byte outside `[A-Za-z0-9:_.]`
/// as `\xNN`.
///
/// The dash is the separator systemd builds unit names out of, so any desktop id containing
/// one arrives escaped: `update-notifier` is `update\x2dnotifier` in the scope name, and
/// looking *that* up in the desktop index finds nothing — which is why Update-notifier had
/// no icon on a machine where its `.desktop` file was sitting right there.
///
/// Unescaping happens last, after the trailing pid and the launcher prefix have been
/// stripped. That ordering is the whole point of the escaping: doing it first would turn an
/// escaped dash into a separator the parser above would then act on.
///
/// Only complete, non-NUL `\xNN` sequences are decoded, byte by byte, because systemd
/// escapes each byte of a multi-byte character separately and they have to be reassembled
/// before the result is valid UTF-8. Anything malformed is left exactly as it was: a name
/// that comes back unchanged simply fails to match, which is the behaviour we already had.
fn unescape_systemd(name: &str) -> String {
    if !name.contains("\\x") {
        return name.to_string();
    }

    let bytes = name.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut index = 0;

    while index < bytes.len() {
        if bytes[index] == b'\\' && index + 3 < bytes.len() && bytes[index + 1] == b'x' {
            let high = char::from(bytes[index + 2]).to_digit(16);
            let low = char::from(bytes[index + 3]).to_digit(16);
            if let (Some(high), Some(low)) = (high, low) {
                let byte = (high * 16 + low) as u8;
                if byte != 0 {
                    out.push(byte);
                    index += 4;
                    continue;
                }
            }
        }
        out.push(bytes[index]);
        index += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}

/// Reads the packaging origin straight out of an executable path, at no cost.
#[must_use]
pub fn origin_from_path(exe: &std::path::Path) -> Option<PackageOrigin> {
    let path = exe.to_str()?;

    if let Some(rest) = path.strip_prefix("/snap/") {
        let name = rest.split('/').next()?;
        return Some(PackageOrigin::Snap {
            name: name.to_string(),
        });
    }

    for prefix in ["/var/lib/flatpak/app/", "/var/lib/flatpak/runtime/"] {
        if let Some(rest) = path.strip_prefix(prefix) {
            let app_id = rest.split('/').next()?;
            return Some(PackageOrigin::Flatpak {
                app_id: app_id.to_string(),
            });
        }
    }

    if let Some(index) = path.find("/.local/share/flatpak/app/") {
        let rest = &path[index + "/.local/share/flatpak/app/".len()..];
        let app_id = rest.split('/').next()?;
        return Some(PackageOrigin::Flatpak {
            app_id: app_id.to_string(),
        });
    }

    if path.starts_with("/home/") {
        return Some(PackageOrigin::User);
    }

    if path.starts_with("/usr/") || path.starts_with("/opt/") || path.starts_with("/bin/") {
        return Some(PackageOrigin::Deb);
    }

    None
}

fn nearest_grouped_ancestor(
    pid: i32,
    parents: &HashMap<i32, i32>,
    assignment: &HashMap<i32, (String, GroupSignal)>,
) -> Option<String> {
    let mut current = *parents.get(&pid)?;
    // Bounded walk: a corrupted parent chain must not spin forever.
    for _ in 0..64 {
        if current <= 1 {
            return None;
        }
        if let Some((key, _)) = assignment.get(&current) {
            return Some(key.clone());
        }
        current = *parents.get(&current)?;
    }
    None
}

/// Builds the final groups, resolving names and totalling memory.
fn assemble<S: std::hash::BuildHasher>(
    visible: &[&ProcessInfo],
    assignment: &HashMap<i32, (String, GroupSignal)>,
    index: &DesktopIndex,
    cpu_usage: &HashMap<i32, f32, S>,
) -> Vec<AppGroup> {
    let mut buckets: HashMap<String, (GroupSignal, Vec<&ProcessInfo>)> = HashMap::new();

    for process in visible {
        if let Some((key, signal)) = assignment.get(&process.pid) {
            let bucket = buckets
                .entry(key.clone())
                .or_insert_with(|| (*signal, Vec::new()));
            // The strongest signal in a group describes how it was identified.
            if (*signal as u8) < (bucket.0 as u8) {
                bucket.0 = *signal;
            }
            bucket.1.push(process);
        }
    }

    let mut groups: Vec<AppGroup> = buckets
        .into_iter()
        .map(|(key, (signal, mut members))| {
            // Stable order: the oldest process first, so the main process leads.
            members.sort_by_key(|p| (p.start_time, p.pid));

            let (name, icon) = resolve_name(&key, &members, index);
            let origin = resolve_origin(&key, &members);

            let memory_kilobytes = members
                .iter()
                .filter_map(|p| p.memory.map(|m| m.kilobytes))
                .sum();
            let memory_exact = members
                .iter()
                .all(|p| matches!(p.memory.map(|m| m.kind), Some(MemoryKind::Pss)));
            let is_system = members.iter().all(|p| is_system_process(&p.comm, p.uid));

            // The group's usage is the sum of what is known. If nothing in the group has a
            // reading yet, the group has none either — summing an empty set to 0.0 would
            // claim the application is idle when we simply have not measured it. Folded
            // straight into a (sum, count) pair rather than collected into a scratch `Vec`
            // first: this runs once per group on every poll, and there is nothing here that
            // needs the intermediate values held anywhere but a register.
            let (cpu_sum, cpu_count) = members
                .iter()
                .filter_map(|p| cpu_usage.get(&p.pid).copied())
                .fold((0.0_f32, 0_u32), |(sum, count), value| {
                    (sum + value, count + 1)
                });
            let cpu_percent = (cpu_count > 0).then_some(cpu_sum);

            // The oldest process best represents when the app was opened; helpers spawn later.
            let started_ticks = members.iter().map(|p| p.start_time).min().unwrap_or(0);

            // Same rule as `cpu_percent` above: sum what is known, and report nothing at all
            // rather than a total built out of an empty set. A browser whose helpers could not
            // be read shows the main process's threads and undercounts, which is visible; a
            // hard 0 would look like an answer.
            let (thread_sum, thread_count) = members
                .iter()
                .filter_map(|p| p.threads)
                .fold((0_u32, 0_u32), |(sum, count), value| {
                    (sum + value, count + 1)
                });
            let threads = (thread_count > 0).then_some(thread_sum);

            let processes = members
                .iter()
                .map(|p| GroupedProcess {
                    pid: p.pid,
                    ppid: p.ppid,
                    label: process_label(p),
                    uid: p.uid,
                    start_time: p.start_time,
                    memory_kilobytes: p.memory.map_or(0, |m| m.kilobytes),
                    memory_exact: matches!(p.memory.map(|m| m.kind), Some(MemoryKind::Pss)),
                    exe: p.exe.clone(),
                    cpu_percent: cpu_usage.get(&p.pid).copied(),
                    threads: p.threads,
                })
                .collect();

            AppGroup {
                key,
                name,
                icon,
                icon_data_uri: None,
                origin,
                signal,
                processes,
                memory_kilobytes,
                memory_exact,
                is_system,
                cpu_percent,
                started_ticks,
                threads,
            }
        })
        .collect();

    // Heaviest first: what is eating memory is the reason to open this screen.
    groups.sort_by(|a, b| {
        b.memory_kilobytes
            .cmp(&a.memory_kilobytes)
            .then_with(|| a.name.cmp(&b.name))
    });
    groups
}

/// Resolves a human-readable name and the icon name that goes with it.
///
/// Two stages, and the split matters. [`name_from_index`] answers from the desktop database,
/// which is authoritative when it answers at all. When it produced no icon — either because
/// nothing matched or because what matched has no `Icon=` — the name itself becomes the
/// guess, lowercased.
///
/// That guess is deliberately not "some member's executable". Picking an arbitrary member
/// gives Update-notifier the Python logo, because its first process is `/usr/bin/python3`:
/// a wrong-but-plausible icon, which is the exact failure mode this module was written to
/// avoid. Deriving the guess from the displayed name instead means the icon can only ever be
/// wrong in the same way the name is already wrong, and a name the user can read next to an
/// icon they recognise cannot disagree.
///
/// A guess that resolves to no file costs nothing: `icon_data_uri` stays `None` and the UI
/// draws its monogram, exactly as it does today.
fn resolve_name(
    key: &str,
    members: &[&ProcessInfo],
    index: &DesktopIndex,
) -> (String, Option<String>) {
    let (name, icon) = name_from_index(key, members, index);
    let icon = icon.or_else(|| icon_name_from(&name));
    (name, icon)
}

/// The displayed name as an icon name, or `None` when it cannot be one.
///
/// Icon names in the theme directories are single tokens: `update-notifier`, `spotify`,
/// `gimp`. A name with a space in it ("Visual Studio Code") is a title rather than an icon
/// name and would only ever miss, so it is not tried at all.
fn icon_name_from(name: &str) -> Option<String> {
    let candidate = name.trim().to_ascii_lowercase();
    if candidate.is_empty() || candidate.contains(char::is_whitespace) {
        return None;
    }
    Some(candidate)
}

/// Resolves a human-readable name from the desktop database, falling back to the process.
fn name_from_index(
    key: &str,
    members: &[&ProcessInfo],
    index: &DesktopIndex,
) -> (String, Option<String>) {
    if let Some(id) = key.strip_prefix("desktop:") {
        if let Some(entry) = index.by_id(id) {
            return (entry.name.clone(), entry.icon.clone());
        }
    }

    // Any member's executable may match a desktop entry, even when the group was keyed by
    // something else.
    for process in members {
        if let Some(exe) = &process.exe {
            if let Some(entry) = index.by_executable(exe) {
                if !entry.no_display {
                    return (entry.name.clone(), entry.icon.clone());
                }
            }
        }
    }

    // A `snap:` key names the snap, not a desktop id — see `DesktopIndex::by_snap`. Nothing
    // looked snaps up before this, so every snap-packaged application on the system fell
    // straight through to the capitalised key below and arrived with no icon at all.
    if let Some(snap) = key.strip_prefix("snap:") {
        if let Some(entry) = index.by_snap(snap) {
            return (entry.name.clone(), entry.icon.clone());
        }
    }

    if let Some(name) = key.strip_prefix("snap:") {
        return (capitalise(name), None);
    }
    if let Some(app_id) = key.strip_prefix("flatpak:") {
        let short = app_id.rsplit('.').next().unwrap_or(app_id);
        return (capitalise(short), None);
    }

    let name = members.first().map_or_else(
        || "Unknown".to_string(),
        |process| readable_fallback_name(process),
    );

    (name, None)
}

/// The last resort: a short, readable name when no desktop entry matched.
///
/// The requirement is a readable short name and never a truncated path, which rules out
/// the three obvious shortcuts. The executable name alone yields "2.1.217" for tools
/// installed under a versioned directory. `comm` alone is capped at 15 characters by the
/// kernel, so "unattended-upgrade-shutdown" arrives as "unattended-upgr". And the first
/// command-line token is often just the interpreter, which would label every Python daemon
/// on the system "python3".
fn readable_fallback_name(process: &ProcessInfo) -> String {
    if let Some(name) = process.exe.as_ref().and_then(|exe| name_from_path(exe)) {
        return capitalise(&name);
    }

    // The executable is unreadable for processes we do not own, but the command line is
    // not — and it holds the full name the kernel truncated.
    if let Some(name) = name_from_cmdline(&process.cmdline) {
        return capitalise(&name);
    }

    capitalise(&process.comm)
}

/// Walks up an executable path until a segment names something rather than a version.
///
/// `~/.local/share/claude/versions/2.1.217` → `claude`.
fn name_from_path(exe: &std::path::Path) -> Option<String> {
    // Segments that describe layout rather than identity.
    const STRUCTURAL: &[&str] = &[
        "versions", "version", "current", "bin", "sbin", "lib", "libexec", "usr", "local", "share",
        "opt", "app", "runtime", "files",
    ];

    for component in exe.components().rev() {
        let segment = component.as_os_str().to_str()?;
        if segment.is_empty() || segment == "/" {
            continue;
        }
        if looks_like_a_version(segment) || STRUCTURAL.contains(&segment) {
            continue;
        }
        let segment = segment.trim_start_matches('.');
        // Some packages ship a wrapper script called e.g. `firefox` that execs the real
        // binary `firefox-bin` — a Unix convention old enough to predate desktop files.
        // Without stripping it, two installs of the same application (say, one from a
        // snap and one unpacked by hand) show up as "Firefox" and "Firefox-bin", which
        // reads like a bug rather than the two distinct installations it actually is.
        let name = segment
            .strip_suffix("-bin")
            .or_else(|| segment.strip_suffix("_bin"))
            .filter(|stripped| !stripped.is_empty())
            .unwrap_or(segment);
        return Some(name.to_string());
    }
    None
}

/// True for segments that are only digits and dots, such as `2.1.217` or `8595`.
fn looks_like_a_version(segment: &str) -> bool {
    !segment.is_empty()
        && segment.chars().all(|c| c.is_ascii_digit() || c == '.')
        && segment.chars().any(|c| c.is_ascii_digit())
}

/// Recovers a name from a command line, stepping over interpreters and flags.
///
/// `/usr/bin/python3 /usr/share/unattended-upgrades/unattended-upgrade-shutdown --wait`
/// → `unattended-upgrade-shutdown`, not `python3`.
fn name_from_cmdline(cmdline: &[String]) -> Option<String> {
    const INTERPRETERS: &[&str] = &[
        "python", "python2", "python3", "node", "nodejs", "sh", "bash", "dash", "zsh", "perl",
        "ruby", "java", "env",
    ];

    // Electron rewrites argv in place, so a single element may hold every argument.
    let tokens = cmdline.iter().flat_map(|token| token.split_whitespace());

    let mut fallback = None;
    for token in tokens {
        if token.starts_with('-') || token.contains('=') {
            continue;
        }
        let base = std::path::Path::new(token).file_name()?.to_str()?;
        let base = base.strip_suffix(".py").unwrap_or(base);
        if base.is_empty() {
            continue;
        }
        if INTERPRETERS.contains(&base) {
            // Remember it in case the interpreter is all there is.
            fallback.get_or_insert(base.to_string());
            continue;
        }
        return Some(base.to_string());
    }

    fallback
}

fn resolve_origin(key: &str, members: &[&ProcessInfo]) -> PackageOrigin {
    if let Some(name) = key.strip_prefix("snap:") {
        return PackageOrigin::Snap {
            name: name.to_string(),
        };
    }
    if let Some(app_id) = key.strip_prefix("flatpak:") {
        return PackageOrigin::Flatpak {
            app_id: app_id.to_string(),
        };
    }

    members
        .iter()
        .find_map(|p| p.exe.as_ref().and_then(|exe| origin_from_path(exe)))
        .unwrap_or(PackageOrigin::Unknown)
}

/// A readable label for one process inside a group.
///
/// Chromium-based applications tag their children with `--type=`, which is far more
/// informative than the truncated `comm` the kernel reports: "renderer" and "gpu-process"
/// say something, thirteen rows of "claude-desktop" do not.
fn process_label(process: &ProcessInfo) -> String {
    // Arguments are normally NUL-separated, but Electron rewrites argv in place to set its
    // process title and the result comes back space-separated in a single element. Both
    // layouts have to be handled or the labels silently degrade to the executable name.
    let arguments = process
        .cmdline
        .iter()
        .flat_map(|argument| argument.split_whitespace());

    for argument in arguments {
        if let Some(kind) = argument.strip_prefix("--type=") {
            if !kind.is_empty() {
                return kind.to_string();
            }
        }
    }

    // comm is capped at 15 characters by the kernel, so prefer the executable name.
    process
        .exe
        .as_ref()
        .and_then(|e| e.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or(&process.comm)
        .to_string()
}

fn capitalise(text: &str) -> String {
    let mut chars = text.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}
