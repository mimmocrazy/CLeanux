//! What a process looks like to `CLeanux`, and where those facts come from.
//!
//! Everything downstream reads through the [`ProcSource`] trait rather than touching
//! `/proc` directly. That is what lets the grouping logic — the part with all the tricky
//! heuristics — be tested against a captured snapshot instead of whatever happens to be
//! running on the machine at the time.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// How a memory figure was obtained.
///
/// This travels with the number all the way to the UI on purpose. Summing RSS across the
/// processes of an Electron app counts shared pages once per process and can overstate
/// usage several times over; presenting that as "memory used" would be exactly the kind of
/// dishonest number this project exists to avoid.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MemoryKind {
    /// Proportional set size: shared pages divided among the processes sharing them.
    /// Accurate to sum across a group.
    Pss,
    /// Resident set size. The kernel denies PSS for processes we do not own, so this is
    /// the fallback — and summing it double-counts shared memory.
    Rss,
}

/// A memory measurement together with its provenance.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct MemoryReading {
    pub kilobytes: u64,
    pub kind: MemoryKind,
}

/// The fields of `/proc/<pid>/stat` we rely on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProcStat {
    pub pid: i32,
    pub ppid: i32,
    /// The kernel's short name for the process (`comm`), capped at 15 characters — which
    /// is why "Isolated Web Co" shows up truncated in every process viewer.
    pub comm: String,
    /// Real uid of the process owner.
    pub uid: u32,
    /// Start time in clock ticks since boot. Combined with the pid it identifies a process
    /// run uniquely, which is what makes terminating safe against pid reuse.
    pub start_time: u64,
    /// Cumulative CPU time (`utime` + `stime`) in clock ticks. Meaningless on its own —
    /// see [`crate::cpu`] for why it only becomes a usage figure as a difference.
    pub cpu_ticks: u64,
    /// Threads in this process (`num_threads`, field 20).
    ///
    /// The one optional field in this struct, and deliberately so. Every field above is load
    /// bearing — a process with no parsable start time cannot be safely terminated, so losing
    /// the whole row is the right answer there. A thread count is context. Making a process
    /// vanish from the list because one integer at the end of the line did not parse would
    /// hide something real to protect something incidental.
    pub threads: Option<u32>,
}

/// Everything `CLeanux` knows about one process.
#[derive(Debug, Clone, PartialEq)]
pub struct ProcessInfo {
    pub pid: i32,
    pub ppid: i32,
    pub comm: String,
    pub uid: u32,
    pub start_time: u64,
    pub cpu_ticks: u64,
    /// Threads in this process, or `None` when the field did not parse. See [`ProcStat`].
    pub threads: Option<u32>,
    /// Resolved executable. `None` when the process belongs to another user (the kernel
    /// denies the readlink) or when it is a kernel thread (there is no executable at all).
    pub exe: Option<PathBuf>,
    pub cgroup: Option<String>,
    pub cmdline: Vec<String>,
    pub memory: Option<MemoryReading>,
}

impl ProcessInfo {
    /// Kernel threads have no executable **and** an empty command line.
    ///
    /// Both halves matter: a daemon owned by root also has no readable executable from an
    /// unprivileged process, but it does have a command line. Treating those as kernel
    /// threads would quietly hide half the system.
    #[must_use]
    pub fn is_kernel_thread(&self) -> bool {
        self.exe.is_none() && self.cmdline.is_empty()
    }

    /// The directory holding the executable, when it is specific enough to be a useful
    /// grouping signal.
    ///
    /// Shared bin directories are refused: `/usr/bin` holds hundreds of unrelated
    /// programs, so grouping by it would merge the entire system into one entry.
    #[must_use]
    pub fn private_exe_dir(&self) -> Option<&std::path::Path> {
        const SHARED_BIN_DIRS: &[&str] = &[
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
            "/usr/local/bin",
            "/usr/local/sbin",
            "/usr/libexec",
        ];

        let dir = self.exe.as_ref()?.parent()?;
        if SHARED_BIN_DIRS
            .iter()
            .any(|shared| dir == std::path::Path::new(shared))
        {
            return None;
        }
        Some(dir)
    }
}

/// Bytes a process has moved through the block layer, as counted in `/proc/<pid>/io`.
///
/// `read_bytes`/`write_bytes` and deliberately **not** `rchar`/`wchar`. The `char` counters
/// include everything served from the page cache, so a process re-reading a file it just
/// read shows as hammering the disk when the disk was never touched. These two count what
/// actually reached storage, which is what a user means by "disk activity".
///
/// The honest cost of that choice is the mirror image, and it is recorded as a known
/// limitation of this phase: a process doing heavy cached reads reads as near zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct IoCounters {
    pub read_bytes: u64,
    pub write_bytes: u64,
}

/// Where process facts come from.
///
/// The real implementation reads `/proc`; tests use a captured snapshot. Every method
/// returns `Option` because processes disappear between one read and the next — a process
/// list that panics when something exits mid-scan would be useless.
pub trait ProcSource {
    fn pids(&self) -> Vec<i32>;
    fn stat(&self, pid: i32) -> Option<ProcStat>;
    fn cgroup(&self, pid: i32) -> Option<String>;
    fn exe(&self, pid: i32) -> Option<PathBuf>;
    fn cmdline(&self, pid: i32) -> Option<Vec<String>>;
    fn memory(&self, pid: i32) -> Option<MemoryReading>;

    /// Block-layer byte counters, or `None` when the kernel denied the read.
    ///
    /// `/proc/<pid>/io` is `EACCES` for every process the caller does not own — on this
    /// developer's machine that is 72% of them. `None` therefore means "not permitted to
    /// look", which is a different fact from zero and must never be rendered as one.
    fn io(&self, pid: i32) -> Option<IoCounters>;

    /// How many file descriptors the process holds, or `None` when the read was denied.
    ///
    /// The same `EACCES` applies as for [`ProcSource::io`], and `Some(0)` is again a
    /// different answer from `None`.
    fn fd_count(&self, pid: i32) -> Option<usize>;

    /// The socket inodes this process holds open.
    ///
    /// An empty vector covers both "holds no sockets" and "the directory could not be
    /// read". That conflation is deliberate and safe *here* because attribution is
    /// additive: an inode nobody claims stays unattributed and is reported as such, rather
    /// than being attributed to the wrong process.
    fn socket_inodes(&self, pid: i32) -> Vec<u64>;

    /// Collects every process into [`ProcessInfo`], skipping any that vanish mid-scan.
    fn snapshot(&self) -> Vec<ProcessInfo> {
        self.pids()
            .into_iter()
            .filter_map(|pid| {
                let stat = self.stat(pid)?;
                Some(ProcessInfo {
                    pid: stat.pid,
                    ppid: stat.ppid,
                    comm: stat.comm,
                    uid: stat.uid,
                    start_time: stat.start_time,
                    cpu_ticks: stat.cpu_ticks,
                    threads: stat.threads,
                    exe: self.exe(pid),
                    cgroup: self.cgroup(pid),
                    cmdline: self.cmdline(pid).unwrap_or_default(),
                    memory: self.memory(pid),
                })
            })
            .collect()
    }
}

/// Parses the fields we need out of a `/proc/<pid>/stat` line.
///
/// The `comm` field is wrapped in parentheses and may itself contain spaces or
/// parentheses, so the fields after it can only be located by scanning to the **last**
/// closing parenthesis. Splitting the line on whitespace, the obvious approach, breaks on
/// any process whose name contains a space — and "Isolated Web Co" is exactly that.
// `pid` and `ppid` are proc(5)'s own names for these two fields, not a pair of names this
// function chose and could make more distinct.
#[allow(clippy::similar_names)]
#[must_use]
pub fn parse_stat(line: &str, uid: u32) -> Option<ProcStat> {
    let open = line.find('(')?;
    let close = line.rfind(')')?;
    if close < open {
        return None;
    }

    let pid: i32 = line[..open].trim().parse().ok()?;
    let comm = line[open + 1..close].to_string();

    // Fields after comm, 1-indexed as in proc(5): field 3 is state, 4 ppid, 22 starttime.
    // `rest` starts at field 3, so proc(5)'s field N is `rest[N - 3]`.
    let rest: Vec<&str> = line[close + 1..].split_whitespace().collect();
    let ppid: i32 = rest.get(1)?.parse().ok()?;
    let start_time: u64 = rest.get(19)?.parse().ok()?;
    // utime and stime, fields 14 and 15 in proc(5).
    let cpu_ticks: u64 = rest.get(11)?.parse::<u64>().ok()? + rest.get(12)?.parse::<u64>().ok()?;
    // num_threads, field 20 — already on the line every other field here comes from, so the
    // thread count costs no extra read. `?`-free on purpose: see the field's doc comment.
    let threads: Option<u32> = rest.get(17).and_then(|field| field.parse().ok());

    Some(ProcStat {
        pid,
        ppid,
        comm,
        uid,
        start_time,
        cpu_ticks,
        threads,
    })
}

/// Extracts the real uid from the `Uid:` line of `/proc/<pid>/status`.
#[must_use]
pub fn parse_uid(status: &str) -> Option<u32> {
    status
        .lines()
        .find_map(|line| line.strip_prefix("Uid:"))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

/// Reads a memory figure, preferring PSS from `smaps_rollup` and falling back to RSS.
#[must_use]
pub fn parse_memory(smaps_rollup: Option<&str>, status: Option<&str>) -> Option<MemoryReading> {
    if let Some(rollup) = smaps_rollup {
        if let Some(kb) = field_kilobytes(rollup, "Pss:") {
            return Some(MemoryReading {
                kilobytes: kb,
                kind: MemoryKind::Pss,
            });
        }
    }

    // smaps_rollup is unreadable for processes we do not own; VmRSS in status still is.
    let kb = field_kilobytes(status?, "VmRSS:")?;
    Some(MemoryReading {
        kilobytes: kb,
        kind: MemoryKind::Rss,
    })
}

/// Reads the two block-layer counters out of `/proc/<pid>/io`.
///
/// Both are required. A file holding only `rchar`/`wchar` is not the file this expects, and
/// filling the missing half with zero would report a writing process as idle.
#[must_use]
pub fn parse_io(text: &str) -> Option<IoCounters> {
    Some(IoCounters {
        read_bytes: field_value(text, "read_bytes:")?,
        write_bytes: field_value(text, "write_bytes:")?,
    })
}

fn field_value(text: &str, prefix: &str) -> Option<u64> {
    text.lines()
        .find_map(|line| line.trim().strip_prefix(prefix))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}

fn field_kilobytes(text: &str, prefix: &str) -> Option<u64> {
    text.lines()
        .find_map(|line| line.strip_prefix(prefix))?
        .split_whitespace()
        .next()?
        .parse()
        .ok()
}
