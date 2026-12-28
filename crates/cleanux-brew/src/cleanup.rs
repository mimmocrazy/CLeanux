//! Old versions, downloads and logs that brew itself would clean up.
//!
//! `brew cleanup` works on everything at once: there is no way to ask it for some rows of the
//! list and not others.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{bytes_on_disk, Brew, CHANGE_TIMEOUT, READ_TIMEOUT};

/// What a row of the preview is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CleanupKind {
    /// An installed version that a newer one has replaced.
    OldVersion,
    /// A downloaded file, or another part of brew's cache.
    Download,
    /// Records of past builds.
    Log,
    /// A link in brew's folders that points to nothing.
    BrokenLink,
    /// A folder with nothing in it.
    EmptyFolder,
    /// Anything else brew names.
    Other,
}

/// One thing that goes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CleanupItem {
    pub kind: CleanupKind,
    /// The path as brew gives it.
    pub path: PathBuf,
    /// Set when only some old files inside `path` go, and the folder stays.
    pub files_inside: Option<u64>,
    /// Bytes on disk. `None` when brew does not say which files it means.
    pub size_bytes: Option<u64>,
}

/// Everything a cleanup would remove.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CleanupPreview {
    pub items: Vec<CleanupItem>,
}

impl CleanupPreview {
    /// The sizes that are known, added up.
    #[must_use]
    pub fn total_bytes(&self) -> u64 {
        self.items.iter().filter_map(|item| item.size_bytes).sum()
    }

    /// The first thing in `self` that `shown` did not hold.
    fn first_not_in(&self, shown: &Self) -> Option<&CleanupItem> {
        self.items.iter().find(|item| {
            !shown.items.iter().any(|seen| {
                seen.path == item.path
                    && match (seen.files_inside, item.files_inside) {
                        (None, None) => true,
                        (Some(seen), Some(now)) => now <= seen,
                        _ => false,
                    }
            })
        })
    }
}

/// What a cleanup did, checked on the disk afterwards.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CleanupReport {
    /// Bytes of the shown items that are gone.
    pub freed_bytes: u64,
    /// Shown items that are still there. Those with `files_inside` are not looked at, since
    /// their folder stays.
    pub left: Vec<PathBuf>,
    /// Brew's complaint, if it had one. Some items may be gone all the same.
    pub problem: Option<String>,
}

/// Reads what `brew cleanup --dry-run` prints.
///
/// Sizes are left empty. Lines that do not announce a removal are skipped.
///
/// # Errors
///
/// Returns an error when brew announces something in a form not known here. Skipping it would
/// mean removing something nobody was shown.
pub fn parse_cleanup(output: &str) -> Result<Vec<CleanupItem>, String> {
    let mut items = Vec::new();
    for line in output.lines() {
        // Headings, such as the one before a list of packages, start with an arrow.
        let text = line.strip_prefix("==> ").unwrap_or(line);
        let Some(announced) = text.strip_prefix("Would ") else {
            continue;
        };
        let item = |kind, path: &str, files_inside| CleanupItem {
            kind,
            path: PathBuf::from(path),
            files_inside,
            size_bytes: None,
        };
        let read = if let Some(path) = announced.strip_prefix("remove (broken link): ") {
            Some(item(CleanupKind::BrokenLink, path, None))
        } else if let Some(path) = announced.strip_prefix("remove (empty directory): ") {
            Some(item(CleanupKind::EmptyFolder, path, None))
        } else if let Some(rest) = announced.strip_prefix("remove: ") {
            // After the path comes its size, `(12 files, 3.4MB)`.
            rest.rsplit_once(" (")
                .filter(|(_, size)| size.ends_with(')'))
                .map(|(path, _)| item(CleanupKind::Other, path, None))
        } else if let Some(rest) = announced.strip_prefix("prune ") {
            rest.split_once(" from: ").and_then(|(count, path)| {
                let count = count.split(' ').next()?.parse().ok()?;
                Some(item(CleanupKind::Download, path, Some(count)))
            })
        } else {
            // `git clean`, which brew uses on its own old Ruby files: a path and nothing else.
            announced
                .strip_prefix("remove ")
                .map(|path| item(CleanupKind::Other, path, None))
        };
        items.push(read.ok_or_else(|| {
            format!("Homebrew would do something this version cannot show: {line}")
        })?);
    }
    Ok(items)
}

impl Brew {
    /// Everything `brew cleanup` would remove, with sizes. Removes nothing.
    ///
    /// Brew's own preview leaves out the downloaded files that no link in its cache names any
    /// more, although it deletes them, so they are added here. Not listed: empty lock files and
    /// two small indexes that brew rebuilds.
    ///
    /// # Errors
    ///
    /// Returns an error if brew cannot be run, fails, or announces something unknown.
    pub fn preview_cleanup(&self) -> Result<CleanupPreview, String> {
        let cache = PathBuf::from(self.run(&["--cache"], READ_TIMEOUT)?.trim());
        if !cache.is_absolute() {
            return Err("Homebrew did not say where its cache is".to_string());
        }
        let mut items = parse_cleanup(&self.run(&["cleanup", "--dry-run"], READ_TIMEOUT)?)?;

        let cellar = self.cellar();
        for item in &mut items {
            if item.kind == CleanupKind::Other {
                item.kind = if item.path.starts_with(&cellar) {
                    CleanupKind::OldVersion
                } else if item.path.starts_with(cache.join("Logs")) {
                    CleanupKind::Log
                } else if item.path.starts_with(&cache) {
                    CleanupKind::Download
                } else {
                    CleanupKind::Other
                };
            }
            if item.files_inside.is_none() && item.path.is_absolute() {
                item.size_bytes = bytes_on_disk(&item.path);
            }
        }
        let going: HashSet<PathBuf> = items.iter().map(|item| item.path.clone()).collect();
        for path in unnamed_downloads(&cache, &going) {
            items.push(CleanupItem {
                kind: CleanupKind::Download,
                size_bytes: bytes_on_disk(&path),
                path,
                files_inside: None,
            });
        }
        Ok(CleanupPreview { items })
    }

    /// Runs `brew cleanup`, if it would remove nothing beyond what `shown` holds.
    ///
    /// # Errors
    ///
    /// Returns an error, with nothing removed, if the second preview fails or finds something
    /// new. Once brew has started, its complaints are in the report instead.
    pub fn clean(&self, shown: &CleanupPreview) -> Result<CleanupReport, String> {
        let now = self.preview_cleanup()?;
        if let Some(item) = now.first_not_in(shown) {
            return Err(format!(
                "there is more to clean than was shown: {}",
                item.path.display()
            ));
        }
        if now.items.is_empty() {
            return Ok(CleanupReport {
                freed_bytes: 0,
                left: Vec::new(),
                problem: None,
            });
        }
        let problem = self.run(&["cleanup"], CHANGE_TIMEOUT).err();

        let mut freed_bytes = 0;
        let mut left = Vec::new();
        for item in now.items {
            if item.files_inside.is_some() || !item.path.is_absolute() {
                continue;
            }
            if std::fs::symlink_metadata(&item.path).is_ok() {
                left.push(item.path);
            } else {
                freed_bytes += item.size_bytes.unwrap_or(0);
            }
        }
        Ok(CleanupReport {
            freed_bytes,
            left,
            problem,
        })
    }
}

/// Files in `downloads` that nothing will name once the paths in `going` are removed.
///
/// Brew keeps each download under a long name there, with a readable link to it elsewhere in
/// the cache. The folders looked at are the ones brew looks at.
fn unnamed_downloads(cache: &Path, going: &HashSet<PathBuf>) -> Vec<PathBuf> {
    let mut candidates = Vec::new();
    for folder in ["", "Cask", "api/cask", "api/formula", "gh-actions-artifact"] {
        candidates.extend(children(&cache.join(folder)));
    }
    let mut folders = vec![cache.join("api-source")];
    while let Some(folder) = folders.pop() {
        for path in children(&folder) {
            if path.is_dir() && !path.is_symlink() {
                folders.push(path);
            } else {
                candidates.push(path);
            }
        }
    }
    let named: HashSet<PathBuf> = candidates
        .iter()
        .filter(|path| path.is_symlink() && !going.contains(*path))
        .filter_map(|path| path.canonicalize().ok())
        .collect();

    let mut unnamed: Vec<PathBuf> = children(&cache.join("downloads"))
        .into_iter()
        .filter(|path| !going.contains(path))
        .filter(|path| !path.canonicalize().is_ok_and(|real| named.contains(&real)))
        .collect();
    unnamed.sort();
    unnamed
}

fn children(folder: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(folder)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .collect()
}
