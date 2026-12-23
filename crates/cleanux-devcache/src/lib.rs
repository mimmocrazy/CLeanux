//! Finding forgotten Node.js, Rust and Python build/cache directories under `$HOME`.
//!
//! Phase 2's `cleanux-cleanup` scans one known directory at a time (`~/.cache`, Trash, apt's
//! archive cache) — a single `read_dir`, effectively instant. This crate is a different shape
//! of problem: `node_modules`, `target/` and `.venv`/`venv` directories can be anywhere under a
//! developer's home directory, at any depth, in any number of old projects. Finding them means
//! actually walking the tree — but a naive full walk of `$HOME` is exactly what this project's
//! own performance requirement rules out, so the walk here is bounded on two independent axes:
//!
//! - **Marker-stop**: the instant a directory is recognised as one of the three ecosystem
//!   markers, it is recorded and *not* descended into. A `node_modules` directory can be tens of
//!   thousands of files deep in its own dependency tree; there is nothing to find by continuing
//!   downward once the marker itself has been seen.
//! - **Max depth**: a hard backstop independent of marker-stop, in case a tree is deeply nested
//!   without ever hitting a marker (see [`ScanOptions`]).
//!
//! Nothing here needs elevated privilege — every path this crate ever reports lives under the
//! calling user's own `$HOME`, the same posture `cleanux-cleanup` documents for Cache and Trash.

use std::path::{Path, PathBuf};

use cleanux_concurrency::fan_out;
use serde::Serialize;

/// How many markers/global caches are sized at once. Each one's own walk is already
/// depth-capped ([`DEFAULT_MAX_DEPTH`]), so this bounds thread count, not walk depth.
const MAX_CONCURRENT_SIZES: usize = 64;

/// Which developer ecosystem a [`DevCacheItem`] belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DevEcosystem {
    Rust,
    Node,
    Python,
}

/// Whether an item is one project's own build/cache directory, or an ecosystem-wide cache
/// shared by every project (`~/.cargo/registry`, `~/.npm/_cacache`, `~/.cache/pip`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DevCacheScope {
    Project,
    Global,
}

/// One deletable build or cache directory.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct DevCacheItem {
    pub ecosystem: DevEcosystem,
    pub scope: DevCacheScope,
    /// Path relative to `$HOME`, `~/`-prefixed, e.g. `~/Projects/old-app/node_modules` or
    /// `~/.cargo/registry`. Never just the last path component: two different old projects both
    /// have a directory literally named `node_modules`, and only the full relative path tells
    /// them apart at a glance.
    pub name: String,
    /// The exact path that would be deleted. Nothing broader than this is ever removed.
    pub path: PathBuf,
    pub size_bytes: u64,
    /// The directory's own modification time, seconds since the Unix epoch. `None` when the
    /// platform could not report one — never a reason to hide the item, only to omit the detail.
    pub modified_unix: Option<i64>,
}

/// What a caller may vary about a walk. The default is the conservative reading.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScanOptions {
    /// How many `read_dir` levels below the scan root the walk will still open. A directory at
    /// exactly this depth is still read; its children are not. Depth is attacker-influenced in
    /// the general case (a maliciously deep symlink farm, though symlinked directories are never
    /// followed here regardless — see [`scan_projects`]), so this exists as a hard backstop
    /// independent of marker-stop, not just a performance nicety.
    pub max_depth: usize,
}

/// 12 levels below `$HOME` comfortably covers real project layouts (including a monorepo's
/// `packages/*/node_modules`) while keeping a scan bounded regardless of what marker-stop finds.
const DEFAULT_MAX_DEPTH: usize = 12;

impl Default for ScanOptions {
    fn default() -> Self {
        Self {
            max_depth: DEFAULT_MAX_DEPTH,
        }
    }
}

/// Directory names never worth descending into while looking for projects: XDG/application
/// state, VCS internals, and the ecosystems' own global caches. The global caches are scanned
/// in full, as single items, by [`scan_global_caches`] — walking into them here as if they were
/// a project tree would be slow and would double-report them.
const EXCLUDED_DIR_NAMES: &[&str] = &[
    ".cache",
    ".local",
    ".config",
    ".mozilla",
    ".thunderbird",
    ".var",
    ".npm",
    ".cargo",
    ".rustup",
    ".git",
    ".ssh",
    ".gnupg",
    ".docker",
    "snap",
    "Trash",
    ".wine",
    ".steam",
];

/// Walks `home` looking for `node_modules`, `target/` and `.venv`/`venv` directories.
///
/// Iterative on purpose, with an explicit stack rather than recursion — the same reasoning
/// `cleanux_disk`'s fold pass documents: tree depth is not something this scan controls, so a
/// pathological tree should produce a slow scan, never a stack overflow.
///
/// Symlinked directories are never followed: [`std::fs::DirEntry::file_type`] reports a
/// symlink's own type without dereferencing it, so a symlink pointing at a directory is neither
/// recognised as a marker nor pushed onto the walk stack.
#[must_use]
pub fn scan_projects(home: &Path, options: ScanOptions) -> Vec<DevCacheItem> {
    // Pass 1: walk and recognise markers only — no sizing here, so a slow `dir_size` on one
    // marker never delays the walk from finding the rest.
    let mut markers: Vec<(DevEcosystem, PathBuf)> = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(home.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        if depth > options.max_depth {
            continue;
        }

        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };

        for entry in entries.flatten() {
            let Ok(file_type) = entry.file_type() else {
                continue;
            };
            if !file_type.is_dir() {
                continue;
            }

            let path = entry.path();
            let file_name = entry.file_name();
            let name = file_name.to_string_lossy();

            if let Some(ecosystem) = recognise_marker(&dir, &path, &name) {
                markers.push((ecosystem, path));
                continue;
            }

            if EXCLUDED_DIR_NAMES.contains(&name.as_ref()) {
                continue;
            }

            stack.push((path, depth + 1));
        }
    }

    // Pass 2: size every marker found above, concurrently — independent I/O, no reason to
    // serialize it now that the walk that found them is done.
    let mut items: Vec<DevCacheItem> =
        fan_out(&markers, MAX_CONCURRENT_SIZES, |(ecosystem, path)| {
            devcache_item(home, *ecosystem, DevCacheScope::Project, path)
        });

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// Decides whether `path` (named `name`, living inside `parent`) is one of the three markers.
///
/// `target` and `venv` are both common words outside their ecosystem's meaning, so each gets a
/// cheap, cost-free-on-the-happy-path confirmation before being reported: a `target` next to a
/// `Cargo.toml`, a `venv`/`.venv` that actually looks like a virtualenv. `node_modules` needs no
/// such check — nothing else is ever named that.
fn recognise_marker(parent: &Path, path: &Path, name: &str) -> Option<DevEcosystem> {
    match name {
        "node_modules" => Some(DevEcosystem::Node),
        "target" if parent.join("Cargo.toml").is_file() => Some(DevEcosystem::Rust),
        ".venv" => Some(DevEcosystem::Python),
        "venv" if path.join("pyvenv.cfg").is_file() || path.join("bin/activate").is_file() => {
            Some(DevEcosystem::Python)
        }
        _ => None,
    }
}

/// The three ecosystem-wide caches, each scanned as a single item rather than broken down —
/// `cargo`/`npm`/`pip` all regenerate these wholesale on demand, so a partial deletion is not a
/// meaningful choice to offer.
#[must_use]
pub fn scan_global_caches(home: &Path) -> Vec<DevCacheItem> {
    let candidates: Vec<(DevEcosystem, PathBuf)> = [
        (DevEcosystem::Rust, home.join(".cargo").join("registry")),
        (DevEcosystem::Node, home.join(".npm").join("_cacache")),
        (DevEcosystem::Python, home.join(".cache").join("pip")),
    ]
    .into_iter()
    .filter(|(_, path)| path.exists())
    .collect();

    fan_out(&candidates, MAX_CONCURRENT_SIZES, |(ecosystem, path)| {
        devcache_item(home, *ecosystem, DevCacheScope::Global, path)
    })
}

fn devcache_item(
    home: &Path,
    ecosystem: DevEcosystem,
    scope: DevCacheScope,
    path: &Path,
) -> DevCacheItem {
    DevCacheItem {
        ecosystem,
        scope,
        name: display_name(home, path),
        path: path.to_path_buf(),
        size_bytes: dir_size(path),
        modified_unix: modified_unix(path),
    }
}

/// `path` relative to `home`, `~/`-prefixed. Falls back to the absolute path if `path` is not
/// actually under `home` (should not happen given how this crate builds paths, but a confident
/// wrong shortening would be worse than an honest full path).
fn display_name(home: &Path, path: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

fn modified_unix(path: &Path) -> Option<i64> {
    let modified = std::fs::symlink_metadata(path).ok()?.modified().ok()?;
    let secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    i64::try_from(secs).ok()
}

/// Iterative and depth-capped (at [`DEFAULT_MAX_DEPTH`], the same bound `scan_projects` walks
/// use), rather than recursive: a symlink cycle or a pathologically deep tree can no longer
/// blow the stack, only undercount past the cap. Symlink-safe throughout — `DirEntry::metadata`
/// does not follow a symlink, so a symlink's own size counts and its target's does not.
fn dir_size(path: &Path) -> u64 {
    let Ok(root_meta) = std::fs::symlink_metadata(path) else {
        return 0;
    };

    if !root_meta.is_dir() {
        return root_meta.len();
    }

    let mut total = 0u64;
    let mut stack: Vec<(PathBuf, usize)> = vec![(path.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };

        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else {
                continue;
            };

            if meta.is_dir() {
                if depth < DEFAULT_MAX_DEPTH {
                    stack.push((entry.path(), depth + 1));
                }
                continue;
            }

            total += meta.len();
        }
    }

    total
}
