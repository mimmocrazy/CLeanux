//! The commands behind the Ports tab, and the per-process metrics the list shows.
//!
//! Like the rest of the app this runs **unprivileged**, and that limitation is the whole
//! design problem. Reading `/proc/net` is complete — every socket on the machine is there,
//! root's included — but naming the process holding one means reading `/proc/<pid>/fd/`,
//! which the kernel denies for other users. On this developer's machine that is a third of
//! the listening sockets.
//!
//! So a scan returns two things: the sockets it could name, and a count of the ones it could
//! not. [`identify_sockets`] is the one way to close that gap, and it costs a polkit prompt,
//! is asked for explicitly, and only ever names processes — it changes nothing.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;

use cleanux_net::{
    attribute, inode_map, parse_proc_net, unattributed_inodes, Holder, Protocol, ScanSummary,
    Socket,
};
use cleanux_procs::{IoRate, IoSample, IoSampler, ProcSource, ProcfsSource, UserNames};
use serde::Serialize;
use tauri::State;

use crate::blocking::try_blocking;
use crate::helper;

/// Where the helper is installed by the .deb package.
const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// The four tables, each with the protocol it must be parsed as.
///
/// The protocol is not inferred from the contents: `tcp` and `tcp6` have identical columns
/// and differ only in address width, so reading one as the other mislabels every row without
/// failing.
const TABLES: &[(&str, Protocol)] = &[
    ("/proc/net/tcp", Protocol::Tcp),
    ("/proc/net/tcp6", Protocol::Tcp6),
    ("/proc/net/udp", Protocol::Udp),
    ("/proc/net/udp6", Protocol::Udp6),
];

/// State that has to survive between calls: I/O is a rate, so it needs a previous reading.
pub struct NetworkState {
    io_sampler: Mutex<IoSampler>,
}

impl NetworkState {
    pub fn new() -> Self {
        Self {
            io_sampler: Mutex::new(IoSampler::new()),
        }
    }
}

impl Default for NetworkState {
    fn default() -> Self {
        Self::new()
    }
}

/// What one scan found, including what it could not see.
#[derive(Debug, Serialize)]
pub struct SocketScan {
    pub sockets: Vec<Socket>,
    pub summary: ScanSummary,
    /// The uid the app runs as, so the UI can say "owned by root" for a row it could not
    /// name, and can tell which rows an Identify would actually help with.
    pub current_uid: u32,
    /// The inodes an [`identify_sockets`] call would ask about. Derived here rather than in
    /// the frontend so the elevated request can never be widened by the UI.
    pub unattributed_inodes: Vec<u64>,
    /// Tables that could not be read at all — `/proc/net/tcp6` is genuinely absent on a
    /// machine without IPv6, and saying so is better than silently listing fewer sockets.
    pub tables_unavailable: Vec<String>,
}

/// Reads the four `/proc/net` tables and attributes what this user is allowed to see.
///
/// Async because attributing sockets to processes opens every readable file descriptor under
/// `/proc/*/fd` — thousands of `readlink` calls on a busy machine.
#[tauri::command]
pub async fn scan_sockets() -> Result<SocketScan, String> {
    try_blocking(sockets).await
}

/// The body of [`scan_sockets`], as a plain function so it can run on a blocking thread.
fn sockets() -> Result<SocketScan, String> {
    let source = ProcfsSource::default();
    let mut sockets = Vec::new();
    let mut tables_unavailable = Vec::new();

    for (path, protocol) in TABLES {
        match std::fs::read_to_string(path) {
            Ok(text) => sockets.extend(parse_proc_net(&text, *protocol)),
            Err(_) => tables_unavailable.push((*path).to_string()),
        }
    }

    if tables_unavailable.len() == TABLES.len() {
        return Err("none of the /proc/net tables could be read".to_string());
    }

    attribute(&mut sockets, &unprivileged_holders(&source));

    // Once for the whole scan, not once per row. The owner is the one column an unprivileged
    // scan can always fill, and `systemd-resolve` is the same fact as `uid 989` in a form
    // somebody can act on. A uid this file does not know stays `None` and renders as the uid.
    let users = UserNames::read_system();
    for socket in &mut sockets {
        socket.user = users.name_of(socket.uid).map(str::to_string);
    }

    // Looked up for a listening socket only: a registration says what a port is *for*, and
    // that reading is meaningless for an outbound connection that merely landed on an
    // ephemeral port inside this range. The dev-service guess follows the same listening-only
    // rule, and only applies where the registration lookup came back empty — the two tables
    // are disjoint by construction (Phase 24D), but this order also means a registration
    // always wins if that ever stopped being true.
    for socket in &mut sockets {
        if socket.is_listening() {
            socket.registered_service =
                cleanux_net::registered_service(socket.local.port()).map(str::to_string);
            if socket.registered_service.is_none() {
                socket.dev_service =
                    cleanux_net::dev_service(socket.local.port()).map(str::to_string);
            }
        }
    }

    let current_uid = current_uid();
    let summary = ScanSummary::of(&sockets, current_uid);
    let unattributed = unattributed_inodes(&sockets);

    sort_for_display(&mut sockets);

    Ok(SocketScan {
        sockets,
        summary,
        current_uid,
        unattributed_inodes: unattributed,
        tables_unavailable,
    })
}

/// Builds the inode → holder index from the fds this process is permitted to read.
///
/// Which processes those are is not decided here: `/proc/<pid>/fd` is simply denied for the
/// others, so they contribute nothing and their sockets stay unattributed.
///
/// Deliberately does not go through `ProcfsSource::snapshot()`: a full snapshot also reads
/// `smaps_rollup`/`status` (memory) and `cgroup` for every process, none of which this
/// function uses. `socket_inodes` is checked first, so a process holding no sockets — most
/// of them — costs only the one `/proc/<pid>/fd` walk and never reaches `stat`/`exe`/`cmdline`
/// at all.
fn unprivileged_holders<S: ProcSource>(source: &S) -> HashMap<u64, Vec<Holder>> {
    inode_map(source.pids().into_iter().filter_map(|pid| {
        let inodes = source.socket_inodes(pid);
        if inodes.is_empty() {
            return None;
        }
        let stat = source.stat(pid)?;
        Some((
            Holder {
                pid: stat.pid,
                comm: stat.comm,
                start_time: stat.start_time,
                exe: source.exe(pid),
                cmdline: source.cmdline(pid).unwrap_or_default(),
            },
            inodes,
        ))
    }))
}

/// Listening sockets first, then by port: what is exposed is what the user came to see.
fn sort_for_display(sockets: &mut [Socket]) {
    sockets.sort_by(|a, b| {
        b.is_listening()
            .cmp(&a.is_listening())
            .then(a.local.port().cmp(&b.local.port()))
            .then(a.inode.cmp(&b.inode))
    });
}

/// What an identify request came back with.
#[derive(Debug, Serialize)]
pub struct Identification {
    /// How many inodes were asked about, so the UI can say "named 12 of 17" rather than
    /// presenting the ones it resolved as the whole answer.
    pub requested: usize,
    pub holders: Vec<IdentifiedHolder>,
    /// Whether the helper's `/proc` walk stopped early against one of its safety limits, so
    /// `holders` may be incomplete even for inodes that are still live.
    pub truncated: bool,
}

/// One process the helper found holding one socket.
#[derive(Debug, Serialize)]
pub struct IdentifiedHolder {
    pub inode: u64,
    pub pid: i32,
    pub comm: String,
    /// Carried through so a later "free this port" can refuse a recycled pid.
    pub start_time: u64,
}

/// Asks the helper to name the processes holding sockets this user could not read.
///
/// Triggers a polkit prompt. The action is read-only by construction: the helper opens
/// `/proc`, reads `comm` and `stat`, and returns. It never terminates anything — freeing a
/// port is a separate, separately confirmed step.
///
/// `inodes` comes from the scan the user is looking at, and the helper does not take it on
/// trust either: it re-derives the live socket set from `/proc/net` itself and drops anything
/// absent from it, so this cannot become a general inode probe running as root.
/// Async because the helper call waits for the polkit dialog before the helper even starts.
#[tauri::command]
pub async fn identify_sockets(inodes: Vec<u64>) -> Result<Identification, String> {
    if inodes.is_empty() {
        return Err("there is nothing left to identify".to_string());
    }

    try_blocking(move || helper::identify_sockets_via_helper(HELPER_PATH, inodes)).await
}

/// Disk I/O and open descriptors, for whichever processes could be measured.
///
/// A pid absent from either map is a pid with no honest figure — denied, or seen only once so
/// far. It is never sent as zero: see [`cleanux_procs::io`].
#[derive(Debug, Serialize)]
pub struct ProcessMetrics {
    pub io: HashMap<i32, IoRate>,
    pub fds: HashMap<i32, usize>,
    /// False on the first call, when no rate can exist yet.
    pub has_io_baseline: bool,
    /// How many processes were visible in total, and how many of those `/proc/<pid>/io`
    /// could be read for. The UI shows the gap rather than letting a mostly-empty column
    /// read as a mostly-idle machine.
    pub processes_total: usize,
    pub processes_measured: usize,
}

/// Measures disk I/O against the previous call and counts open descriptors.
///
/// Async because it reads `/proc/<pid>/io` and counts `/proc/<pid>/fd` for every process, on the
/// same poll as the socket list.
#[tauri::command]
pub async fn process_metrics(
    state: State<'_, Arc<NetworkState>>,
) -> Result<ProcessMetrics, String> {
    let state = Arc::clone(&state);

    try_blocking(move || metrics(&state)).await
}

/// The body of [`process_metrics`], with the state as a parameter so it can run on a blocking
/// thread.
fn metrics(state: &NetworkState) -> Result<ProcessMetrics, String> {
    let source = ProcfsSource::default();
    let pids = source.pids();
    let processes_total = pids.len();

    let mut samples: HashMap<i32, IoSample> = HashMap::new();
    let mut fds: HashMap<i32, usize> = HashMap::new();

    for pid in pids {
        // The start time has to come from the same pass as the counters: it is what tells a
        // recycled pid from the process measured last time.
        if let (Some(counters), Some(stat)) = (source.io(pid), source.stat(pid)) {
            samples.insert(
                pid,
                IoSample {
                    counters,
                    start_time: stat.start_time,
                },
            );
        }
        if let Some(count) = source.fd_count(pid) {
            fds.insert(pid, count);
        }
    }

    let processes_measured = samples.len();

    let (io, has_io_baseline) = {
        let mut guard = state
            .io_sampler
            .lock()
            .map_err(|_| "the I/O sampler is unavailable")?;
        let had_baseline = guard.has_baseline();
        (guard.measure(samples, Instant::now()), had_baseline)
    };

    Ok(ProcessMetrics {
        io,
        fds,
        has_io_baseline,
        processes_total,
        processes_measured,
    })
}

#[cfg(test)]
#[path = "../../tests/phase-34/network_tests.rs"]
mod network_tests;

fn current_uid() -> u32 {
    // SAFETY: getuid has no preconditions and cannot fail.
    unsafe { libc::getuid() }
}
