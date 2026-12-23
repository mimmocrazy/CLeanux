//! Phase 20 — a mount that will not answer `statvfs` must not stop the window from drawing.
//!
//! This is the test for the bug the phase exists to fix. It cannot be written against the real
//! `statvfs`: producing a genuinely hung mount means an unreachable NFS or CIFS share on the
//! machine running the suite, which would touch the real system and would not be reproducible in
//! CI. So the probe is injected, exactly as `/proc/mounts` already is, and "hung" is a stub that
//! sleeps far longer than the deadline it is given.
//!
//! Every fixture table here is written to a temporary file and points at paths that need not
//! exist: nothing in this file reads the machine's own mount table or its home directory.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use cleanux_disk::mounts::list_filesystems_with;

/// Comfortably longer than any budget used below, and long enough that a serial implementation
/// could not possibly finish inside the assertions.
const FOREVER: Duration = Duration::from_secs(30);

const BUDGET: Duration = Duration::from_millis(300);

fn temp_file(name: &str, contents: &str) -> PathBuf {
    let path = std::env::temp_dir().join(format!(
        "cleanux-phase20-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos())
    ));
    std::fs::write(&path, contents).expect("write fixture");
    path
}

/// A capacity of one terabyte, half used — a plausible answer, so the assertions are about
/// whether an answer arrived rather than about arithmetic phase 8 already covers.
const ONE_TERABYTE: (u64, u64, u64) = (1_000_000_000_000, 500_000_000_000, 500_000_000_000);

#[test]
fn a_mount_that_never_answers_does_not_hold_up_the_ones_that_do() {
    let mounts_path = temp_file(
        "hung",
        "/dev/sda1 /data ext4 rw 0 0\n\
         nas:/export /mnt/hung nfs rw 0 0\n",
    );

    let started = Instant::now();
    let filesystems = list_filesystems_with(&mounts_path, BUDGET, |mount_point: &Path| {
        if mount_point == Path::new("/mnt/hung") {
            std::thread::sleep(FOREVER);
        }
        Some(ONE_TERABYTE)
    });
    let elapsed = started.elapsed();

    assert!(
        elapsed < FOREVER / 2,
        "the call waited {elapsed:?}: a hung mount must cost the budget, not the syscall"
    );

    // Both mounts are listed. The unreachable one is reported as unmeasured, not omitted: a disk
    // the app cannot measure is still a disk the user has.
    let names: Vec<&str> = filesystems
        .iter()
        .map(|fs| fs.mount_point.to_str().unwrap_or_default())
        .collect();
    assert_eq!(names, vec!["/data", "/mnt/hung"]);

    assert!(
        filesystems[0].capacity.is_some(),
        "the mount that answered inside the budget keeps its numbers"
    );
    assert_eq!(
        filesystems[1].capacity, None,
        "the mount that did not answer is unmeasured, and must not be shown as zero"
    );

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn ten_hung_mounts_cost_one_budget_not_ten() {
    let mut table = String::new();
    for index in 0..10 {
        table.push_str(&format!("nas:/export{index} /mnt/hung{index} nfs rw 0 0\n"));
    }
    let mounts_path = temp_file("parallel", &table);

    let started = Instant::now();
    let filesystems = list_filesystems_with(&mounts_path, BUDGET, |_: &Path| {
        std::thread::sleep(FOREVER);
        None
    });
    let elapsed = started.elapsed();

    // The mounts are probed at once against a single deadline. Probing them one after another
    // would take ten budgets, which on a real machine is the difference between a tab that opens
    // and a window the desktop offers to kill.
    assert!(
        elapsed < BUDGET * 4,
        "ten hung mounts took {elapsed:?}; they are supposed to share one {BUDGET:?} deadline"
    );
    assert_eq!(filesystems.len(), 10);
    assert!(filesystems.iter().all(|fs| fs.capacity.is_none()));

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn every_mount_is_asked_exactly_once() {
    let mounts_path = temp_file(
        "once",
        "/dev/sda1 /data ext4 rw 0 0\n/dev/sdb1 /backup ext4 rw 0 0\n",
    );

    let calls = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&calls);
    let filesystems = list_filesystems_with(&mounts_path, BUDGET, move |_: &Path| {
        counter.fetch_add(1, Ordering::SeqCst);
        Some(ONE_TERABYTE)
    });

    assert_eq!(filesystems.len(), 2);
    assert_eq!(
        calls.load(Ordering::SeqCst),
        2,
        "statvfs is the expensive part; no mount should be probed twice"
    );

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn a_mount_whose_capacity_errors_is_listed_rather_than_dropped() {
    // Until this phase the mount vanished from the list. That hid a real disk behind an
    // implementation detail: the user saw a shorter list and no explanation.
    let mounts_path = temp_file("errored", "/dev/sdc1 /media/stick vfat rw 0 0\n");

    let filesystems = list_filesystems_with(&mounts_path, BUDGET, |_: &Path| None);

    assert_eq!(filesystems.len(), 1);
    assert_eq!(filesystems[0].mount_point, PathBuf::from("/media/stick"));
    assert_eq!(filesystems[0].capacity, None);

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn the_same_device_mounted_twice_is_still_shown_once_when_unmeasured() {
    let mounts_path = temp_file(
        "unmeasured-bind",
        "/dev/sda1 /data ext4 rw 0 0\n/dev/sda1 /data/mirror ext4 rw 0 0\n",
    );

    let filesystems = list_filesystems_with(&mounts_path, BUDGET, |_: &Path| None);

    assert_eq!(
        filesystems.len(),
        1,
        "two unmeasured mounts of one device are one unknown, not two"
    );

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn one_device_measured_and_another_not_are_two_different_filesystems() {
    // The dedup rule compares source *and* capacity, so it must not collapse two distinct disks
    // just because neither could be measured, nor merge a measured mount into an unmeasured one.
    let mounts_path = temp_file(
        "distinct",
        "/dev/sda1 /data ext4 rw 0 0\nnas:/export /mnt/hung nfs rw 0 0\n",
    );

    let filesystems = list_filesystems_with(&mounts_path, BUDGET, |mount_point: &Path| {
        (mount_point == Path::new("/data")).then_some(ONE_TERABYTE)
    });

    assert_eq!(filesystems.len(), 2);
    assert!(filesystems[0].capacity.is_some());
    assert_eq!(filesystems[1].capacity, None);

    std::fs::remove_file(&mounts_path).ok();
}

#[test]
fn a_slow_but_answering_mount_inside_the_budget_keeps_its_numbers() {
    // The deadline is a limit on waiting, not a race the fast mounts must win: a disk that takes
    // a moment to answer is normal, and dropping its numbers would be a regression of its own.
    let mounts_path = temp_file("slow", "/dev/sda1 /data ext4 rw 0 0\n");

    let filesystems = list_filesystems_with(&mounts_path, Duration::from_secs(5), |_: &Path| {
        std::thread::sleep(Duration::from_millis(150));
        Some(ONE_TERABYTE)
    });

    assert_eq!(
        filesystems[0].capacity.map(|c| c.total_bytes),
        Some(ONE_TERABYTE.0)
    );

    std::fs::remove_file(&mounts_path).ok();
}
