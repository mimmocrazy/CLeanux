//! Dropping the page cache and deleting cached package files — the two actions that touch the
//! filesystem directly rather than through a package manager or systemd.

use cleanux_protocol::{
    is_apt_archive_file, is_dnf_cache_file, is_pacman_cache_file, ActionResult, Response,
    APT_ARCHIVES_ROOT, DNF_CACHE_ROOT, DROP_CACHES_PATH, PACMAN_CACHE_ROOT,
};

#[cfg(test)]
#[path = "../../../../tests/phase-63/helper_cache_files.rs"]
mod helper_cache_files;

#[cfg(test)]
#[path = "../../../../tests/phase-24j/remove_file_confined.rs"]
mod remove_file_confined_guard;

pub(crate) fn drop_page_cache() -> Response {
    let before = read_cached_kilobytes();

    // SAFETY: sync() takes no arguments, dereferences nothing the caller supplies, and has
    // no documented failure mode — it is always safe to call.
    unsafe { libc::sync() };

    if let Err(e) = std::fs::write(DROP_CACHES_PATH, b"1") {
        let reason = format!("could not write to {DROP_CACHES_PATH}: {e}");
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    let after = read_cached_kilobytes();
    crate::audit(&format!(
        "DROPPED page cache: {} KiB -> {} KiB",
        before.unwrap_or(0),
        after.unwrap_or(0)
    ));

    Response::Ok {
        result: ActionResult::PageCacheDropped {
            cached_before_kilobytes: before.unwrap_or(0),
            cached_after_kilobytes: after.unwrap_or(0),
        },
    }
}

/// Reads `Cached:` from `/proc/meminfo`, in kilobytes — the same field
/// `cleanux-procs::parse_summary` reads for the Home dashboard, parsed again here rather than
/// pulled in as a dependency: this crate runs as root and keeps its dependency list to what it
/// cannot do without, which a whole workspace crate is not for one field.
///
/// `None` when the line is missing or does not parse — the helper still completes the request
/// in that case, and [`drop_page_cache`] reports `0` rather than fail an action that otherwise
/// succeeded over a figure that is cosmetic to it.
fn read_cached_kilobytes() -> Option<u64> {
    let meminfo = std::fs::read_to_string("/proc/meminfo").ok()?;
    meminfo.lines().find_map(|line| {
        line.strip_prefix("Cached:")?
            .split_whitespace()
            .next()?
            .parse::<u64>()
            .ok()
    })
}

/// Deletes downloaded packages from apt's cache.
pub(crate) fn delete_apt_archives(paths: Vec<std::path::PathBuf>) -> Response {
    delete_cached_packages(&paths, APT_ARCHIVES_ROOT, is_apt_archive_file)
}

/// Deletes downloaded packages from dnf's cache, which is nested by repository.
pub(crate) fn delete_dnf_cache(paths: Vec<std::path::PathBuf>) -> Response {
    delete_cached_packages(&paths, DNF_CACHE_ROOT, is_dnf_cache_file)
}

/// Deletes downloaded packages from pacman's cache, which is flat like apt's.
pub(crate) fn delete_pacman_cache(paths: Vec<std::path::PathBuf>) -> Response {
    delete_cached_packages(&paths, PACMAN_CACHE_ROOT, is_pacman_cache_file)
}

/// Deletes the files in `paths` that resolve to a package file inside `root`.
///
/// Both halves were already checked by `Action::validate`. They are checked again here, against
/// the path about to be removed, because this is the root binary.
fn delete_cached_packages(
    paths: &[std::path::PathBuf],
    root: &str,
    is_package_file: fn(&std::path::Path) -> bool,
) -> Response {
    let Ok(root) = std::path::Path::new(root).canonicalize() else {
        return Response::Failed {
            reason: format!("{root} is not accessible"),
        };
    };

    let mut count = 0usize;
    let mut bytes_freed = 0u64;

    for path in paths {
        let canonical = match path.canonicalize() {
            Ok(p) => p,
            Err(e) => {
                crate::audit(&format!("SKIPPED {}: cannot resolve: {e}", path.display()));
                continue;
            }
        };

        let Ok(relative) = canonical.strip_prefix(&root) else {
            crate::audit(&format!(
                "REFUSED {}: not inside {}",
                canonical.display(),
                root.display()
            ));
            continue;
        };
        if !is_package_file(relative) {
            crate::audit(&format!(
                "REFUSED {}: not a cached package file",
                canonical.display()
            ));
            continue;
        }

        let size = std::fs::metadata(&canonical).map(|m| m.len()).unwrap_or(0);

        match remove_file_confined(&canonical) {
            Ok(()) => {
                crate::audit(&format!("DELETED {} ({size} bytes)", canonical.display()));
                count += 1;
                bytes_freed += size;
            }
            Err(e) => {
                crate::audit(&format!("FAILED to delete {}: {e}", canonical.display()));
            }
        }
    }

    if count == 0 {
        return Response::Failed {
            reason: "no files were deleted".to_string(),
        };
    }

    Response::Ok {
        result: ActionResult::Deleted { count, bytes_freed },
    }
}

/// Removes `path` — already canonicalised and confirmed to resolve inside a package cache by
/// the caller — through a pinned parent-directory file descriptor
/// rather than [`std::fs::remove_file`]'s plain by-name lookup.
///
/// `remove_file` walks every path component fresh at the moment of the syscall, including the
/// parent directory — a canonicalised, containment-checked path does nothing to pin that walk
/// to the directory the check actually inspected. Opening the parent once, here, and removing
/// by name relative to that open descriptor (`unlinkat`) means the removal always targets the
/// exact directory the containment check approved, whatever the filesystem does in between.
/// An `fstatat` immediately before removal, through the same pinned descriptor and
/// `AT_SYMLINK_NOFOLLOW`, additionally refuses anything that is not a plain file by then — the
/// apt archives directory holds nothing else legitimately, so this costs nothing on the happy
/// path and closes off a swapped-in symlink as a target regardless of what it points to.
fn remove_file_confined(path: &std::path::Path) -> std::io::Result<()> {
    use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
    use std::os::unix::ffi::OsStrExt;

    let parent = path.parent().ok_or_else(|| {
        std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "path has no parent directory",
        )
    })?;
    let file_name = path.file_name().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "path has no file name")
    })?;

    let parent_c = std::ffi::CString::new(parent.as_os_str().as_bytes())
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;
    let name_c = std::ffi::CString::new(file_name.as_bytes())
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;

    // SAFETY: `parent_c` is a valid, NUL-terminated C string, live for the duration of this
    // call. O_DIRECTORY makes the call fail rather than silently open a non-directory;
    // O_NOFOLLOW refuses a parent that is itself a symlink; O_CLOEXEC keeps the descriptor from
    // leaking into a child process. The result is either a valid fd or -1/errno.
    let dir_fd = unsafe {
        libc::open(
            parent_c.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if dir_fd < 0 {
        return Err(std::io::Error::last_os_error());
    }
    // SAFETY: dir_fd is a valid, open, otherwise-unowned descriptor returned by `open` above,
    // exclusively owned by this binding from this point on — it closes via Drop on every return
    // path below, the same discipline `pidfd_open` uses.
    let dir_fd = unsafe { OwnedFd::from_raw_fd(dir_fd) };

    // SAFETY: `stat` is a plain-old-data struct; zero-initialising it is a valid state for
    // `fstatat` to write into.
    let mut stat: libc::stat = unsafe { std::mem::zeroed() };
    // SAFETY: dir_fd is valid and open for the duration of this call; name_c is a valid,
    // NUL-terminated C string; `stat` is a valid, appropriately-sized out-pointer.
    // AT_SYMLINK_NOFOLLOW means a symlink swapped in for the final component is inspected as
    // itself, not followed.
    let stat_result = unsafe {
        libc::fstatat(
            dir_fd.as_raw_fd(),
            name_c.as_ptr(),
            &mut stat,
            libc::AT_SYMLINK_NOFOLLOW,
        )
    };
    if stat_result != 0 {
        return Err(std::io::Error::last_os_error());
    }
    if stat.st_mode & libc::S_IFMT != libc::S_IFREG {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            format!("{} is not a regular file", path.display()),
        ));
    }

    // SAFETY: dir_fd is valid and open; name_c is a valid, NUL-terminated C string; flags is 0
    // (remove a file by name, not a directory — AT_REMOVEDIR is not passed).
    let unlink_result = unsafe { libc::unlinkat(dir_fd.as_raw_fd(), name_c.as_ptr(), 0) };
    if unlink_result != 0 {
        return Err(std::io::Error::last_os_error());
    }
    Ok(())
}
