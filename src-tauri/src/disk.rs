//! The commands behind Phase 8's disk usage viewer.
//!
//! One walk produces one tree, and the tree stays **here**, in the backend: the UI asks for a
//! level at a time and gets it out of memory, so drilling down is instant, no directory is ever
//! walked twice, and a child's size can never contradict the total shown one level up. Sending
//! the whole tree to the frontend would mean serialising millions of nodes into JSON to render
//! a screenful of them.
//!
//! Deleting from here is confined twice over: to the scanned root, and to the user's own home
//! directory. Anything outside `$HOME` would need root, and the only route to root in this
//! project is a new [`cleanux_protocol::Action`] variant — which this phase deliberately does
//! not add, because "delete this path as root" is exactly the generic capability the permission
//! architecture exists to refuse. The helper and the `Action` enum are untouched by Phase 8.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use cleanux_disk::mounts::{parse_mounts, Filesystem};
use cleanux_disk::{
    classify_disk_medium, DiskEntry, EntryKind, Scan, ScanControl, ScanOptions, ScanSummary,
};
use serde::Serialize;

use crate::blocking::try_blocking;
use crate::paths::{confined_target, remove_item};

/// Where the kernel publishes the mount table.
const MOUNTS_PATH: &str = "/proc/mounts";

/// Where the kernel publishes block-device metadata, including `queue/rotational`.
const SYS_BLOCK_PATH: &str = "/sys/block";

/// A [`Filesystem`] plus the one thing it does not know about itself: what kind of medium it
/// physically sits on. Kept as a wrapper rather than a new field on `Filesystem` because
/// `cleanux_disk::mounts` has no opinion about `/sys/block` — every other field there comes
/// from `/proc/mounts` and `statvfs`, both already parameters of that module's own tests.
#[derive(Debug, Clone, Serialize)]
pub struct FilesystemView {
    #[serde(flatten)]
    pub filesystem: Filesystem,
    /// `"NVMe SSD"` / `"SSD"` / `"HDD"` / `"Disk"` — computed here, once, so the frontend never
    /// has to parse a device name like `/dev/nvme0n1p2` or `sdb1` itself.
    pub medium_label: String,
}

/// One entry as the UI sees it: everything about the node itself, and **no children**. The
/// child list arrives only when the user actually opens that directory.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EntryView {
    pub name: String,
    pub path: PathBuf,
    pub kind: EntryKind,
    pub disk_bytes: u64,
    pub apparent_bytes: u64,
    pub entry_count: u64,
    pub unreadable: bool,
    pub hard_linked: bool,
    pub excluded_from_total: bool,
    /// Whether opening this entry would show anything.
    pub child_count: usize,
    /// Why this entry cannot be deleted from here; `None` when it can. Set on a level's children,
    /// which are the only entries the UI offers a checkbox for.
    pub locked: Option<Locked>,
}

/// Why an entry can be looked at and not deleted.
///
/// The UI draws no checkbox on such a row, and [`validate_targets`] refuses it by the same
/// function ([`lock_on`]), so what can be ticked and what will be deleted are one answer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Locked {
    /// Not inside the home folder, or the home folder itself. Deleting it would need root.
    OutsideHome,
    /// Another filesystem (a drive, a network folder), or a folder holding one. The scan did not
    /// measure it, so the size shown would not be what goes.
    OtherFilesystem,
}

impl EntryView {
    fn of(entry: &DiskEntry) -> Self {
        EntryView {
            name: entry.name.clone(),
            path: entry.path.clone(),
            kind: entry.kind,
            disk_bytes: entry.disk_bytes,
            apparent_bytes: entry.apparent_bytes,
            entry_count: entry.entry_count,
            unreadable: entry.unreadable,
            hard_linked: entry.hard_linked,
            excluded_from_total: entry.excluded_from_total,
            child_count: entry.children.len(),
            locked: None,
        }
    }
}

/// One level of the tree, with the trail back to the root so the UI can render a breadcrumb
/// without keeping its own idea of where it is.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DiskLevel {
    pub entry: EntryView,
    /// The biggest children, at most the requested limit. They arrive biggest first.
    pub children: Vec<EntryView>,
    /// Everything past the limit, summed rather than listed.
    pub hidden: HiddenChildren,
    /// Root first, then each ancestor, ending with `entry` itself.
    pub breadcrumb: Vec<EntryView>,
}

/// Phase 61D.1. How many children a level lists before it starts summing instead.
///
/// A `node_modules` holds thousands of folders, and listing every one meant serialising them all
/// and handing the webview thousands of rows at once, which froze the window. Children arrive
/// biggest first, so the first 200 are the ones worth reading; the rest are a count and a size,
/// and the UI asks for more on request.
pub const DISK_LEVEL_LIMIT: usize = 200;

/// The ceiling on what the UI may ask for in one level. "Show more" pages up in steps of
/// [`DISK_LEVEL_LIMIT`]; this keeps a single request from bringing the freeze back.
pub const DISK_LEVEL_MAX: usize = 5_000;

/// The children a level did not list. `disk_bytes` and `apparent_bytes` leave out entries already
/// excluded from the folder's own total (hard links counted elsewhere, other mounts), so the
/// listed sizes plus these add up to the folder's size.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct HiddenChildren {
    pub count: usize,
    pub disk_bytes: u64,
    pub apparent_bytes: u64,
}

/// What a completed (or cancelled) scan hands back: the honesty summary, and the first level.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanResponse {
    pub summary: ScanSummary,
    pub level: DiskLevel,
    /// False when the scan was cancelled. A partial total must not be offered for deletion.
    pub complete: bool,
}

/// The last scan, and the control handle for the one that may be running.
pub struct DiskState {
    control: Arc<ScanControl>,
    running: AtomicBool,
    last: Mutex<Option<Scan>>,
}

impl DiskState {
    pub fn new() -> Self {
        DiskState {
            control: Arc::new(ScanControl::new()),
            running: AtomicBool::new(false),
            last: Mutex::new(None),
        }
    }

    /// Splits a delete request into the targets the last scan actually measured, **consuming
    /// that snapshot in the same lock hold** so the split and the consumption are one atomic
    /// step — mirrors `CleanupState::take_validated`. This is what closes two races the
    /// previous unconditional post-delete `*guard = None` left open: two concurrent deletes
    /// racing to validate against the same snapshot (only the one that observes it here, before
    /// either clears it, gets targets), and a fresh scan saved by a second thread while a first
    /// thread's delete is still running on disk (that fresh scan is never the one this call
    /// clears, because it clears the snapshot it validated against, not whatever is in the slot
    /// afterwards).
    ///
    /// No snapshot, or a cancelled one, or none of the requested paths in it, leaves the slot
    /// exactly as found. On success, the slot is cleared *before* any filesystem I/O runs —
    /// deliberately never restored afterwards even if the deletion then fails or only partly
    /// succeeds: the tree it described may already be wrong, so a fresh scan is required either
    /// way.
    fn take_validated_targets(
        &self,
        paths: &[PathBuf],
        canonical_home: &Path,
    ) -> Result<(Vec<(PathBuf, u64)>, usize), String> {
        let mut guard = self
            .last
            .lock()
            .map_err(|_| "the scan could not be read".to_string())?;
        let scan = guard.as_ref().ok_or("nothing has been scanned yet")?;

        let (targets, refused) = validate_targets(scan, paths, canonical_home)?;
        if !targets.is_empty() {
            *guard = None;
        }
        Ok((targets, refused))
    }
}

impl Default for DiskState {
    fn default() -> Self {
        Self::new()
    }
}

fn home_directory() -> PathBuf {
    std::env::var("HOME").map_or_else(|_| PathBuf::from("/root"), PathBuf::from)
}

/// Every real filesystem, with how full it is.
///
/// **The command this whole phase started from.** It was sync, so it ran on the thread that draws
/// the window, and it asks `statvfs` about every mount in `/proc/mounts`. One unreachable network
/// share or stalled FUSE daemon was enough for GNOME to offer "Force Quit / Wait" when the Disk
/// tab was opened. It is now async, and the probe underneath it is bounded and parallel — see
/// [`cleanux_disk::mounts::CAPACITY_BUDGET`].
///
/// [`cleanux_disk::mounts::list_filesystems`] itself treats an unreadable mount table as an
/// empty list — correct for a library whose contract is "the filesystems this table describes",
/// and pinned by that crate's own tests. That leaves this command with no way to tell "the
/// table said there is nothing" from "the table could not be read at all," so it checks the one
/// thing that actually distinguishes them: opening the mounts path before delegating. This has
/// to be an actual `open()` ([`std::fs::File::open`]), not [`std::fs::metadata`] — `stat()`
/// succeeds on a file the caller cannot read (permission is checked on `open`, not `stat`), so a
/// `metadata`-only check would silently miss a permission-denied mount table, exactly the "could
/// not be read at all" case this exists to catch. This is an honest degradation rather than a
/// security check: a race where the file vanishes or its permissions change between this open
/// and the library's own read just falls back to the old "empty" answer, which is fine here
/// since nothing destructive hangs off this result.
///
/// Split out from the `#[tauri::command]` wrapper, with the paths as parameters, so
/// `tests/phase-42/disk_dpkg_honest_failures.rs` can point it at a temporary mount table
/// instead of the real `/proc/mounts`.
pub fn list_filesystems_at(
    mounts_path: &Path,
    sys_block_path: &Path,
) -> Result<Vec<FilesystemView>, String> {
    std::fs::File::open(mounts_path)
        .map_err(|error| format!("could not read {}: {error}", mounts_path.display()))?;

    Ok(cleanux_disk::mounts::list_filesystems(mounts_path)
        .into_iter()
        .map(|filesystem| {
            let medium_label = classify_disk_medium(&filesystem.source, sys_block_path)
                .label()
                .to_string();
            FilesystemView {
                filesystem,
                medium_label,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn list_filesystems() -> Result<Vec<FilesystemView>, String> {
    try_blocking(|| list_filesystems_at(Path::new(MOUNTS_PATH), Path::new(SYS_BLOCK_PATH))).await
}

/// Walks a root once. `root` defaults to the user's home directory.
///
/// The walk runs on a blocking thread, so the window keeps painting and the Cancel button keeps
/// working while a large home directory is measured.
#[tauri::command]
pub async fn scan_disk(
    state: tauri::State<'_, Arc<DiskState>>,
    root: Option<PathBuf>,
) -> Result<ScanResponse, String> {
    if state.running.swap(true, Ordering::SeqCst) {
        return Err("a scan is already running".to_string());
    }

    let result = run_scan(&state, root).await;
    state.running.store(false, Ordering::SeqCst);
    result
}

async fn run_scan(state: &DiskState, root: Option<PathBuf>) -> Result<ScanResponse, String> {
    let root = root.unwrap_or_else(home_directory);
    let control = Arc::clone(&state.control);
    control.reset();

    let scan = tauri::async_runtime::spawn_blocking(move || {
        cleanux_disk::scan(&root, ScanOptions::default(), &control)
    })
    .await
    .map_err(|_| "the scan did not finish".to_string())?
    .map_err(|e| e.to_string())?;

    let response = level_response(&scan, None, DISK_LEVEL_LIMIT)?;

    *state
        .last
        .lock()
        .map_err(|_| "the previous scan could not be read".to_string())? = Some(scan);

    Ok(response)
}

/// The scan already in memory, if there is one, without touching the filesystem at all.
///
/// The tree has never been thrown away between tab switches — `disk_children` has always served
/// drill-downs from it. What was missing was any way to ask for the *top* of it, so a UI that had
/// been unmounted and remounted had no choice but to walk the whole home directory again to
/// redraw a screen the backend could already describe. `None` means nothing has been scanned yet,
/// which is a different statement from "this directory is empty" and is why this is an `Option`
/// rather than an error.
/// Async because rebuilding a level means walking a tree that can hold hundreds of thousands of
/// entries, behind a lock the running scan also takes. The `Result` wrapper is what Tauri
/// requires of an async command holding a borrowed argument, and it earns its place: a poisoned
/// lock now reads as an error instead of being flattened into "nothing has been scanned yet".
#[tauri::command]
pub async fn last_disk_scan(
    state: tauri::State<'_, Arc<DiskState>>,
) -> Result<Option<ScanResponse>, String> {
    let state = Arc::clone(&state);

    try_blocking(move || Ok(cached_response(&state.last))).await
}

/// The body of [`last_disk_scan`], with the stored scan as a parameter rather than reached
/// through `tauri::State` — the same reason [`delete_entries`] takes its scan: so the behaviour
/// can be tested without standing up an application.
fn cached_response(last: &Mutex<Option<Scan>>) -> Option<ScanResponse> {
    let guard = last.lock().ok()?;
    let scan = guard.as_ref()?;
    level_response(scan, None, DISK_LEVEL_LIMIT).ok()
}

/// Asks a running scan to stop. Harmless when nothing is running.
/// **Deliberately not async** (see `tests/phase-20/no_blocking_commands.rs`): one atomic store.
/// It also has to stay the fastest thing in the app — it is what a user presses when a scan is
/// taking too long.
#[tauri::command]
pub fn cancel_disk_scan(state: tauri::State<'_, Arc<DiskState>>) {
    state.control.cancel();
}

/// How far the running scan has got: `(entries seen, disk bytes counted)`.
/// **Deliberately not async** (see `tests/phase-20/no_blocking_commands.rs`): two atomic loads.
/// The UI polls this every 400 ms while a scan runs, and a round trip through a worker thread
/// would cost more than the read it is paying for.
#[tauri::command]
pub fn disk_scan_progress(state: tauri::State<'_, Arc<DiskState>>) -> (u64, u64) {
    state.control.progress()
}

/// One level of the stored tree. No filesystem access: this is the walk that already happened.
/// Async for the same reason as [`last_disk_scan`]: no filesystem is touched, but the tree walk
/// and the lock are both unbounded in the size of the last scan.
#[tauri::command]
pub async fn disk_children(
    state: tauri::State<'_, Arc<DiskState>>,
    path: PathBuf,
    limit: Option<usize>,
) -> Result<DiskLevel, String> {
    let state = Arc::clone(&state);
    let limit = level_limit(limit);

    try_blocking(move || {
        let guard = state
            .last
            .lock()
            .map_err(|_| "the scan could not be read".to_string())?;
        let scan = guard.as_ref().ok_or("nothing has been scanned yet")?;

        let response = level_response(scan, Some(&path), limit)?;
        Ok(response.level)
    })
    .await
}

/// What the caller asked for, held between one and [`DISK_LEVEL_MAX`]; nothing asked means the
/// default page.
fn level_limit(requested: Option<usize>) -> usize {
    requested
        .unwrap_or(DISK_LEVEL_LIMIT)
        .clamp(1, DISK_LEVEL_MAX)
}

/// Why `target`, the canonical form of the scanned `path`, may not be deleted.
fn lock_on(scan: &Scan, path: &Path, target: &Path, canonical_home: &Path) -> Option<Locked> {
    if !target.starts_with(canonical_home) || target == canonical_home {
        return Some(Locked::OutsideHome);
    }
    let holds_mount = |mount: &PathBuf| mount.starts_with(path);
    if scan.summary.crossed_mounts_skipped.iter().any(holds_mount) {
        return Some(Locked::OtherFilesystem);
    }
    None
}

/// The first `limit` children of `parent` as views, each with its lock, and the rest summed.
fn split_children(
    scan: &Scan,
    parent: &DiskEntry,
    limit: usize,
    canonical_home: Option<&Path>,
) -> (Vec<EntryView>, HiddenChildren) {
    let children = &parent.children;
    // Resolved once for the whole level: its children are names inside it, never followed.
    let place = parent.path.canonicalize().ok().zip(canonical_home);
    let lock = |child: &DiskEntry| match (&place, child.path.file_name()) {
        (Some((folder, home)), Some(name)) => lock_on(scan, &child.path, &folder.join(name), home),
        _ => Some(Locked::OutsideHome),
    };
    let shown = children
        .iter()
        .take(limit)
        .map(|child| EntryView {
            locked: lock(child),
            ..EntryView::of(child)
        })
        .collect();
    let hidden = children
        .iter()
        .skip(limit)
        .fold(HiddenChildren::default(), |mut sum, child| {
            sum.count += 1;
            if !child.excluded_from_total {
                sum.disk_bytes += child.disk_bytes;
                sum.apparent_bytes += child.apparent_bytes;
            }
            sum
        });
    (shown, hidden)
}

/// Builds the response for one level of a scan, defaulting to the root.
fn level_response(scan: &Scan, path: Option<&Path>, limit: usize) -> Result<ScanResponse, String> {
    let canonical_home = home_directory().canonicalize().ok();
    level_response_for(scan, path, limit, canonical_home.as_deref())
}

/// The body of [`level_response`], with the home directory as a parameter.
fn level_response_for(
    scan: &Scan,
    path: Option<&Path>,
    limit: usize,
    canonical_home: Option<&Path>,
) -> Result<ScanResponse, String> {
    let target = path.unwrap_or(scan.tree.path.as_path());
    let trail = trail_to(&scan.tree, target)
        .ok_or_else(|| format!("{} is not part of the last scan", target.display()))?;

    let entry = *trail.last().expect("the trail ends at the entry itself");
    let (children, hidden) = split_children(scan, entry, limit, canonical_home);

    Ok(ScanResponse {
        summary: scan.summary.clone(),
        level: DiskLevel {
            entry: EntryView::of(entry),
            children,
            hidden,
            breadcrumb: trail.iter().map(|node| EntryView::of(node)).collect(),
        },
        complete: !scan.summary.cancelled,
    })
}

/// Walks the stored tree from the root down to `target`, returning every node on the way.
///
/// Membership in this trail is what makes an entry deletable: it means the path really is one
/// the last scan measured and the user could have seen, not a string the caller made up.
fn trail_to<'a>(tree: &'a DiskEntry, target: &Path) -> Option<Vec<&'a DiskEntry>> {
    if !target.starts_with(&tree.path) {
        return None;
    }

    let mut trail = vec![tree];
    let mut current = tree;

    while current.path != target {
        let next = current
            .children
            .iter()
            .find(|child| target.starts_with(&child.path))?;
        trail.push(next);
        current = next;
    }

    Some(trail)
}

/// Deletes entries the last scan measured, confined to that scan's root **and** to `$HOME`.
///
/// Five refusals, all of them deliberate:
///
/// - nothing is deleted from a **cancelled** scan, because a partial tree may not show the item
///   that would have explained the size the user is acting on;
/// - nothing is deleted that the stored scan does not contain, so the caller cannot name a path
///   the user never saw;
/// - nothing is deleted outside `$HOME`, because outside it deletion needs root and this phase
///   adds no privileged action;
/// - nothing is deleted that is, or holds, another filesystem: the scan did not measure what is
///   on it, and emptying a mounted drive is not what "delete this folder" was shown to do;
/// - nothing is deleted that resolves outside the scanned root, via [`confined_target`].
///
/// Async because it removes files and directories: the one thing on this tab that is guaranteed
/// to take as long as the disk takes.
#[tauri::command]
pub async fn delete_disk_items(
    state: tauri::State<'_, Arc<DiskState>>,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    if paths.is_empty() {
        return Err("no items were selected".to_string());
    }

    let state = Arc::clone(&state);

    try_blocking(move || {
        let canonical_home = home_directory()
            .canonicalize()
            .map_err(|e| format!("your home directory is not accessible: {e}"))?;

        // The lock is held only long enough to validate the requested paths against the
        // stored tree AND, atomically in that same hold, consume the snapshot — never across
        // the filesystem deletion itself. Consuming it here rather than after `remove_targets`
        // returns is what makes two concurrent deletes and a delete racing a fresh scan safe:
        // see `DiskState::take_validated_targets`. There is no restoring the snapshot below,
        // on any outcome — a scan that already went through here describes a filesystem that
        // may now be wrong, so a fresh scan is required either way.
        let (targets, refused) = state.take_validated_targets(&paths, &canonical_home)?;
        let (targets, refused) = refuse_mounts(targets, refused, &mount_points(MOUNTS_PATH));

        remove_targets(targets, refused)
    })
    .await
}

/// The body of [`delete_disk_items`], with the scan and the home directory as parameters.
///
/// Parameters for the same reason `delete_trash_in` takes its root: so the boundary can be
/// tested against a temporary tree instead of the developer's own home. Composes
/// [`validate_targets`] and [`remove_targets`]; `delete_disk_items` itself calls the two
/// separately so it can release the scan lock between them. Test-only: production code goes
/// through `delete_disk_items` directly, but `tests/phase-8/disk_boundaries.rs` calls this
/// combined form to exercise the validation/removal boundary without touching the lock.
#[cfg(test)]
fn delete_entries(scan: &Scan, paths: &[PathBuf], canonical_home: &Path) -> Result<String, String> {
    let (targets, refused) = validate_targets(scan, paths, canonical_home)?;
    remove_targets(targets, refused)
}

/// Checks every requested path against the last scan and the home-directory boundary, without
/// touching the filesystem beyond the (cheap, metadata-only) canonicalisation already needed to
/// defeat a `..`/symlink escape. Returns the targets actually safe to delete, each paired with
/// the size the scan measured for it, plus how many were refused at this stage.
fn validate_targets(
    scan: &Scan,
    paths: &[PathBuf],
    canonical_home: &Path,
) -> Result<(Vec<(PathBuf, u64)>, usize), String> {
    if scan.summary.cancelled {
        return Err(
            "this scan was cancelled, so it is incomplete — run it again before deleting"
                .to_string(),
        );
    }

    let canonical_root = scan
        .tree
        .path
        .canonicalize()
        .map_err(|e| format!("{} is not accessible: {e}", scan.tree.path.display()))?;

    let mut targets = Vec::new();
    let mut refused = 0usize;

    for path in paths {
        let Some(entry) = trail_to(&scan.tree, path).and_then(|trail| trail.last().copied()) else {
            refused += 1;
            continue;
        };
        if entry.path != *path {
            refused += 1;
            continue;
        }

        let Some(target) = confined_target(path, &canonical_root) else {
            refused += 1;
            continue;
        };

        if lock_on(scan, path, &target, canonical_home).is_some() {
            refused += 1;
            continue;
        }

        targets.push((target, entry.disk_bytes));
    }

    Ok((without_nested(targets), refused))
}

/// Drops what goes with a folder already on the list: it would be counted, and its bytes added,
/// a second time.
fn without_nested(targets: Vec<(PathBuf, u64)>) -> Vec<(PathBuf, u64)> {
    let mut kept: Vec<(PathBuf, u64)> = Vec::with_capacity(targets.len());
    let mut sorted = targets;
    // Path order puts a folder right before everything inside it.
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    for target in sorted {
        let inside = kept
            .last()
            .is_some_and(|(top, _)| target.0.starts_with(top));
        if !inside {
            kept.push(target);
        }
    }
    kept
}

/// Every mount point in the table right now; empty when it cannot be read, which leaves the
/// scan's own list ([`lock_on`]) as the guard.
fn mount_points(mounts_path: &str) -> Vec<PathBuf> {
    // Lossy, so one oddly named mount does not hide all the others.
    std::fs::read(mounts_path)
        .map(|bytes| parse_mounts(&String::from_utf8_lossy(&bytes)))
        .unwrap_or_default()
        .into_iter()
        .map(|mount| mount.mount_point)
        .collect()
}

/// Refuses targets that hold a mount now. The scan's list misses two kinds: a drive mounted
/// since, and a bind mount, which shares the device number the scan tells filesystems apart by.
fn refuse_mounts(
    targets: Vec<(PathBuf, u64)>,
    refused: usize,
    mounts: &[PathBuf],
) -> (Vec<(PathBuf, u64)>, usize) {
    let before = targets.len();
    let kept: Vec<_> = targets
        .into_iter()
        .filter(|(target, _)| !mounts.iter().any(|mount| mount.starts_with(target)))
        .collect();
    let held = before - kept.len();
    (kept, refused + held)
}

/// Removes every validated target from disk. The slow part of a delete — the loop that
/// actually waits on the filesystem — kept separate from [`validate_targets`] so
/// [`delete_disk_items`] can run it with the scan lock already released.
fn remove_targets(targets: Vec<(PathBuf, u64)>, mut refused: usize) -> Result<String, String> {
    let mut count = 0usize;
    let mut bytes_freed = 0u64;

    for (target, disk_bytes) in targets {
        if remove_item(&target).is_ok() {
            count += 1;
            bytes_freed += disk_bytes;
        } else {
            refused += 1;
        }
    }

    if count == 0 {
        return Err(refusal_message(refused));
    }

    let message = format!("Deleted {count} item(s), freeing {bytes_freed} bytes");
    if refused > 0 {
        return Ok(format!("{message}. {refused} item(s) were refused."));
    }
    Ok(message)
}

fn refusal_message(refused: usize) -> String {
    if refused > 0 {
        "nothing was deleted: every item was outside your home directory, on another drive, \
         outside the scanned folder, or no longer there"
            .to_string()
    } else {
        "nothing was deleted".to_string()
    }
}

#[cfg(test)]
#[path = "../../tests/phase-8/disk_boundaries.rs"]
mod disk_boundaries;

#[cfg(test)]
#[path = "../../tests/phase-18a/disk_cache.rs"]
mod disk_cache;

#[cfg(test)]
#[path = "../../tests/phase-74b/disk_locks.rs"]
mod disk_locks;

#[cfg(test)]
#[path = "../../tests/phase-61d1/disk_level_limit.rs"]
mod disk_level_limit;
