//! Walking a directory tree once, and reporting where the space actually went.
//!
//! Phase 8's viewer answers a question most "cleaners" only pretend to answer, so the rules
//! that make the answer *honest* are part of this crate rather than of the UI:
//!
//! 1. **Disk usage and apparent size are different numbers, and both are reported.**
//!    `st_blocks * 512` is what the filesystem actually handed out; `st_size` is what the file
//!    claims. Sparse files and small files on a 4 KiB-block filesystem disagree, sometimes by
//!    orders of magnitude. Deleting frees the first number, so that is the one to sort by.
//! 2. **Hard links are counted once.** A second path to an inode already seen in this walk adds
//!    nothing, and both paths are flagged so a directory is not quietly under-reported instead.
//! 3. **Symlinks are measured, never followed.** A link is its own small entry; a link to `/`
//!    cannot inflate a folder to the size of the disk.
//! 4. **Filesystem boundaries are not crossed by default.** Another `st_dev` is another disk;
//!    counting it into this one produces a number about nothing. Such entries are listed as
//!    mount points, excluded from the total, and named in the summary.
//! 5. **What could not be read is reported, not zeroed.** An unreadable directory is counted and
//!    flagged. A silent zero would be a false statement about the system.
//! 6. **A scan can be cancelled, and a cancelled scan says so.** The partial tree is returned
//!    labelled; the caller must not present it as complete.
//!
//! Everything takes its root as a parameter — no `$HOME`, no `/proc` assumptions — so the tests
//! in `tests/phase-8/` run against temporary trees they build themselves.
//!
//! Since Phase 18A the walk reads on several threads, because `stat(2)` is where a scan spends
//! its time. That buys speed and must not buy ambiguity: rules 2, 4 and 5 above all depend on
//! *which path the walk reached first*, so none of them run on a reader thread. The threads
//! collect raw facts; a single-threaded fold applies every order-sensitive rule afterwards, in
//! one fixed order. Two scans of the same tree therefore return byte-identical results, and the
//! answer never depends on which core happened to be free.

pub mod disk_type;
pub mod diskstats;
pub mod mounts;

pub use disk_type::{classify as classify_disk_medium, DiskMedium};
pub use diskstats::{parse_diskstats, DiskIoSampler, DiskRate};

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, PoisonError};

use serde::Serialize;

use std::os::unix::fs::MetadataExt;

/// A block count is reported in 512-byte units by `stat(2)`, regardless of the filesystem's
/// own block size.
const BYTES_PER_BLOCK: u64 = 512;

/// How many unreadable paths are kept as examples. The count is exact; the list is a sample,
/// because a scan of `/` as an unprivileged user produces thousands.
const MAX_UNREADABLE_EXAMPLES: usize = 10;

/// Upper bound on the threads the reading pass uses, however many cores the machine reports.
///
/// The pass is bound by `stat(2)` latency rather than by arithmetic, so throughput climbs with
/// concurrency and then flattens. Measured over 753,000 entries on a 14-core machine, warm cache:
///
/// | threads | 1 | 2 | 4 | 6 | 8 | 12 | 14 |
/// |---|---|---|---|---|---|---|---|
/// | seconds | 3.05 | 1.68 | 1.10 | 0.87 | 0.77 | 0.69 | 0.67 |
///
/// The cap is 8 rather than "all of them" as a deliberate trade: it gives 4.0× of an available
/// 4.5×, and the last 13% is not worth a background cleaner pinning every core of a machine
/// somebody is trying to use. It is a ceiling, not a floor — a 2-core machine spawns 2.
const MAX_READERS: usize = 8;

/// What one entry in the tree is. The distinction is what lets the UI explain a zero instead of
/// just showing one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryKind {
    Directory,
    File,
    Symlink,
    /// A directory on a *different* filesystem. Not descended into, not counted.
    MountPoint,
}

/// One node of a completed walk.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DiskEntry {
    /// What the UI shows: the entry's own name, never a full path.
    pub name: String,
    /// The exact path this node stands for.
    pub path: PathBuf,
    pub kind: EntryKind,
    /// `st_blocks * 512`, summed over everything counted beneath this node.
    pub disk_bytes: u64,
    /// `st_size`, summed the same way.
    pub apparent_bytes: u64,
    /// Files and directories beneath this node. Zero for anything that is not a directory.
    pub entry_count: u64,
    /// This directory could not be entered, so what it holds is unknown — not zero.
    pub unreadable: bool,
    /// This inode has more than one path. Counted at whichever path this walk reached first.
    pub hard_linked: bool,
    /// True when this entry's own size was *not* added to the totals: a second hard link, or a
    /// mount point on another filesystem.
    pub excluded_from_total: bool,
    /// Only directories have children.
    pub children: Vec<DiskEntry>,
}

impl DiskEntry {
    fn leaf(name: String, path: PathBuf, kind: EntryKind) -> Self {
        DiskEntry {
            name,
            path,
            kind,
            disk_bytes: 0,
            apparent_bytes: 0,
            entry_count: 0,
            unreadable: false,
            hard_linked: false,
            excluded_from_total: false,
            children: Vec::new(),
        }
    }
}

/// Everything about the walk that is not a size: what it skipped, what it could not read, and
/// whether it finished at all.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanSummary {
    pub root: PathBuf,
    pub disk_bytes: u64,
    pub apparent_bytes: u64,
    pub entries_seen: u64,
    pub unreadable_count: u64,
    pub unreadable_examples: Vec<PathBuf>,
    pub hard_links_deduplicated: u64,
    pub crossed_mounts_skipped: Vec<PathBuf>,
    /// The walk stopped early. The tree below is partial, and must be labelled as such.
    pub cancelled: bool,
}

/// A finished (or cancelled) walk: the summary, and the tree it produced.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Scan {
    pub summary: ScanSummary,
    pub tree: DiskEntry,
}

/// Why a scan never started. Every one of these is a caller mistake, not a walk failure, so it
/// is an error rather than an empty result that would read as "this directory is empty".
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScanError {
    NotFound(PathBuf),
    NotADirectory(PathBuf),
    Unreadable(PathBuf, String),
}

impl std::fmt::Display for ScanError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ScanError::NotFound(path) => write!(f, "{} does not exist", path.display()),
            ScanError::NotADirectory(path) => {
                write!(f, "{} is not a directory", path.display())
            }
            ScanError::Unreadable(path, cause) => {
                write!(f, "{} could not be read: {cause}", path.display())
            }
        }
    }
}

impl std::error::Error for ScanError {}

/// What a caller may vary about a walk. The default is the conservative reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct ScanOptions {
    /// Descend into directories on other filesystems. **Off by default** (`false`): their space
    /// is not this filesystem's space, and deleting there frees nothing here.
    pub cross_filesystems: bool,
}

/// The handle the caller keeps while a walk runs: cancel it, or read how far it has got.
///
/// Deliberately plain atomics rather than channels: the reading pass runs on several threads and
/// every one of them touches these three counters, but the only traffic is "stop" in one
/// direction and two monotonic counters in the other. Nothing here needs ordering, so nothing
/// here takes a lock.
#[derive(Debug, Default)]
pub struct ScanControl {
    cancelled: AtomicBool,
    entries_seen: AtomicU64,
    disk_bytes: AtomicU64,
}

impl ScanControl {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Asks the running walk to stop. It stops at the next entry, keeping what it has.
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }

    /// Clears the flag and the counters so the same control can drive the next scan.
    pub fn reset(&self) {
        self.cancelled.store(false, Ordering::Relaxed);
        self.entries_seen.store(0, Ordering::Relaxed);
        self.disk_bytes.store(0, Ordering::Relaxed);
    }

    /// `(entries seen, disk bytes counted)` so far.
    pub fn progress(&self) -> (u64, u64) {
        (
            self.entries_seen.load(Ordering::Relaxed),
            self.disk_bytes.load(Ordering::Relaxed),
        )
    }

    fn record(&self, disk_bytes: u64) {
        self.entries_seen.fetch_add(1, Ordering::Relaxed);
        self.disk_bytes.fetch_add(disk_bytes, Ordering::Relaxed);
    }
}

/// One directory as the reading pass found it: raw sizes, and nothing that depends on order.
///
/// The split between this and [`DiskEntry`] is the whole reason several threads can read a tree
/// without making the answer depend on which thread got there first. Everything an order-sensitive
/// rule touches — which of two hard links keeps the bytes, which unreadable paths end up in the
/// examples, the order of the skipped mount list — is left blank here and decided by the single
/// threaded fold, so two scans of the same tree return byte-identical results.
struct DirRecord {
    /// Name, path, kind, and every child that is *not* a directory, in `read_dir` order.
    /// Sizes are raw: a second hard link still carries its bytes at this point.
    node: DiskEntry,
    /// `(dev, ino)` for the directory itself and then for each child already flagged
    /// `hard_linked`, in that order — which is the order the fold consumes them in.
    link_keys: Vec<(u64, u64)>,
    /// Child directories, in `read_dir` order, as indices into the arena.
    subdirs: Vec<usize>,
    /// Children whose own `stat` failed. Counted when this record folds rather than when it was
    /// read, so the count and the examples do not depend on thread scheduling.
    unstatable: Vec<PathBuf>,
    /// False while this directory is only known to exist. A cancelled scan leaves these behind,
    /// and the fold skips them — exactly as the old single-threaded walk left unreached
    /// directories out of the tree entirely.
    walked: bool,
}

impl Default for DirRecord {
    fn default() -> Self {
        DirRecord {
            node: DiskEntry::leaf(String::new(), PathBuf::new(), EntryKind::Directory),
            link_keys: Vec::new(),
            subdirs: Vec::new(),
            unstatable: Vec::new(),
            walked: false,
        }
    }
}

impl DirRecord {
    /// A directory that has been seen and measured but not yet opened.
    fn discovered(name: String, path: PathBuf, meta: &std::fs::Metadata) -> Self {
        let mut node = DiskEntry::leaf(name, path, EntryKind::Directory);
        // A directory's own inode occupies space too, and on a tree of many small directories
        // that is not a rounding error.
        let (disk, apparent) = raw_size(meta, &mut node);
        node.disk_bytes = disk;
        node.apparent_bytes = apparent;

        // A key is pushed exactly when the node is flagged, because `deduplicate` consumes one
        // exactly when it is flagged and the two iterate in lockstep. Since 22E `raw_size` never
        // flags a directory, so this branch cannot fire — it stays as the *rule*, written the
        // same way here and at every other push site, rather than as a special case somebody
        // would have to notice was missing.
        let mut link_keys = Vec::new();
        if node.hard_linked {
            link_keys.push((meta.dev(), meta.ino()));
        }

        DirRecord {
            node,
            link_keys,
            ..DirRecord::default()
        }
    }
}

/// One directory waiting to be read, and the arena slot its record belongs in.
struct Job {
    slot: usize,
    path: PathBuf,
}

/// What the reader threads share: the queue, the arena, and how many are mid-directory.
///
/// `active` is what tells an idle thread the difference between "the tree is finished" and
/// "someone is about to hand me more work".
struct Readers {
    queue: Vec<Job>,
    records: Vec<DirRecord>,
    active: usize,
}

/// Walks `root` once and returns everything beneath it.
///
/// Errors only when the root itself cannot be used. Anything unreadable *inside* the tree is
/// part of the result, because a scan that fails on the first permission-denied directory is
/// useless on a real system, and one that hides it is dishonest.
///
/// The walk is two passes. The first reads the tree on several threads, because `stat(2)` is
/// where a scan spends most of its time and waiting for one answer at a time leaves a machine
/// idle. The second folds what they read into the tree on one thread, in a fixed order, because
/// every rule that could make the answer ambiguous lives there.
///
/// # Errors
///
/// Returns [`ScanError::NotFound`] or [`ScanError::Unreadable`] if `root`'s own metadata
/// cannot be read, or [`ScanError::NotADirectory`] if `root` exists but is not a directory.
///
/// # Panics
///
/// Never in practice. The fold keeps its own frame stack rather than recursing, and its one
/// `expect` pops a frame only inside a branch that has just observed the same stack as non-empty,
/// so the popped value can never be absent. A reader thread that panicked would poison the
/// queue; that case is handled rather than unwrapped, so the fold still runs on what was read.
pub fn scan(root: &Path, options: ScanOptions, control: &ScanControl) -> Result<Scan, ScanError> {
    let meta = std::fs::symlink_metadata(root).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => ScanError::NotFound(root.to_path_buf()),
        _ => ScanError::Unreadable(root.to_path_buf(), e.to_string()),
    })?;

    if !meta.is_dir() {
        return Err(ScanError::NotADirectory(root.to_path_buf()));
    }

    let mut records = read_tree(root, &meta, options, meta.dev(), control);

    let mut summary = ScanSummary {
        root: root.to_path_buf(),
        disk_bytes: 0,
        apparent_bytes: 0,
        entries_seen: 0,
        unreadable_count: 0,
        unreadable_examples: Vec::new(),
        hard_links_deduplicated: 0,
        crossed_mounts_skipped: Vec::new(),
        cancelled: control.is_cancelled(),
    };

    let tree = fold(&mut records, &mut summary);

    summary.disk_bytes = tree.disk_bytes;
    summary.apparent_bytes = tree.apparent_bytes;
    summary.entries_seen = tree.entry_count;

    Ok(Scan { summary, tree })
}

/// Pass one: read every directory beneath `root`, on as many threads as the machine allows.
///
/// Returns the arena, with the root at index 0. Nothing here writes to the summary and nothing
/// here applies the hard-link rule — see [`DirRecord`] for why.
fn read_tree(
    root: &Path,
    meta: &std::fs::Metadata,
    options: ScanOptions,
    root_device: u64,
    control: &ScanControl,
) -> Vec<DirRecord> {
    let first = DirRecord::discovered(display_name(root), root.to_path_buf(), meta);
    control.record(first.node.disk_bytes);

    let shared = Mutex::new(Readers {
        queue: vec![Job {
            slot: 0,
            path: root.to_path_buf(),
        }],
        records: vec![first],
        active: 0,
    });
    let ready = Condvar::new();

    let readers = std::thread::available_parallelism()
        .map_or(1, std::num::NonZeroUsize::get)
        .min(MAX_READERS);

    std::thread::scope(|scope| {
        for _ in 0..readers {
            scope.spawn(|| read_until_done(&shared, &ready, options, root_device, control));
        }
    });

    shared
        .into_inner()
        .unwrap_or_else(PoisonError::into_inner)
        .records
}

/// One reader thread: take a directory, read it without holding the lock, hand back what it
/// found, repeat until the queue is empty and no other thread is still working.
fn read_until_done(
    shared: &Mutex<Readers>,
    ready: &Condvar,
    options: ScanOptions,
    root_device: u64,
    control: &ScanControl,
) {
    loop {
        let job = {
            let mut readers = shared.lock().unwrap_or_else(PoisonError::into_inner);
            loop {
                // Cancelled, or nothing left to do: leave, and wake everyone still waiting so
                // they can reach the same conclusion instead of blocking on a queue that will
                // never be refilled.
                if control.is_cancelled() || (readers.queue.is_empty() && readers.active == 0) {
                    ready.notify_all();
                    return;
                }
                if let Some(job) = readers.queue.pop() {
                    readers.active += 1;
                    break job;
                }
                readers = ready.wait(readers).unwrap_or_else(PoisonError::into_inner);
            }
        };

        let found = read_directory(&job.path, options, root_device, control);

        let mut readers = shared.lock().unwrap_or_else(PoisonError::into_inner);
        let mut subdirs = Vec::with_capacity(found.subdirs.len());
        for (name, path, meta) in found.subdirs {
            let slot = readers.records.len();
            let record = DirRecord::discovered(name, path.clone(), &meta);
            control.record(record.node.disk_bytes);
            readers.records.push(record);
            readers.queue.push(Job { slot, path });
            subdirs.push(slot);
        }

        let record = &mut readers.records[job.slot];
        record.node.children = found.children;
        record.node.entry_count = found.entry_count;
        record.node.unreadable = found.unreadable;
        record.link_keys.extend(found.link_keys);
        record.unstatable = found.unstatable;
        record.subdirs = subdirs;
        record.walked = true;

        readers.active -= 1;
        ready.notify_all();
    }
}

/// One frame of the fold: a directory whose own numbers are settled, and the child directories
/// still to be folded into it.
struct FoldFrame {
    node: DiskEntry,
    subdirs: std::vec::IntoIter<usize>,
}

/// Pass two: turn the arena into the tree, on one thread, in one fixed order.
///
/// The order is the one the single-threaded walk used and the one the crate's rules are written
/// against: a directory's own inode, then its non-directory children in `read_dir` order, then
/// each subdirectory in full. That is what makes "the first path to a hard-linked inode keeps
/// the bytes" a statement with a single answer.
///
/// Iterative on purpose. A directory tree's depth is attacker-influenced in the general case,
/// and a two-thousand-level nesting should produce a slow scan, not a stack overflow.
fn fold(records: &mut [DirRecord], summary: &mut ScanSummary) -> DiskEntry {
    // Inodes already counted, so a second hard link to the same data adds nothing. Only
    // multiply-linked inodes go in.
    let mut seen_inodes: HashSet<(u64, u64)> = HashSet::new();
    let mut stack: Vec<FoldFrame> = vec![enter(records, 0, summary, &mut seen_inodes)];

    loop {
        let next = stack
            .last_mut()
            .expect("the loop returns as soon as the stack empties")
            .subdirs
            .next();

        if let Some(slot) = next {
            if !records[slot].walked {
                // Cancelled before this directory was reached. It is not in the tree at all,
                // rather than in it claiming to be empty.
                continue;
            }
            let frame = enter(records, slot, summary, &mut seen_inodes);
            stack.push(frame);
            continue;
        }

        let finished = finish(stack.pop().expect("the frame we just read from"));
        match stack.last_mut() {
            Some(parent) => absorb(&mut parent.node, finished),
            None => return finished,
        }
    }
}

/// Settles one directory's own numbers: the hard-link rule on itself and on each of its
/// non-directory children, what it could not read, and the mount points it refused to descend.
fn enter(
    records: &mut [DirRecord],
    slot: usize,
    summary: &mut ScanSummary,
    seen_inodes: &mut HashSet<(u64, u64)>,
) -> FoldFrame {
    let record = std::mem::take(&mut records[slot]);
    let mut node = record.node;
    let mut keys = record.link_keys.into_iter();

    deduplicate(&mut node, &mut keys, seen_inodes, summary);

    if node.unreadable {
        note_unreadable(summary, &node.path);
    }
    for path in record.unstatable {
        note_unreadable(summary, &path);
    }

    let mut disk = node.disk_bytes;
    let mut apparent = node.apparent_bytes;

    for child in &mut node.children {
        if child.kind == EntryKind::MountPoint {
            summary.crossed_mounts_skipped.push(child.path.clone());
            continue;
        }
        deduplicate(child, &mut keys, seen_inodes, summary);
        disk += child.disk_bytes;
        apparent += child.apparent_bytes;
    }

    node.disk_bytes = disk;
    node.apparent_bytes = apparent;

    FoldFrame {
        node,
        subdirs: record.subdirs.into_iter(),
    }
}

/// Everything one `read_dir` produced, with no reference to anything another thread can see.
struct Found {
    /// Files, symlinks and mount points, in `read_dir` order, with raw sizes.
    children: Vec<DiskEntry>,
    /// `(dev, ino)` for each of those children already flagged `hard_linked`, in the same order.
    link_keys: Vec<(u64, u64)>,
    /// Child directories to queue: name, path, and the metadata `read_dir` already paid for.
    subdirs: Vec<(String, PathBuf, std::fs::Metadata)>,
    /// Children whose own `stat` failed.
    unstatable: Vec<PathBuf>,
    /// How many non-directory children this directory has.
    entry_count: u64,
    /// The directory itself could not be opened.
    unreadable: bool,
}

/// Reads one directory: the syscall-bound half of a scan, and the only part that runs in
/// parallel. Deliberately takes no `&mut` to anything shared — the arguments are the walk's
/// fixed policy, and the atomics in `control` are the sole cross-thread traffic.
fn read_directory(
    path: &Path,
    options: ScanOptions,
    root_device: u64,
    control: &ScanControl,
) -> Found {
    let mut found = Found {
        children: Vec::new(),
        link_keys: Vec::new(),
        subdirs: Vec::new(),
        unstatable: Vec::new(),
        entry_count: 0,
        unreadable: false,
    };

    let Ok(entries) = std::fs::read_dir(path) else {
        found.unreadable = true;
        return found;
    };

    for entry in entries.flatten() {
        let child_path = entry.path();
        let Ok(child_meta) = std::fs::symlink_metadata(&child_path) else {
            found.unstatable.push(child_path);
            continue;
        };

        if child_meta.is_dir() {
            if !options.cross_filesystems && child_meta.dev() != root_device {
                let mut mount =
                    DiskEntry::leaf(display_name(&child_path), child_path, EntryKind::MountPoint);
                mount.excluded_from_total = true;
                found.entry_count += 1;
                found.children.push(mount);
                control.record(0);
                continue;
            }
            found
                .subdirs
                .push((display_name(&child_path), child_path, child_meta));
            continue;
        }

        // A plain file or a symlink: nothing below it, so this is all it will ever need.
        let kind = if child_meta.is_symlink() {
            EntryKind::Symlink
        } else {
            EntryKind::File
        };
        let mut child = DiskEntry::leaf(display_name(&child_path), child_path, kind);
        let (disk, apparent) = raw_size(&child_meta, &mut child);
        child.disk_bytes = disk;
        child.apparent_bytes = apparent;
        if child.hard_linked {
            found.link_keys.push((child_meta.dev(), child_meta.ino()));
        }

        found.entry_count += 1;
        found.children.push(child);
        control.record(disk);
    }

    found
}

/// One entry's size as `stat(2)` reports it, flagging the entry if its inode has other paths.
///
/// Whether those bytes are *counted* is not decided here: that depends on what the walk has
/// already seen, which is a question only the single-threaded fold can answer.
fn raw_size(meta: &std::fs::Metadata, node: &mut DiskEntry) -> (u64, u64) {
    // **Never a directory.** For a file, `nlink > 1` means what it looks like: the inode has
    // other paths, and the same bytes are reachable from somewhere else. For a directory it
    // means nothing of the sort — a directory's link count is `2 + its subdirectory count`,
    // `.` plus each child's `..` — so `nlink > 1` is structurally true of every directory on
    // the filesystem that has ever had a subdirectory. Before Phase 22E that was the whole
    // test, which is why every top-level folder in a home directory wore a "hard link" badge
    // that said nothing about any data being shared.
    node.hard_linked = node.kind != EntryKind::Directory && meta.nlink() > 1;
    (meta.blocks() * BYTES_PER_BLOCK, meta.size())
}

/// The hard-link rule, applied in fold order.
///
/// A multiply-linked inode is flagged on **every** path it is reached by, so the UI can say the
/// data also lives elsewhere; its bytes are kept only at the first one. Attributing them at every
/// path would let two directories each claim the same gigabyte.
fn deduplicate(
    node: &mut DiskEntry,
    keys: &mut std::vec::IntoIter<(u64, u64)>,
    seen_inodes: &mut HashSet<(u64, u64)>,
    summary: &mut ScanSummary,
) {
    if !node.hard_linked {
        return;
    }

    let Some(key) = keys.next() else {
        return;
    };

    if !seen_inodes.insert(key) {
        summary.hard_links_deduplicated += 1;
        node.excluded_from_total = true;
        node.disk_bytes = 0;
        node.apparent_bytes = 0;
    }
}

/// Sorts a finished directory's children the way the viewer shows them: biggest first, ties
/// broken by name so the order is stable between scans.
fn finish(frame: FoldFrame) -> DiskEntry {
    let mut node = frame.node;
    node.children.sort_by(|a, b| {
        b.disk_bytes
            .cmp(&a.disk_bytes)
            .then_with(|| a.name.cmp(&b.name))
    });
    node
}

/// Folds a finished child directory into its parent's totals.
fn absorb(parent: &mut DiskEntry, child: DiskEntry) {
    parent.disk_bytes += child.disk_bytes;
    parent.apparent_bytes += child.apparent_bytes;
    parent.entry_count += child.entry_count + 1;
    parent.children.push(child);
}

fn note_unreadable(summary: &mut ScanSummary, path: &Path) {
    summary.unreadable_count += 1;
    if summary.unreadable_examples.len() < MAX_UNREADABLE_EXAMPLES {
        summary.unreadable_examples.push(path.to_path_buf());
    }
}

/// The name to show for a path. A root like `/` has no file name, so it shows as itself.
fn display_name(path: &Path) -> String {
    path.file_name().map_or_else(
        || path.to_string_lossy().into_owned(),
        |name| name.to_string_lossy().into_owned(),
    )
}
