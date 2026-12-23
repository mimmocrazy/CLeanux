//! Reading processes from a captured `/proc` snapshot.
//!
//! The grouping heuristics have to cope with real-world messiness — reparented helpers,
//! cgroups that name the wrong application, processes whose executable cannot be read.
//! Inventing that messiness by hand produces tests that agree with the implementation
//! rather than with reality, so the fixtures under `tests/phase-1/fixtures/` are a real
//! snapshot taken from a running desktop and anonymised.
//!
//! A snapshot mirrors `/proc`, one directory per pid, except that `exe` is a text file
//! holding the link target rather than a symlink — git does not preserve dangling symlinks
//! to paths that do not exist on the machine running the tests.

use std::path::PathBuf;

use cleanux_net::socket_inode_from_link;

use crate::procfs::split_nul;
use crate::source::{
    parse_io, parse_memory, parse_stat, parse_uid, IoCounters, MemoryReading, ProcSource, ProcStat,
};

/// Reads processes from a captured snapshot directory.
#[derive(Debug, Clone)]
pub struct FixtureSource {
    root: PathBuf,
}

impl FixtureSource {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    fn read(&self, pid: i32, file: &str) -> Option<String> {
        std::fs::read_to_string(self.root.join(pid.to_string()).join(file)).ok()
    }

    fn fd_dir(&self, pid: i32) -> PathBuf {
        self.root.join(pid.to_string()).join("fd")
    }
}

impl ProcSource for FixtureSource {
    fn pids(&self) -> Vec<i32> {
        let Ok(entries) = std::fs::read_dir(&self.root) else {
            return Vec::new();
        };

        let mut pids: Vec<i32> = entries
            .flatten()
            .filter_map(|entry| entry.file_name().to_str()?.parse::<i32>().ok())
            .collect();
        // Deterministic order keeps test failures reproducible.
        pids.sort_unstable();
        pids
    }

    fn stat(&self, pid: i32) -> Option<ProcStat> {
        let stat = self.read(pid, "stat")?;
        let uid = self.read(pid, "status").and_then(|s| parse_uid(&s))?;
        parse_stat(&stat, uid)
    }

    fn cgroup(&self, pid: i32) -> Option<String> {
        self.read(pid, "cgroup")
    }

    fn exe(&self, pid: i32) -> Option<PathBuf> {
        // Absent in the snapshot exactly where the readlink was denied or missing on the
        // real system: kernel threads and other users' processes.
        let target = self.read(pid, "exe")?;
        let trimmed = target.trim();
        if trimmed.is_empty() {
            return None;
        }
        Some(PathBuf::from(trimmed))
    }

    fn cmdline(&self, pid: i32) -> Option<Vec<String>> {
        let raw = std::fs::read(self.root.join(pid.to_string()).join("cmdline")).ok()?;
        Some(split_nul(&raw))
    }

    fn memory(&self, pid: i32) -> Option<MemoryReading> {
        let rollup = self.read(pid, "smaps_rollup");
        let status = self.read(pid, "status");
        parse_memory(rollup.as_deref(), status.as_deref())
    }

    fn io(&self, pid: i32) -> Option<IoCounters> {
        // Absent in the snapshot exactly where the real read was denied, which is how a
        // fixture can exercise the EACCES path without needing another user's process.
        parse_io(&self.read(pid, "io")?)
    }

    fn fd_count(&self, pid: i32) -> Option<usize> {
        Some(std::fs::read_dir(self.fd_dir(pid)).ok()?.count())
    }

    fn socket_inodes(&self, pid: i32) -> Vec<u64> {
        let Ok(entries) = std::fs::read_dir(self.fd_dir(pid)) else {
            return Vec::new();
        };

        let mut inodes: Vec<u64> = entries
            .flatten()
            .filter_map(|entry| {
                // A regular file holding the link target, for the same reason `exe` is one:
                // git does not preserve a dangling symlink to a path that will never exist
                // on the machine running the tests.
                let target = std::fs::read_to_string(entry.path()).ok()?;
                socket_inode_from_link(&target)
            })
            .collect();
        inodes.sort_unstable();
        inodes
    }
}
