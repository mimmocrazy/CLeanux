//! Finding large files under a fixed set of user-content folders — Downloads, Documents, Music,
//! Pictures, Videos, Desktop — that nobody has reviewed in a while.
//!
//! Unlike `cleanux-devcache`'s marker-stop walk, there is nothing here to recognise: any regular
//! file at or above the caller's threshold is a candidate, so every root is walked in full
//! (bounded by the same depth backstop `cleanux-devcache::scan_projects` uses) rather than
//! pruned at a marker.
//!
//! This crate does not decide *which* folders exist for a given user — it only walks the roots a
//! caller hands it. The XDG `user-dirs.dirs` file that decides where "Downloads" actually lives
//! is parsed by [`parse_user_dirs`], a pure function over the file's text, kept here so it stays
//! fixture-testable without touching a real `$HOME` or `~/.config` — the same separation
//! `cleanux-leftovers` already keeps between "what does snapd/flatpak say is installed" and "is
//! this directory a leftover".

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// The fixed set of folders this scan ever looks in. `Templates` and `PublicShare` — two more
/// folders XDG defines — are deliberately out of scope: `Templates` is rarely populated at all,
/// and `PublicShare` exists specifically for network sharing, a different risk profile from "a
/// personal folder someone forgot about".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BigFileFolder {
    Download,
    Documents,
    Music,
    Pictures,
    Videos,
    Desktop,
}

/// Every folder this scan covers, in a fixed order — iterated by the caller building the root
/// list, and by this crate's own tests.
pub const ALL_FOLDERS: [BigFileFolder; 6] = [
    BigFileFolder::Download,
    BigFileFolder::Documents,
    BigFileFolder::Music,
    BigFileFolder::Pictures,
    BigFileFolder::Videos,
    BigFileFolder::Desktop,
];

/// The folder name used when nothing in `user-dirs.dirs` names one — English, matching a
/// non-localised desktop, the same default XDG itself falls back to. Also the label
/// `CleanupView`'s rows show for where an item was found.
#[must_use]
pub fn default_folder_name(folder: BigFileFolder) -> &'static str {
    match folder {
        BigFileFolder::Download => "Downloads",
        BigFileFolder::Documents => "Documents",
        BigFileFolder::Music => "Music",
        BigFileFolder::Pictures => "Pictures",
        BigFileFolder::Videos => "Videos",
        BigFileFolder::Desktop => "Desktop",
    }
}

/// One file at or above the caller's size threshold, found under one of [`ALL_FOLDERS`].
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct BigFileItem {
    pub folder: BigFileFolder,
    /// Path relative to `$HOME`, `~/`-prefixed, e.g. `~/Downloads/ubuntu-22.04.iso` — never
    /// just the file name, since two folders can hold a file with the identical name.
    pub name: String,
    /// The exact path that would be deleted. Nothing broader than this is ever removed.
    pub path: PathBuf,
    pub size_bytes: u64,
    /// The file's own modification time, seconds since the Unix epoch. `None` when the platform
    /// could not report one — never a reason to hide the item, only to omit the detail.
    pub modified_unix: Option<i64>,
}

/// The key a `user-dirs.dirs` line names, e.g. `XDG_DOWNLOAD_DIR`.
fn xdg_key(folder: BigFileFolder) -> &'static str {
    match folder {
        BigFileFolder::Download => "XDG_DOWNLOAD_DIR",
        BigFileFolder::Documents => "XDG_DOCUMENTS_DIR",
        BigFileFolder::Music => "XDG_MUSIC_DIR",
        BigFileFolder::Pictures => "XDG_PICTURES_DIR",
        BigFileFolder::Videos => "XDG_VIDEOS_DIR",
        BigFileFolder::Desktop => "XDG_DESKTOP_DIR",
    }
}

/// Parses a `user-dirs.dirs`-style file: `KEY="value"` lines, `#`-comments, blank lines, in any
/// order. No shell evaluation — the only substitution performed is a literal leading `$HOME`
/// token, which is what every stock `user-dirs.dirs` actually contains
/// (`XDG_DOWNLOAD_DIR="$HOME/Downloads"`). A line that doesn't parse or names an unknown key is
/// skipped rather than guessed at; a value that isn't `$HOME`-relative is kept as the literal
/// path it names (a user may have pointed a folder somewhere else on purpose) — the caller
/// (`src-tauri/src/bigfiles.rs`) is the one that decides whether a resolved root outside `$HOME`
/// is in scope at all. A folder absent from the returned map is the caller's cue to fall back to
/// [`default_folder_name`].
#[must_use]
pub fn parse_user_dirs(contents: &str, home: &Path) -> HashMap<BigFileFolder, PathBuf> {
    let mut result = HashMap::new();

    for line in contents.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        let Some((key, raw_value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();

        let Some(folder) = ALL_FOLDERS.into_iter().find(|f| xdg_key(*f) == key) else {
            continue;
        };

        let value = raw_value.trim();
        let value = value.strip_prefix('"').unwrap_or(value);
        let value = value.strip_suffix('"').unwrap_or(value);

        let path = if value == "$HOME" {
            home.to_path_buf()
        } else if let Some(rest) = value.strip_prefix("$HOME/") {
            home.join(rest)
        } else {
            PathBuf::from(value)
        };

        result.insert(folder, path);
    }

    result
}

/// 12 levels below a root, matching `cleanux_devcache::ScanOptions`'s own default — deep enough
/// for a real folder structure, a hard backstop regardless of what the walk finds.
const MAX_DEPTH: usize = 12;

/// Walks every given root looking for regular files at or above `min_size_bytes`.
///
/// Iterative, with an explicit stack rather than recursion, for the same reason
/// `cleanux_devcache::scan_projects` is: tree depth is not something this scan controls, so a
/// pathological tree should produce a slow scan, never a stack overflow. Hidden entries (name
/// starting with `.`) are skipped at every level — the "excludes hidden folders" rule holds
/// regardless of how deep a hidden directory is nested. Symlinked entries are never followed:
/// [`std::fs::DirEntry::file_type`] reports a symlink's own type without dereferencing it, so a
/// symlinked directory is neither walked into nor reported as a file, and a symlinked file is
/// skipped outright rather than measuring a target it does not own.
#[must_use]
pub fn scan_big_files(
    roots: &[(BigFileFolder, PathBuf)],
    home: &Path,
    min_size_bytes: u64,
) -> Vec<BigFileItem> {
    let mut items = Vec::new();

    for (folder, root) in roots {
        let mut stack: Vec<(PathBuf, usize)> = vec![(root.clone(), 0)];

        while let Some((dir, depth)) = stack.pop() {
            if depth > MAX_DEPTH {
                continue;
            }

            let Ok(entries) = std::fs::read_dir(&dir) else {
                continue;
            };

            for entry in entries.flatten() {
                let file_name = entry.file_name();
                let name = file_name.to_string_lossy();
                if name.starts_with('.') {
                    continue;
                }

                let Ok(file_type) = entry.file_type() else {
                    continue;
                };

                let path = entry.path();

                if file_type.is_dir() {
                    stack.push((path, depth + 1));
                    continue;
                }

                if !file_type.is_file() {
                    // Symlinks (whatever they point at) and anything else — device nodes,
                    // sockets — are neither walked into nor reported.
                    continue;
                }

                let Ok(meta) = entry.metadata() else {
                    continue;
                };

                if meta.len() < min_size_bytes {
                    continue;
                }

                items.push(BigFileItem {
                    folder: *folder,
                    name: display_name(home, &path),
                    size_bytes: meta.len(),
                    modified_unix: modified_unix(&meta),
                    path,
                });
            }
        }
    }

    items.sort_by_key(|item| std::cmp::Reverse(item.size_bytes));
    items
}

/// `path` relative to `home`, `~/`-prefixed. Falls back to the absolute path if `path` is not
/// actually under `home` (should not happen given how roots are built, but a confident wrong
/// shortening would be worse than an honest full path).
fn display_name(home: &Path, path: &Path) -> String {
    match path.strip_prefix(home) {
        Ok(rest) => format!("~/{}", rest.display()),
        Err(_) => path.display().to_string(),
    }
}

fn modified_unix(meta: &std::fs::Metadata) -> Option<i64> {
    let modified = meta.modified().ok()?;
    let secs = modified
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_secs();
    i64::try_from(secs).ok()
}
