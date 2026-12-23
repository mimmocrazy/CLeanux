//! Phase 8 — reading the mount table and the capacity of what it lists.
//!
//! The parsing runs against fixture text, never against the machine's real `/proc/mounts`, so
//! the expectations are stable on any developer's laptop and in CI. The one thing that must
//! touch the real system — `statvfs` — is only checked for *not lying*: it is asked about a
//! path that does not exist, and must answer `None` rather than zero.

use std::path::{Path, PathBuf};

use cleanux_disk::mounts::{
    capacity, list_filesystems, list_filesystems_with, parse_mounts, real_filesystems,
    CAPACITY_BUDGET,
};

/// A shortened but realistic `/proc/mounts`: a root ext4 filesystem, the kernel's pseudo
/// filesystems, two snap squashfs images, a data disk, and a USB stick whose label contains a
/// space (escaped as `\040`, which is exactly why the decoder exists).
const MOUNTS: &str = r"sysfs /sys sysfs rw,nosuid,nodev,noexec,relatime 0 0
proc /proc proc rw,nosuid,nodev,noexec,relatime 0 0
udev /dev devtmpfs rw,nosuid,relatime,size=8117816k 0 0
tmpfs /run tmpfs rw,nosuid,nodev,noexec,relatime,size=1633352k 0 0
/dev/nvme0n1p2 / ext4 rw,relatime,errors=remount-ro 0 0
/dev/nvme0n1p1 /boot/efi vfat rw,relatime 0 0
/dev/loop12 /snap/core22/1122 squashfs ro,nodev,relatime 0 0
/dev/loop13 /snap/firefox/4321 squashfs ro,nodev,relatime 0 0
cgroup2 /sys/fs/cgroup cgroup2 rw,nosuid,nodev,noexec,relatime 0 0
/dev/sda1 /media/tester/My\040Backup\040Disk exfat rw,relatime 0 0
/dev/sdb1 /data btrfs rw,relatime,ssd 0 0
portal /run/user/1000/doc fuse.portal rw,nosuid,nodev,relatime 0 0
";

fn parsed() -> Vec<cleanux_disk::mounts::MountEntry> {
    parse_mounts(MOUNTS)
}

fn temp_file(name: &str, contents: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!(
        "cleanux-mounts-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::write(&path, contents).expect("write fixture");
    path
}

#[test]
fn every_well_formed_line_is_parsed() {
    assert_eq!(parsed().len(), 12);
}

#[test]
fn a_malformed_line_is_skipped_not_guessed_at() {
    let text = "/dev/sda1 / ext4 rw 0 0\ngarbage\n/dev/sdb1\n\n/dev/sdc1 /data xfs rw 0 0\n";

    let entries = parse_mounts(text);

    assert_eq!(
        entries.len(),
        2,
        "the two complete lines, and nothing invented"
    );
    assert_eq!(entries[1].mount_point, PathBuf::from("/data"));
}

#[test]
fn octal_escapes_in_a_mount_path_are_decoded() {
    let usb = parsed()
        .into_iter()
        .find(|entry| entry.fs_type == "exfat")
        .expect("the exfat stick");

    assert_eq!(
        usb.mount_point,
        PathBuf::from("/media/tester/My Backup Disk"),
        "a user reading this must see the disk's actual name"
    );
}

#[test]
fn an_incomplete_escape_is_left_alone_rather_than_dropped() {
    let entries = parse_mounts("/dev/sda1 /mnt/od\\04 ext4 rw 0 0\n");

    assert_eq!(entries[0].mount_point, PathBuf::from("/mnt/od\\04"));
}

#[test]
fn pseudo_filesystems_are_not_disk_space() {
    let real = real_filesystems(&parsed());
    let types: Vec<&str> = real.iter().map(|entry| entry.fs_type.as_str()).collect();

    for pseudo in [
        "sysfs",
        "proc",
        "devtmpfs",
        "tmpfs",
        "cgroup2",
        "fuse.portal",
    ] {
        assert!(
            !types.contains(&pseudo),
            "{pseudo} holds no space a user could free, so it must not appear as a disk"
        );
    }
}

#[test]
fn snap_images_are_not_listed_as_disks() {
    let real = real_filesystems(&parsed());

    assert!(
        !real
            .iter()
            .any(|entry| entry.mount_point.starts_with("/snap")),
        "one row per installed snap revision is noise, not a disk picture"
    );
}

#[test]
fn the_real_filesystems_survive_the_filter() {
    let real = real_filesystems(&parsed());
    let points: Vec<&Path> = real
        .iter()
        .map(|entry| entry.mount_point.as_path())
        .collect();

    assert!(points.contains(&Path::new("/")));
    assert!(points.contains(&Path::new("/boot/efi")));
    assert!(points.contains(&Path::new("/data")));
    assert!(points.contains(&Path::new("/media/tester/My Backup Disk")));
    assert_eq!(real.len(), 4);
}

#[test]
fn an_unreadable_mount_table_gives_an_empty_list_not_a_panic() {
    let missing = std::env::temp_dir().join("cleanux-mounts-absent-9f21c4");

    assert!(list_filesystems(&missing).is_empty());
}

#[test]
fn capacity_of_a_path_that_does_not_exist_is_unknown_not_zero() {
    let missing = std::env::temp_dir().join("cleanux-capacity-absent-1d7e2b");

    assert_eq!(
        capacity(&missing),
        None,
        "\"0 bytes of 0\" is a claim about the disk, and it would be a false one"
    );
}

#[test]
fn a_listed_filesystem_carries_a_capacity_that_adds_up() {
    // Built from a fixture table, but pointed at the temporary directory, which certainly
    // exists — so statvfs answers and the arithmetic can be checked without assuming anything
    // about the machine's own partitions.
    let temp = std::env::temp_dir();
    let table = format!("/dev/fixture0 {} ext4 rw,relatime 0 0\n", temp.display());
    let mounts_path = temp_file("capacity", &table);

    let filesystems = list_filesystems(&mounts_path);

    assert_eq!(filesystems.len(), 1);
    let capacity = filesystems[0]
        .capacity
        .expect("the temporary directory answers statvfs");
    assert!(capacity.total_bytes > 0);
    assert!(capacity.used_bytes <= capacity.total_bytes);
    assert!(capacity.available_bytes <= capacity.total_bytes);

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn the_same_device_mounted_twice_is_shown_once() {
    let temp = std::env::temp_dir();
    let table = format!(
        "/dev/fixture0 {0} ext4 rw 0 0\n/dev/fixture0 {0} ext4 rw 0 0\n",
        temp.display()
    );
    let mounts_path = temp_file("bind", &table);

    // A fixed probe rather than the real `capacity()`/`statvfs`: the dedup this test is
    // checking compares two entries' *measured* capacity for equality, and two back-to-back
    // real `statvfs` calls against the actual (shared, live) temp directory can legitimately
    // disagree by a few blocks if anything else on the machine — another test, another process
    // — writes to it in the instant between the two probes. That made this test flaky under
    // `cargo test`'s default parallelism, which is exactly what this project's test-isolation
    // rule (CLAUDE.md) exists to prevent: a constant answer takes the real filesystem's live
    // state out of the equation entirely.
    let filesystems = list_filesystems_with(&mounts_path, CAPACITY_BUDGET, |_| {
        Some((1_000_000_000, 400_000_000, 600_000_000))
    });

    assert_eq!(
        filesystems.len(),
        1,
        "a bind mount is the same space; counting it twice would make the machine look bigger"
    );

    std::fs::remove_file(&mounts_path).ok();
}
