//! Deciding which path may actually be removed, and removing it without following a link.
//!
//! This lived inside [`crate::cleanup`] until Phase 8 needed the identical rules for the disk
//! usage viewer. It is shared rather than reimplemented on purpose: the two hardest bugs the
//! Phase 7 deep review found were both here — `Path::starts_with` answering `true` for an equal
//! path, and a symlink being canonicalised into its target before deletion — and a second copy
//! is a second chance to get them wrong again.
//!
//! Every caller re-validates paths through here even though they came from a scan this same
//! process performed. The app is unprivileged, but a confused deputy deleting the wrong file is
//! still a real failure mode.

use std::path::{Path, PathBuf};

/// Resolves one requested path to the item that may actually be removed, or `None`.
///
/// Three things have to be true, and the order matters:
///
/// 1. **The parent directory is canonicalised, not the item.** Canonicalising the item would
///    resolve it when it is itself a symlink, and deletion would then land on the *target*
///    while the dangling link stayed behind. Resolving the parent still defeats a symlinked
///    path component — the way `..` or a link planted mid-path would escape the root — while
///    leaving the last component exactly as the user reviewed it.
/// 2. **The parent sits inside the root** (or is the root itself).
/// 3. **The item is not the root.** `Path::starts_with` answers `true` for an equal path, so
///    a request naming the root would otherwise have passed the boundary check and taken the
///    whole directory with it. Nothing in this app ever offers a root as an item; the caller is
///    not trusted to have asked for the same thing the UI displayed.
pub(crate) fn confined_target(path: &Path, canonical_root: &Path) -> Option<PathBuf> {
    let name = path.file_name()?; // `.` and `..` have none: they cannot name an item.
    let parent = path.parent()?.canonicalize().ok()?;

    if !parent.starts_with(canonical_root) {
        return None;
    }

    let target = parent.join(name);
    if target == canonical_root {
        return None;
    }

    Some(target)
}

/// Removes one confined item, **never following a symlink**: a link is deleted as a link.
pub(crate) fn remove_item(target: &Path) -> std::io::Result<()> {
    let meta = std::fs::symlink_metadata(target)?;
    if meta.is_dir() {
        std::fs::remove_dir_all(target)
    } else {
        // Covers plain files and symlinks, including one pointing at a directory: what goes
        // is the entry the user reviewed, not whatever it happens to reference.
        std::fs::remove_file(target)
    }
}
