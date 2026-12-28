//! Phase 76 — the disk of an image-based system, where `/` is a read-only picture of it.
//!
//! Seen on Silverblue: Home said the disk was "mounted at /etc", and what could be freed in the
//! home folder was left out of the drawing because that is not under `/etc`.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use cleanux_disk::mounts::list_filesystems_with;

const SILVERBLUE: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../tests/phase-76/system-fixtures/silverblue-45.mounts"
);

fn shown(
    table: &Path,
    probe: impl Fn(&Path) -> Option<(u64, u64, u64)> + Send + Sync + 'static,
) -> Vec<PathBuf> {
    list_filesystems_with(table, Duration::from_secs(5), probe)
        .into_iter()
        .map(|filesystem| filesystem.mount_point)
        .collect()
}

fn size_of(mount: &Path) -> u64 {
    if mount.starts_with("/sys") {
        0 // SELinux's interface, which is not a disk.
    } else if mount.starts_with("/boot/efi") {
        500
    } else if mount.starts_with("/boot") {
        1_900
    } else {
        12_200
    }
}

#[test]
fn the_disk_is_named_after_the_folder_that_holds_the_homes() {
    let mounts = shown(Path::new(SILVERBLUE), |mount| Some((size_of(mount), 1, 1)));
    assert_eq!(mounts, ["/boot", "/boot/efi", "/var"].map(PathBuf::from));
}

#[test]
fn a_disk_being_written_to_is_still_one_disk() {
    let free = AtomicU64::new(400);
    let mounts = shown(Path::new(SILVERBLUE), move |mount| {
        let free = free.fetch_sub(1, Ordering::Relaxed);
        Some((size_of(mount), free, free))
    });
    assert_eq!(mounts, ["/boot", "/boot/efi", "/var"].map(PathBuf::from));
}

#[test]
fn elsewhere_the_first_mount_keeps_its_name() {
    let table = std::env::temp_dir().join(format!("cleanux-image-disk-{}", std::process::id()));
    std::fs::write(
        &table,
        "/dev/vda3 / btrfs rw 0 0\n/dev/vda3 /home btrfs rw 0 0\n/dev/vda3 /var btrfs rw 0 0\n",
    )
    .unwrap();
    let mounts = shown(&table, |_| Some((9, 1, 1)));
    std::fs::remove_file(&table).unwrap();
    assert_eq!(mounts, [PathBuf::from("/")]);
}
