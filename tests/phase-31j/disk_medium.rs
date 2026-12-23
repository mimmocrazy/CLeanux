//! Phase 31J — classifying a mounted filesystem's backing device as NVMe/SSD/HDD, for the
//! Home Disk card's `.header-aside`.
//!
//! NVMe is solid-state by protocol, so its device name alone settles it — no sysfs read
//! needed. Everything else needs `/sys/block/<whole-disk>/queue/rotational`, read from a
//! parameterised root rather than the real `/sys/block`, so these tests build their own tiny
//! `queue/rotational` tree in a temp directory and never touch the real system.

use cleanux_disk::{classify_disk_medium, DiskMedium};
use std::path::PathBuf;

/// A `/sys/block` stand-in in a temp directory, removed on drop.
struct SysBlock {
    dir: PathBuf,
}

impl SysBlock {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "cleanux-sys-block-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self { dir }
    }

    /// Adds `<dir>/<disk>/queue/rotational` holding `rotational_value`.
    fn with_disk(self, disk: &str, rotational_value: &str) -> Self {
        let queue_dir = self.dir.join(disk).join("queue");
        std::fs::create_dir_all(&queue_dir).expect("queue dir");
        std::fs::write(queue_dir.join("rotational"), rotational_value).expect("write rotational");
        self
    }

    fn root(&self) -> &std::path::Path {
        &self.dir
    }
}

impl Drop for SysBlock {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn an_nvme_source_is_nvme_without_reading_sysfs_at_all() {
    // A sysfs root that would fail any read proves the NVMe branch never touches disk: it is
    // a `/dev/nvme0n1p2`-style name that settles the question on its own.
    let unreadable_root = std::path::Path::new("/nonexistent/never-read");

    assert_eq!(
        classify_disk_medium("/dev/nvme0n1p2", unreadable_root),
        DiskMedium::Nvme
    );
    assert_eq!(DiskMedium::Nvme.label(), "NVMe SSD");
}

#[test]
fn a_partition_on_a_rotational_zero_disk_is_ssd() {
    let sys_block = SysBlock::new("ssd").with_disk("sda", "0\n");

    assert_eq!(
        classify_disk_medium("/dev/sda1", sys_block.root()),
        DiskMedium::Ssd
    );
    assert_eq!(DiskMedium::Ssd.label(), "SSD");
}

#[test]
fn a_partition_on_a_rotational_one_disk_is_hdd() {
    let sys_block = SysBlock::new("hdd").with_disk("sdb", "1\n");

    assert_eq!(
        classify_disk_medium("/dev/sdb2", sys_block.root()),
        DiskMedium::Hdd
    );
    assert_eq!(DiskMedium::Hdd.label(), "HDD");
}

#[test]
fn an_mmc_card_partition_resolves_to_its_whole_disk_entry() {
    let sys_block = SysBlock::new("mmc").with_disk("mmcblk0", "0\n");

    assert_eq!(
        classify_disk_medium("/dev/mmcblk0p1", sys_block.root()),
        DiskMedium::Ssd
    );
}

#[test]
fn a_missing_rotational_file_reports_unknown_rather_than_guessing() {
    // No matching /sys/block entry at all — an unusual mapper device, a network share, a
    // sandboxed environment with no sysfs for this disk.
    let sys_block = SysBlock::new("missing");

    assert_eq!(
        classify_disk_medium("/dev/sdz9", sys_block.root()),
        DiskMedium::Unknown
    );
    assert_eq!(DiskMedium::Unknown.label(), "Disk");
}

#[test]
fn an_unparsable_rotational_value_reports_unknown() {
    let sys_block = SysBlock::new("garbled").with_disk("sdc", "not-a-flag\n");

    assert_eq!(
        classify_disk_medium("/dev/sdc1", sys_block.root()),
        DiskMedium::Unknown
    );
}

#[test]
fn a_non_device_source_reports_unknown_rather_than_crashing() {
    // NFS/CIFS shares and other remote sources have no /sys/block entry at all — the point of
    // this test is that classify degrades gracefully rather than panicking on a path that
    // never looked like a local block device.
    let sys_block = SysBlock::new("remote");

    assert_eq!(
        classify_disk_medium("nas.local:/export/media", sys_block.root()),
        DiskMedium::Unknown
    );
}
