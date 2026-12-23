//! Reading processes from the real `/proc`.
//!
//! Deliberately thin: it turns files into the types in [`crate::source`] and nothing more.
//! Every judgement about what those facts mean lives in [`crate::grouping`], where it can
//! be tested against a captured snapshot.

use std::path::PathBuf;

use cleanux_net::socket_inode_from_link;

use crate::source::{
    parse_io, parse_memory, parse_stat, parse_uid, IoCounters, MemoryReading, ProcSource, ProcStat,
};

/// Reads from a `/proc` filesystem rooted at a given path.
#[derive(Debug, Clone)]
pub struct ProcfsSource {
    root: PathBuf,
}

impl Default for ProcfsSource {
    fn default() -> Self {
        Self::new("/proc")
    }
}

impl ProcfsSource {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    fn path(&self, pid: i32, file: &str) -> PathBuf {
        self.root.join(pid.to_string()).join(file)
    }

    fn read(&self, pid: i32, file: &str) -> Option<String> {
        // Bytes first: a process may name itself with invalid UTF-8, and must not vanish from the
        // list by doing so.
        let bytes = std::fs::read(self.path(pid, file)).ok()?;
        Some(String::from_utf8_lossy(&bytes).into_owned())
    }
}

impl ProcSource for ProcfsSource {
    fn pids(&self) -> Vec<i32> {
        let Ok(entries) = std::fs::read_dir(&self.root) else {
            return Vec::new();
        };

        entries
            .flatten()
            .filter_map(|entry| entry.file_name().to_str()?.parse::<i32>().ok())
            .collect()
    }

    fn stat(&self, pid: i32) -> Option<ProcStat> {
        let stat = self.read(pid, "stat")?;
        // The uid lives in status, not stat; without it we cannot tell whether terminating
        // this process needs elevation.
        let uid = self.read(pid, "status").and_then(|s| parse_uid(&s))?;
        parse_stat(&stat, uid)
    }

    fn cgroup(&self, pid: i32) -> Option<String> {
        self.read(pid, "cgroup")
    }

    fn exe(&self, pid: i32) -> Option<PathBuf> {
        // Fails with EACCES for other users' processes and ENOENT for kernel threads.
        // Both are ordinary, not errors worth surfacing.
        std::fs::read_link(self.path(pid, "exe")).ok()
    }

    fn cmdline(&self, pid: i32) -> Option<Vec<String>> {
        let raw = std::fs::read(self.path(pid, "cmdline")).ok()?;
        Some(split_nul(&raw))
    }

    fn memory(&self, pid: i32) -> Option<MemoryReading> {
        // smaps_rollup gives PSS but is denied for processes we do not own; status always
        // yields at least RSS.
        let rollup = self.read(pid, "smaps_rollup");
        let status = self.read(pid, "status");
        parse_memory(rollup.as_deref(), status.as_deref())
    }

    fn io(&self, pid: i32) -> Option<IoCounters> {
        // EACCES for anything the caller does not own. That is the common case, not an
        // error: `None` travels to the UI and is rendered as "cannot read", never as zero.
        parse_io(&self.read(pid, "io")?)
    }

    fn fd_count(&self, pid: i32) -> Option<usize> {
        // read_dir, not a stat of the directory: its link count says nothing useful about
        // how many descriptors are open.
        // flatten(), not count(): read_dir yields a Result per entry, and an entry that
        // errored — a descriptor closed mid-walk — is not a descriptor to report.
        Some(
            std::fs::read_dir(self.path(pid, "fd"))
                .ok()?
                .flatten()
                .count(),
        )
    }

    fn socket_inodes(&self, pid: i32) -> Vec<u64> {
        let Ok(entries) = std::fs::read_dir(self.path(pid, "fd")) else {
            return Vec::new();
        };

        entries
            .flatten()
            .filter_map(|entry| {
                // Every fd is a symlink; only the ones reading back as `socket:[N]` matter.
                let target = std::fs::read_link(entry.path()).ok()?;
                socket_inode_from_link(&target.to_string_lossy())
            })
            .collect()
    }
}

/// Splits a NUL-separated argument blob, dropping the trailing empty element.
#[must_use]
pub fn split_nul(raw: &[u8]) -> Vec<String> {
    raw.split(|byte| *byte == 0)
        .filter(|part| !part.is_empty())
        .map(|part| String::from_utf8_lossy(part).into_owned())
        .collect()
}
