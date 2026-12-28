//! What filesystems exist, how big they are, and how much of them is left.
//!
//! Context, not decoration: "38 GB in your home directory" means one thing on a 1 TB disk and
//! something else on a 64 GB one, and a viewer that shows only the first number is inviting the
//! wrong conclusion.
//!
//! `/proc/mounts` is read from a path parameter so the parsing tests run against fixtures.
//! Capacity comes from `statvfs(3)`, which is the only thing here that touches the real system —
//! and the only thing here that can hang, which is why it is probed under a deadline.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use serde::Serialize;

/// How long every mount gets, together, to answer `statvfs`.
///
/// An unreachable NFS or CIFS share, a stalled FUSE daemon or a disk that has spun down can
/// leave `statvfs` blocked for tens of seconds, and the call cannot be interrupted. Waiting for
/// it on the thread that draws the window is what made GNOME offer "Force Quit / Wait", so the
/// wait is bounded here and the mounts that miss it are reported as unmeasured.
pub const CAPACITY_BUDGET: Duration = Duration::from_millis(750);

/// How many mounts are probed at once. Beyond this the table is walked in batches, so a machine
/// with a pathological mount list costs bounded threads rather than one per line.
const MAX_CONCURRENT_PROBES: usize = 64;

/// How big a filesystem is and how much of it is left.
///
/// Separate from [`Filesystem`] because it is the part that can be missing: the mount exists
/// either way, its size is what may be unknown.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
pub struct Capacity {
    pub total_bytes: u64,
    pub available_bytes: u64,
    /// Total minus free — including the reserved-for-root blocks, which are used up as far as
    /// this user is concerned.
    pub used_bytes: u64,
}

/// One mounted filesystem worth showing to a user thinking about disk space.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Filesystem {
    pub mount_point: PathBuf,
    /// The device or remote share behind it, as `/proc/mounts` spells it.
    pub source: String,
    pub fs_type: String,
    /// `None` when `statvfs` failed or did not answer inside [`CAPACITY_BUDGET`].
    ///
    /// The mount is still listed. A disk the app cannot measure is a fact about the machine the
    /// user is entitled to see — silently omitting it, which is what this module used to do,
    /// leaves them looking for space on a disk the app has decided not to mention.
    pub capacity: Option<Capacity>,
}

/// One raw line of `/proc/mounts`, before any judgement about whether to show it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountEntry {
    pub source: String,
    pub mount_point: PathBuf,
    pub fs_type: String,
}

/// Filesystem types that hold no disk space a user could reclaim: kernel interfaces, RAM-backed
/// mounts, and read-only images: the squashfs ones snap mounts for every installed revision, and
/// the ISO of a disc or an installer, which is full by construction.
///
/// A blocklist rather than an allowlist, deliberately: a filesystem type nobody thought of
/// should show up and be questioned, not silently vanish from the user's disk picture.
const PSEUDO_FILESYSTEMS: &[&str] = &[
    "autofs",
    "binfmt_misc",
    "bpf",
    "cgroup",
    "cgroup2",
    "configfs",
    "debugfs",
    "devpts",
    "devtmpfs",
    "efivarfs",
    "fuse.gvfsd-fuse",
    "fuse.portal",
    "fusectl",
    "hugetlbfs",
    "iso9660",
    "mqueue",
    "nsfs",
    "overlay",
    "proc",
    "pstore",
    "ramfs",
    "rpc_pipefs",
    "securityfs",
    "squashfs",
    "sysfs",
    "tmpfs",
    "tracefs",
];

/// Every real filesystem in `mounts_path`, with its capacity filled in from `statvfs`.
///
/// A mount whose capacity cannot be read is listed with `capacity: None` rather than shown as
/// zero or dropped: "0 bytes of 0" is a claim about the disk and would be a false one, but so is
/// leaving the disk out of the list entirely.
#[must_use]
pub fn list_filesystems(mounts_path: &Path) -> Vec<Filesystem> {
    list_filesystems_with(mounts_path, CAPACITY_BUDGET, capacity)
}

/// [`list_filesystems`] with the deadline and the capacity probe supplied by the caller.
///
/// The probe is a parameter for the same reason `mounts_path` is one: a test needs to describe a
/// mount that never answers, and the only honest way to get one from the real `statvfs` would be
/// an unreachable network share on the machine running the suite.
#[must_use]
pub fn list_filesystems_with<P>(mounts_path: &Path, budget: Duration, probe: P) -> Vec<Filesystem>
where
    P: Fn(&Path) -> Option<(u64, u64, u64)> + Send + Sync + 'static,
{
    let Ok(text) = std::fs::read_to_string(mounts_path) else {
        return Vec::new();
    };

    let entries = real_filesystems(&parse_mounts(&text));
    let probe = Arc::new(probe);
    let mut filesystems: Vec<Filesystem> = Vec::new();
    let mut seen: std::collections::HashMap<(String, Option<u64>), usize> =
        std::collections::HashMap::new();

    for batch in entries.chunks(MAX_CONCURRENT_PROBES) {
        for (entry, measured) in batch.iter().zip(probe_batch(batch, budget, &probe)) {
            let capacity = measured.map(|(total_bytes, available_bytes, free_bytes)| Capacity {
                total_bytes,
                available_bytes,
                used_bytes: total_bytes.saturating_sub(free_bytes),
            });

            // Zero bytes in all is a kernel interface the list above does not know (SELinux's, on
            // Fedora), not a disk with nothing left on it.
            if capacity.as_ref().is_some_and(|c| c.total_bytes == 0) {
                continue;
            }

            // A bind mount, or the same device mounted twice, is the same space: showing it twice
            // would let a user add up their disks and get an answer larger than their machine.
            // Two unmeasured mounts of one device are the same space too, so `None` matches
            // `None` here rather than counting as two different unknowns. Only the size is
            // compared: what is free changes between one probe and the next while files are
            // written.
            let key = (entry.source.clone(), capacity.map(|c| c.total_bytes));
            if let Some(&shown) = seen.get(&key) {
                if better_name(&entry.mount_point, &filesystems[shown].mount_point) {
                    filesystems[shown]
                        .mount_point
                        .clone_from(&entry.mount_point);
                }
                continue;
            }
            seen.insert(key, filesystems.len());

            filesystems.push(Filesystem {
                mount_point: entry.mount_point.clone(),
                source: entry.source.clone(),
                fs_type: entry.fs_type.clone(),
                capacity,
            });
        }
    }

    filesystems.sort_by(|a, b| a.mount_point.cmp(&b.mount_point));
    filesystems
}

/// Whether `found` says better than `shown` which disk this is.
///
/// On an image-based system (Silverblue, Bluefin) nothing of the disk is mounted on `/`: it shows
/// up as `/etc`, `/sysroot` and `/var`, in that order. The home folders and everything else a
/// person can free are in the last.
fn better_name(found: &Path, shown: &Path) -> bool {
    let rank = |path: &Path| {
        ["/etc", "/sysroot", "/var"]
            .iter()
            .position(|name| path == Path::new(name))
    };
    matches!((rank(found), rank(shown)), (Some(found), Some(shown)) if found > shown)
}

/// Probes every mount in `batch` at once and collects whatever has answered by the deadline.
///
/// One thread per mount, one deadline for all of them: three hung mounts cost one budget rather
/// than three, which is the difference between a tab that opens and one that does not.
///
/// **The threads are deliberately not joined.** A thread parked inside `statvfs` cannot be woken,
/// cancelled or killed; the only way not to wait for it is to walk away and let it exit whenever
/// the kernel finally answers. The cost is one abandoned thread per hung mount per call, which is
/// why nothing here polls: this runs when a tab opens, not on a timer.
fn probe_batch<P>(
    batch: &[MountEntry],
    budget: Duration,
    probe: &Arc<P>,
) -> Vec<Option<(u64, u64, u64)>>
where
    P: Fn(&Path) -> Option<(u64, u64, u64)> + Send + Sync + 'static,
{
    let (sender, receiver) = std::sync::mpsc::channel();

    for (index, entry) in batch.iter().enumerate() {
        let mount_point = entry.mount_point.clone();
        let probe = Arc::clone(probe);
        let sender = sender.clone();

        std::thread::spawn(move || {
            let measured = probe(&mount_point);
            // The receiver has usually given up by the time a hung mount answers. That is the
            // entire point of the deadline, so a closed channel is an outcome, not an error.
            let _ = sender.send((index, measured));
        });
    }
    // The collector's own handle would otherwise keep the channel open past the last worker.
    drop(sender);

    let mut answers = vec![None; batch.len()];
    let deadline = Instant::now() + budget;

    for _ in 0..batch.len() {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            break;
        };
        let Ok((index, measured)) = receiver.recv_timeout(remaining) else {
            break;
        };
        answers[index] = measured;
    }

    answers
}

/// Parses the `/proc/mounts` table. Malformed lines are skipped, not guessed at.
#[must_use]
pub fn parse_mounts(text: &str) -> Vec<MountEntry> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            let source = fields.next()?;
            let mount_point = fields.next()?;
            let fs_type = fields.next()?;
            Some(MountEntry {
                source: decode_octal(source),
                mount_point: PathBuf::from(decode_octal(mount_point)),
                fs_type: fs_type.to_string(),
            })
        })
        .collect()
}

/// Keeps only the mounts that represent space on a real device.
#[must_use]
pub fn real_filesystems(entries: &[MountEntry]) -> Vec<MountEntry> {
    entries
        .iter()
        .filter(|entry| !PSEUDO_FILESYSTEMS.contains(&entry.fs_type.as_str()))
        .filter(|entry| !entry.mount_point.starts_with("/snap"))
        .filter(|entry| !is_appimage(entry))
        .cloned()
        .collect()
}

/// Whether this is a running AppImage's own image, CLeanux's included when it is installed as one.
///
/// Its type is `fuse.` plus whatever the file is called, so no list of types can name it. What
/// the AppImage runtime does fix is the directory it mounts on: `.mount_` and a random suffix.
fn is_appimage(entry: &MountEntry) -> bool {
    entry.fs_type.starts_with("fuse.")
        && entry
            .mount_point
            .file_name()
            .is_some_and(|name| name.to_string_lossy().starts_with(".mount_"))
}

/// `(total, available to this user, free)` for the filesystem holding `mount_point`, or `None`
/// when it cannot be queried.
#[must_use]
pub fn capacity(mount_point: &Path) -> Option<(u64, u64, u64)> {
    use std::os::unix::ffi::OsStrExt;

    let path = std::ffi::CString::new(mount_point.as_os_str().as_bytes()).ok()?;

    // SAFETY: `libc::statvfs` is a plain C struct of integers, so an all-zero bit pattern is a
    // valid value for it; nothing here has a niche or a pointer that zero would invalidate.
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };

    // SAFETY: `path` is a NUL-terminated C string that outlives the call, and `stat` is a
    // properly aligned, fully owned `statvfs` no other thread can reach. statvfs reads the path
    // and writes only into `stat`.
    let result = unsafe { libc::statvfs(path.as_ptr(), &mut stat) };
    if result != 0 {
        return None;
    }

    // Every field read below is 64-bit on the LP64 Linux targets this project builds for, so no
    // conversion is involved; `saturating_mul` guards the multiplication rather than the widths.
    //
    // f_frsize is the fragment size, which is what the block counts are expressed in. It is
    // zero on some exotic filesystems, where f_bsize is the usable answer.
    let unit: u64 = if stat.f_frsize > 0 {
        stat.f_frsize
    } else {
        stat.f_bsize
    };

    let blocks: u64 = stat.f_blocks;
    let available: u64 = stat.f_bavail;
    let free: u64 = stat.f_bfree;

    Some((
        blocks.saturating_mul(unit),
        available.saturating_mul(unit),
        free.saturating_mul(unit),
    ))
}

/// Decodes the `\040`-style octal escapes `/proc/mounts` uses for spaces, tabs, newlines and
/// backslashes in paths. Anything malformed is passed through unchanged rather than dropped:
/// a path this code cannot decode should still be visible to the person reading it.
fn decode_octal(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 3 < bytes.len() {
            let digits = &bytes[i + 1..i + 4];
            if digits.iter().all(|b| (b'0'..=b'7').contains(b)) {
                let value = digits
                    .iter()
                    .fold(0u32, |acc, b| acc * 8 + u32::from(b - b'0'));
                if let Ok(byte) = u8::try_from(value) {
                    out.push(byte);
                    i += 4;
                    continue;
                }
            }
        }
        out.push(bytes[i]);
        i += 1;
    }

    String::from_utf8_lossy(&out).into_owned()
}
