//! Scanning what Phase 2's "transparent basic cleanup" can safely remove.
//!
//! Three categories, each a plain directory scan. Nothing here needs elevated privilege to
//! *read* — only deleting apt's archive cache needs the privileged helper (see
//! `cleanux_protocol::Action::DeleteAptArchives`), because that directory is root-owned.
//! Cache and Trash already belong to the user.
//!
//! Every function takes its root as a parameter rather than assuming `$HOME`-derived paths,
//! so tests run against fixture directories under `tests/phase-2/fixtures/` instead of a
//! real `~/.cache` or `~/.local/share/Trash`.

use std::path::{Path, PathBuf};

use cleanux_concurrency::fan_out;
use serde::Serialize;

/// How many entries' sizes are measured at once in [`scan_cache`]/[`scan_trash`]. Each entry's
/// own walk is already depth-capped ([`DIR_SIZE_MAX_DEPTH`]), so this bounds thread count, not
/// how deep any single walk goes.
const MAX_CONCURRENT_SIZES: usize = 64;

/// One deletable thing: a top-level cache directory, a trashed item, or a cached package.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CleanupItem {
    /// What the UI shows: a directory/file name, never a full path.
    pub name: String,
    /// The exact path that would be deleted. Nothing broader than this is ever removed.
    pub path: PathBuf,
    pub size_bytes: u64,
    /// Trash only: where the item was moved from before it was trashed.
    pub original_path: Option<String>,
    /// Trash only: when it was trashed, exactly as recorded in its `.trashinfo`.
    pub deleted_at: Option<String>,
}

/// Every top-level entry of the user's cache directory (`~/.cache` normally), each with its
/// total size.
///
/// Regenerable by definition: the XDG Base Directory spec is what gives `~/.cache` its
/// meaning, so listing everything under it — rather than picking a subset — is not a
/// judgement call, it is the definition of the directory.
#[must_use]
pub fn scan_cache(cache_root: &Path) -> Vec<CleanupItem> {
    let Ok(entries) = std::fs::read_dir(cache_root) else {
        return Vec::new();
    };

    let candidates: Vec<(PathBuf, String)> = entries
        .flatten()
        .map(|entry| {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            (path, name)
        })
        .collect();

    let mut items: Vec<CleanupItem> = fan_out(&candidates, MAX_CONCURRENT_SIZES, |(path, name)| {
        CleanupItem {
            name: name.clone(),
            size_bytes: dir_size(path),
            path: path.clone(),
            original_path: None,
            deleted_at: None,
        }
    });

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// Every entry in Trash (`~/.local/share/Trash` normally), pairing each file under
/// `files/` with the metadata recorded in its matching `info/<name>.trashinfo`.
///
/// A file is still listed even when its `.trashinfo` is missing or unreadable: the item
/// itself is real and deletable, so a metadata problem should hide only the extra detail,
/// never the item.
#[must_use]
pub fn scan_trash(trash_root: &Path) -> Vec<CleanupItem> {
    let files_dir = trash_root.join("files");
    let info_dir = trash_root.join("info");

    let Ok(entries) = std::fs::read_dir(&files_dir) else {
        return Vec::new();
    };

    let candidates: Vec<(PathBuf, String)> = entries
        .flatten()
        .map(|entry| {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            (path, name)
        })
        .collect();

    let mut items: Vec<CleanupItem> = fan_out(&candidates, MAX_CONCURRENT_SIZES, |(path, name)| {
        let size_bytes = dir_size(path);

        let info_path = info_dir.join(format!("{name}.trashinfo"));
        let (original_path, deleted_at) = std::fs::read_to_string(&info_path)
            .ok()
            .map_or((None, None), |text| parse_trashinfo(&text));

        CleanupItem {
            name: name.clone(),
            path: path.clone(),
            size_bytes,
            original_path,
            deleted_at,
        }
    });

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// Every cached `.deb`/`.udeb` file directly inside apt's archive directory — never
/// subdirectories: `partial/` holds in-progress downloads, which are not safe to remove.
#[must_use]
pub fn scan_apt_archives(archives_root: &Path) -> Vec<CleanupItem> {
    let Ok(entries) = std::fs::read_dir(archives_root) else {
        return Vec::new();
    };

    let mut items: Vec<CleanupItem> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let is_deb_package = path.extension().is_some_and(|ext| {
                ext.eq_ignore_ascii_case("deb") || ext.eq_ignore_ascii_case("udeb")
            });
            if !is_deb_package {
                return None;
            }
            let size_bytes = std::fs::metadata(&path).map_or(0, |m| m.len());
            Some(CleanupItem {
                name,
                path,
                size_bytes,
                original_path: None,
                deleted_at: None,
            })
        })
        .collect();

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// dnf's package-download cache (`/var/cache/dnf`, one subtree per repository plus metadata).
///
/// Unlike apt's flat `archives/` directory, dnf nests actual package files several levels
/// down — `<cache_root>/<repo-id>/packages/*.rpm` — with a sibling `repodata/` directory at
/// each repo holding non-package metadata caches. Rather than hardcoding that shape (which
/// isn't identical between dnf4 and dnf5, and some repos skip the `packages/` subdirectory
/// entirely), this walks the whole tree the same bounded, iterative way [`dir_size`] does,
/// and reports every `.rpm` file it finds anywhere in it — never anything else, so a stray
/// `repodata/*.xml.gz` or `*.solv` cache is never listed as deletable package cache.
#[must_use]
pub fn scan_dnf_cache(cache_root: &Path) -> Vec<CleanupItem> {
    let Ok(root_meta) = std::fs::symlink_metadata(cache_root) else {
        return Vec::new();
    };
    if !root_meta.is_dir() {
        return Vec::new();
    }

    let mut items = Vec::new();
    let mut stack: Vec<(PathBuf, usize)> = vec![(cache_root.to_path_buf(), 0)];

    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else {
            continue;
        };

        for entry in entries.flatten() {
            // `DirEntry::metadata` does not follow symlinks, so a symlink into or out of the
            // cache tree is reported for what it is, never traversed — the same symlink
            // handling `dir_size` relies on.
            let Ok(meta) = entry.metadata() else {
                continue;
            };

            let path = entry.path();

            if meta.is_dir() {
                if depth < DIR_SIZE_MAX_DEPTH {
                    stack.push((path, depth + 1));
                }
                continue;
            }

            if !meta.is_file() {
                continue;
            }

            let is_rpm = path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("rpm"));
            if !is_rpm {
                continue;
            }

            let name = entry.file_name().to_string_lossy().into_owned();
            items.push(CleanupItem {
                name,
                path,
                size_bytes: meta.len(),
                original_path: None,
                deleted_at: None,
            });
        }
    }

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// pacman's package-download cache (`/var/cache/pacman/pkg`).
///
/// Unlike dnf's per-repo-nested cache, pacman's is **flat** — one `*.pkg.tar.zst` (or the
/// older `*.pkg.tar.xz`) file per package build directly under the root, no per-repo
/// subdirectories — structurally identical to apt's `archives/` in this one respect. This
/// reuses [`scan_apt_archives`]'s flat `read_dir` shape, not [`scan_dnf_cache`]'s bounded
/// recursive walk, which this cache shape does not need.
pub fn scan_pacman_cache(cache_root: &Path) -> Vec<CleanupItem> {
    let Ok(entries) = std::fs::read_dir(cache_root) else {
        return Vec::new();
    };

    let mut items: Vec<CleanupItem> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_file() {
                return None;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            let is_pacman_package = name.ends_with(".pkg.tar.zst") || name.ends_with(".pkg.tar.xz");
            if !is_pacman_package {
                return None;
            }
            let size_bytes = std::fs::metadata(&path).map_or(0, |m| m.len());
            Some(CleanupItem {
                name,
                path,
                size_bytes,
                original_path: None,
                deleted_at: None,
            })
        })
        .collect();

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// Sums file sizes recursively. Symlinks are measured, not followed — `symlink_metadata`
/// reports the link itself — so a link to somewhere huge outside the tree cannot inflate
/// the figure.
/// The deepest a walk descends before giving up on that branch. A recursive walk with no
/// bound can blow the stack on a symlink cycle or a pathologically deep tree; an iterative
/// walk with this cap degrades to an undercount on the same input instead, which is the
/// tradeoff `cleanux-bigfiles::scan_big_files` and `cleanux-devcache::scan_projects` already
/// made for the same reason.
const DIR_SIZE_MAX_DEPTH: usize = 12;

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
            // `DirEntry::metadata` does not follow symlinks (unlike `Path::metadata`), so a
            // symlink here reports its own small size rather than the size of whatever it
            // points at — same semantics the recursive version had via `symlink_metadata`.
            let Ok(meta) = entry.metadata() else {
                continue;
            };

            if meta.is_dir() {
                if depth < DIR_SIZE_MAX_DEPTH {
                    stack.push((entry.path(), depth + 1));
                }
                continue;
            }

            total += meta.len();
        }
    }

    total
}

/// Reads `Path=` and `DeletionDate=` out of a `.trashinfo` file (freedesktop.org Trash
/// spec). `Path` is percent-encoded; it is decoded but not resolved, since it names where
/// the file *used to* live, not somewhere this process reads or writes.
fn parse_trashinfo(text: &str) -> (Option<String>, Option<String>) {
    let mut original_path = None;
    let mut deleted_at = None;

    for line in text.lines() {
        if let Some(value) = line.strip_prefix("Path=") {
            original_path = Some(percent_decode(value));
        } else if let Some(value) = line.strip_prefix("DeletionDate=") {
            deleted_at = Some(value.to_string());
        }
    }

    (original_path, deleted_at)
}

/// Decodes `%XX` escapes. Anything malformed is passed through as-is rather than dropped:
/// this is display text, not a path this process opens.
fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(byte) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}
