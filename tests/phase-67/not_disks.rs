//! Read-only images and kernel interfaces are not disks.
//!
//! Seen on Arch with CLeanux installed as an AppImage: Disk usage listed the app's own image,
//! and the ISO in the drive, as filesystems 100% full, in red. Nothing in them can be freed.
//! On Fedora it was SELinux's own mount, "0 B free of 0 B".

use std::path::PathBuf;
use std::time::Duration;

use cleanux_disk::mounts::{list_filesystems_with, parse_mounts, real_filesystems};

fn shown(mounts: &str) -> Vec<PathBuf> {
    real_filesystems(&parse_mounts(mounts))
        .into_iter()
        .map(|entry| entry.mount_point)
        .collect()
}

#[test]
fn a_running_appimage_is_not_a_full_disk() {
    let mounts = "\
/dev/vda3 / btrfs rw 0 0
cleanux.AppImage /tmp/.mount_cleanuECBFhF fuse.cleanux.AppImage ro,nosuid,nodev 0 0
editor /var/tmp/.mount_editorAbC123 fuse.editor ro,nosuid,nodev 0 0
";

    assert_eq!(shown(mounts), [PathBuf::from("/")]);
}

#[test]
fn a_disc_image_is_not_a_full_disk() {
    let mounts = "\
/dev/vda3 / btrfs rw 0 0
/dev/sr0 /run/media/tester/cidata iso9660 ro,nosuid,nodev 0 0
";

    assert_eq!(shown(mounts), [PathBuf::from("/")]);
}

#[test]
fn a_disk_reached_through_fuse_still_shows() {
    let mounts = "\
tester@nas:/data /home/tester/nas fuse.sshfs rw,nosuid,nodev 0 0
/dev/sdb1 /media/tester/Backup fuseblk rw,nosuid,nodev 0 0
/dev/sdc1 /srv/.mount_data ext4 rw 0 0
";

    assert_eq!(
        shown(mounts),
        [
            PathBuf::from("/home/tester/nas"),
            PathBuf::from("/media/tester/Backup"),
            PathBuf::from("/srv/.mount_data"),
        ]
    );
}

#[test]
fn a_filesystem_of_zero_bytes_is_not_listed_and_an_unmeasured_one_is() {
    let table = std::env::temp_dir().join(format!("cleanux-mounts-{}", std::process::id()));
    std::fs::write(
        &table,
        "/dev/vda3 / btrfs rw 0 0
selinuxfs /sys/fs/selinux selinuxfs rw 0 0
nas:/data /mnt/nas nfs4 rw 0 0
",
    )
    .expect("the mount table is written");

    let listed =
        list_filesystems_with(&table, Duration::from_secs(5), |path| match path.to_str() {
            Some("/") => Some((100, 40, 50)),
            Some("/mnt/nas") => None,
            _ => Some((0, 0, 0)),
        });
    std::fs::remove_file(&table).expect("the mount table is removed");

    let points: Vec<_> = listed.iter().map(|fs| fs.mount_point.clone()).collect();
    assert_eq!(points, [PathBuf::from("/"), PathBuf::from("/mnt/nas")]);
}
