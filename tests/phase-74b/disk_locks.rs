//! Phase 74B — what can be ticked in Disk usage is what will be deleted.
//!
//! A level says, for each child, whether it can go; the delete asks the same function. Every tree
//! is built under the system temporary directory, and no test mounts anything: the scan's list of
//! other filesystems and the mount table are both plain data here.

use std::path::{Path, PathBuf};

use cleanux_disk::{scan, Scan, ScanControl, ScanOptions};

use super::{delete_entries, level_response_for, mount_points, refuse_mounts, Locked};

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("cleanux-locks-{name}-{}", std::process::id()));
    std::fs::remove_dir_all(&dir).ok();
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir.canonicalize().expect("canonical temp dir")
}

fn write(path: &Path, contents: &str) {
    std::fs::create_dir_all(path.parent().expect("parent")).expect("folders");
    std::fs::write(path, contents).expect("write");
}

fn scanned(root: &Path) -> Scan {
    scan(root, ScanOptions::default(), &ScanControl::new()).expect("scan")
}

fn locks(scan: &Scan, folder: &Path, home: Option<&Path>) -> Vec<(String, Option<Locked>)> {
    let level = level_response_for(scan, Some(folder), 50, home)
        .expect("level")
        .level;
    let mut found: Vec<_> = level
        .children
        .into_iter()
        .map(|c| (c.name, c.locked))
        .collect();
    found.sort_by(|a, b| a.0.cmp(&b.0));
    found
}

#[test]
fn only_what_is_inside_the_home_folder_can_be_ticked() {
    let disk = temp_dir("home");
    let home = disk.join("home/sam");
    write(&home.join("notes.txt"), "mine");
    write(&disk.join("usr/lib.so"), "the system's");
    write(&disk.join("home/samantha/a.txt"), "somebody else's");
    let scan = scanned(&disk);

    let outside = Some(Locked::OutsideHome);
    assert_eq!(
        locks(&scan, &disk, Some(&home)),
        [("home".into(), outside), ("usr".into(), outside)]
    );
    assert_eq!(
        locks(&scan, &disk.join("home"), Some(&home)),
        [("sam".into(), outside), ("samantha".into(), outside)],
        "neither the home folder itself nor a neighbour whose name starts the same"
    );
    assert_eq!(
        locks(&scan, &home, Some(&home)),
        [("notes.txt".into(), None)]
    );

    std::fs::remove_dir_all(&disk).ok();
}

#[test]
fn an_unknown_home_folder_locks_everything() {
    let home = temp_dir("nohome");
    write(&home.join("a.txt"), "a");
    let scan = scanned(&home);

    assert_eq!(
        locks(&scan, &home, None),
        [("a.txt".into(), Some(Locked::OutsideHome))]
    );

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_drive_inside_the_home_folder_and_the_folder_holding_it_are_locked_and_refused() {
    let home = temp_dir("drive");
    write(&home.join("work/nas/photos.tar"), "on another drive");
    write(&home.join("work/draft.txt"), "here");
    let mut scan = scanned(&home);
    scan.summary.crossed_mounts_skipped = vec![home.join("work/nas")];

    let drive = Some(Locked::OtherFilesystem);
    assert_eq!(locks(&scan, &home, Some(&home)), [("work".into(), drive)]);
    assert_eq!(
        locks(&scan, &home.join("work"), Some(&home)),
        [("draft.txt".into(), None), ("nas".into(), drive)]
    );

    for path in ["work", "work/nas"] {
        assert!(
            delete_entries(&scan, &[home.join(path)], &home).is_err(),
            "{path}"
        );
    }
    assert!(home.join("work/nas/photos.tar").exists());

    std::fs::remove_dir_all(&home).ok();
}

#[test]
fn a_drive_mounted_since_the_scan_is_refused_from_the_table() {
    let dir = temp_dir("table");
    let table = dir.join("mounts");
    write(
        &table,
        "/dev/sdb1 /home/sam/my\\040drive ext4 rw 0 0\n/dev/sda1 / ext4 rw 0 0\n",
    );
    let mounts = mount_points(table.to_str().expect("utf-8"));
    let target = |path: &str| (PathBuf::from(path), 1);

    let (kept, refused) = refuse_mounts(
        vec![
            target("/home/sam/my drive"),
            target("/home/sam/my"),
            target("/home/sam/old"),
        ],
        2,
        &mounts,
    );

    assert_eq!(kept, [target("/home/sam/my"), target("/home/sam/old")]);
    assert_eq!(refused, 3);
    assert!(mount_points("/nonexistent/mounts").is_empty());

    std::fs::remove_dir_all(&dir).ok();
}

#[test]
fn a_folder_and_something_inside_it_count_once() {
    let home = temp_dir("nested");
    write(&home.join("project/build/out.bin"), &"x".repeat(9000));
    write(&home.join("project-notes.txt"), "a neighbour");
    let scan = scanned(&home);
    let size = scan
        .tree
        .children
        .iter()
        .find(|c| c.name == "project")
        .expect("project")
        .disk_bytes;

    // Whatever order they arrive in.
    let paths = [home.join("project/build/out.bin"), home.join("project")];
    let message = delete_entries(&scan, &paths, &home).expect("deleted");

    assert_eq!(message, format!("Deleted 1 item(s), freeing {size} bytes"));
    assert!(!home.join("project").exists());
    assert!(home.join("project-notes.txt").exists());

    std::fs::remove_dir_all(&home).ok();
}
