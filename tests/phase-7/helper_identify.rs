//! Phase 7 — the helper's own `/proc` walk, unit-tested inside the binary.
//!
//! The helper is a binary, so these functions cannot be reached from an integration test.
//! They are the load-bearing half of the identify guard — the live-socket cross-check and the
//! fd walk — so they are tested here, against a captured table and a temporary tree, never
//! against the running system.
//!
//! The tree is built at test time rather than committed because the fds have to be real
//! symlinks: git cannot store a dangling symlink to `socket:[53180]`, and reading the target
//! is exactly what is under test.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::{live_socket_inodes, proc_net_inode, read_comm_and_start_time, walk_fds_for};

const TCP: &str = include_str!("fixtures/proc_net/tcp");

/// Generous bounds that never bind, for every test not specifically about a bound (RESEXHAUST-001).
/// Keeps the pre-existing behavioural tests unchanged in intent: they assert what is found, not
/// where a limit kicks in.
fn walk(proc: &Path, wanted: &BTreeSet<u64>) -> Vec<cleanux_protocol::IdentifiedSocket> {
    let (holders, truncated) = walk_fds_for(
        proc,
        wanted,
        usize::MAX,
        usize::MAX,
        Instant::now() + Duration::from_secs(3600),
    );
    assert!(!truncated, "a generous bound must never truncate");
    holders
}

/// A throwaway `/proc`-shaped tree. Removed by [`Tree::drop`] so a failing assertion cannot
/// leave litter in the temporary directory.
struct Tree {
    root: PathBuf,
}

impl Drop for Tree {
    fn drop(&mut self) {
        std::fs::remove_dir_all(&self.root).ok();
    }
}

impl Tree {
    fn new(tag: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "cleanux-phase7-{tag}-{}-{:?}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&root).expect("temp tree");
        Self { root }
    }

    fn process(&self, pid: i32, comm: &str, start_time: u64) -> PathBuf {
        let dir = self.root.join(pid.to_string());
        std::fs::create_dir_all(dir.join("fd")).expect("temp tree");
        std::fs::write(
            dir.join("stat"),
            format!(
                "{pid} ({comm}) S 1 1 1 0 -1 4194560 0 0 0 0 0 0 0 0 20 0 1 0 {start_time} 0\n"
            ),
        )
        .expect("temp tree");
        dir
    }

    fn fd(&self, pid: i32, fd: u32, target: &str) {
        let path = self
            .root
            .join(pid.to_string())
            .join("fd")
            .join(fd.to_string());
        std::os::unix::fs::symlink(target, path).expect("temp tree");
    }

    fn table(&self, name: &str, text: &str) -> String {
        let path = self.root.join(name);
        std::fs::write(&path, text).expect("temp tree");
        path.to_string_lossy().into_owned()
    }
}

#[test]
fn the_inode_column_is_read_from_a_row_and_never_from_the_header() {
    // Column 10 in all four tables. The header line has the right shape and no numbers.
    let mut rows = TCP.lines();
    assert_eq!(proc_net_inode(rows.next().expect("header")), None);
    assert_eq!(proc_net_inode(rows.next().expect("cups")), Some(161059));
    assert_eq!(proc_net_inode(rows.next().expect("sshd")), Some(17349));
}

#[test]
fn a_row_the_kernel_wrote_only_half_of_yields_no_inode() {
    for line in ["", "   6: 6501A8C0:C1", "   6:", "garbage"] {
        assert_eq!(proc_net_inode(line), None, "{line:?}");
    }
}

#[test]
fn the_live_set_is_the_union_of_every_readable_table() {
    let tree = Tree::new("live");
    let tcp = tree.table("tcp", TCP);
    let tcp6 = tree.table("tcp6", include_str!("fixtures/proc_net/tcp6"));

    let (live, truncated) = live_socket_inodes(
        &[tcp.as_str(), tcp6.as_str(), "/nonexistent/table"],
        cleanux_protocol::MAX_PROC_NET_TABLE_BYTES,
    )
    .expect("must read");

    assert!(live.contains(&17349), "from tcp");
    assert!(live.contains(&161058), "from tcp6");
    assert!(
        !live.contains(&999_999),
        "an inode in no table is not live: that is the whole guard"
    );
    assert!(
        !truncated,
        "an ordinary small table must not report truncation"
    );
}

#[test]
fn a_table_that_is_missing_is_skipped_but_all_of_them_missing_is_a_failure() {
    // A machine without IPv6 has no /proc/net/tcp6, which is ordinary. Being unable to read
    // *any* table is not: answering with an empty result would read as "nothing holds these"
    // when the truth is that the check could not run.
    let tree = Tree::new("missing");
    let tcp = tree.table("tcp", TCP);

    assert!(live_socket_inodes(
        &[tcp.as_str(), "/nonexistent/tcp6"],
        cleanux_protocol::MAX_PROC_NET_TABLE_BYTES
    )
    .is_ok());
    assert!(live_socket_inodes(
        &["/nonexistent/tcp", "/nonexistent/tcp6"],
        cleanux_protocol::MAX_PROC_NET_TABLE_BYTES
    )
    .is_err());
}

// --- live_socket_inodes' byte bound (RESEXHAUST-001) ----------------------------------------

#[test]
fn live_socket_inodes_truncates_and_flags_when_the_byte_cap_is_hit() {
    let tree = Tree::new("bytecap");
    // A cap so small that even the header line alone exceeds it, so the test needs no
    // multi-megabyte fixture to exercise the real production bound.
    let tcp = tree.table("tcp", TCP);

    let (_, truncated) = live_socket_inodes(&[tcp.as_str()], 8).expect("must still read a prefix");

    assert!(truncated, "a table larger than the cap must be flagged");
}

#[test]
fn live_socket_inodes_does_not_truncate_under_the_production_bound() {
    let tree = Tree::new("bytecap-generous");
    let tcp = tree.table("tcp", TCP);

    let (_, truncated) =
        live_socket_inodes(&[tcp.as_str()], cleanux_protocol::MAX_PROC_NET_TABLE_BYTES)
            .expect("must read");

    assert!(
        !truncated,
        "an ordinary small table must not hit the production bound"
    );
}

#[test]
fn the_walk_names_the_process_holding_a_wanted_inode() {
    let tree = Tree::new("walk");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");

    let holders = walk(&tree.root, &BTreeSet::from([53180]));

    assert_eq!(holders.len(), 1);
    assert_eq!(holders[0].pid, 2000);
    assert_eq!(holders[0].comm, "python3");
    assert_eq!(
        holders[0].start_time, 4500,
        "returned so a later kill cannot hit a recycled pid"
    );
}

#[test]
fn only_wanted_inodes_come_back() {
    // The walk sees every socket on the machine. Returning the ones nobody asked about would
    // turn an answer about four rows into a census of the whole system.
    let tree = Tree::new("wanted");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");
    tree.fd(2000, 4, "socket:[53181]");

    let holders = walk(&tree.root, &BTreeSet::from([53180]));

    assert_eq!(holders.len(), 1);
    assert_eq!(holders[0].inode, 53180);
}

#[test]
fn descriptors_that_are_not_sockets_are_ignored() {
    let tree = Tree::new("notsockets");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "/home/user/data.log");
    tree.fd(2000, 4, "pipe:[53180]");
    tree.fd(2000, 5, "anon_inode:[eventpoll]");

    // The pipe deliberately carries the same number as the wanted socket: a parser reading
    // "the digits in brackets" would claim it.
    assert!(walk(&tree.root, &BTreeSet::from([53180])).is_empty());
}

#[test]
fn one_process_holding_a_socket_twice_is_reported_once() {
    let tree = Tree::new("dup");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");
    tree.fd(2000, 4, "socket:[53180]");

    assert_eq!(walk(&tree.root, &BTreeSet::from([53180])).len(), 1);
}

#[test]
fn two_processes_sharing_one_socket_are_both_named_in_pid_order() {
    let tree = Tree::new("fork");
    tree.process(2001, "python3", 4501);
    tree.fd(2001, 3, "socket:[53180]");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");

    let holders = walk(&tree.root, &BTreeSet::from([53180]));

    assert_eq!(
        holders.iter().map(|h| h.pid).collect::<Vec<_>>(),
        vec![2000, 2001],
        "sorted, so the answer does not depend on directory iteration order"
    );
}

#[test]
fn a_process_directory_without_a_readable_stat_is_skipped_not_reported_unnamed() {
    let tree = Tree::new("nostat");
    std::fs::create_dir_all(tree.root.join("2000").join("fd")).expect("temp tree");
    tree.fd(2000, 3, "socket:[53180]");

    assert!(walk(&tree.root, &BTreeSet::from([53180])).is_empty());
}

#[test]
fn entries_under_proc_that_are_not_pids_are_ignored() {
    let tree = Tree::new("notpid");
    std::fs::create_dir_all(tree.root.join("net")).expect("temp tree");
    std::fs::create_dir_all(tree.root.join("self")).expect("temp tree");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");

    assert_eq!(walk(&tree.root, &BTreeSet::from([53180])).len(), 1);
}

#[test]
fn a_comm_containing_spaces_and_parentheses_is_read_whole() {
    // "Isolated Web Co" is a real process name, and a stat parser splitting on whitespace
    // would report it as "Isolated" and then read every following field from the wrong place.
    let tree = Tree::new("comm");
    let dir = tree.process(2000, "Isolated Web Co (x)", 4500);

    assert_eq!(
        read_comm_and_start_time(&dir),
        Some(("Isolated Web Co (x)".to_string(), 4500))
    );
}

#[test]
fn an_unreadable_or_malformed_stat_yields_nothing() {
    let tree = Tree::new("badstat");
    let dir = tree.root.join("2000");
    std::fs::create_dir_all(&dir).expect("temp tree");

    assert_eq!(read_comm_and_start_time(&dir), None, "no stat at all");

    std::fs::write(dir.join("stat"), "2000 no-parentheses S 1 1\n").expect("temp tree");
    assert_eq!(read_comm_and_start_time(&dir), None, "no comm delimiters");

    std::fs::write(dir.join("stat"), "2000 (short) S 1 1\n").expect("temp tree");
    assert_eq!(read_comm_and_start_time(&dir), None, "no start time field");
}

// --- walk_fds_for's bounds (RESEXHAUST-001) -------------------------------------------------

#[test]
fn walk_fds_for_truncates_and_flags_when_holder_cap_is_hit() {
    let tree = Tree::new("holdercap");
    let wanted: BTreeSet<u64> = (0..5).map(|i| 53180 + i).collect();
    for (i, pid) in (2000..2005).enumerate() {
        tree.process(pid, "python3", 4500);
        tree.fd(pid, 3, &format!("socket:[{}]", 53180 + i as u64));
    }

    let (holders, truncated) = walk_fds_for(
        &tree.root,
        &wanted,
        3,
        usize::MAX,
        Instant::now() + Duration::from_secs(3600),
    );

    // Exactly 3, not "3 or more": the cap is enforced inline before every push, not just once
    // per process, or one process holding several wanted inodes could overshoot it.
    assert_eq!(holders.len(), 3, "the holder cap is a hard, exact stop");
    assert!(truncated);
}

#[test]
fn walk_fds_for_caps_fds_scanned_per_process() {
    let tree = Tree::new("fdcap");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");

    // A per-process budget of 0 is checked before the first fd is read at all, so the result
    // is deterministic regardless of directory iteration order — unlike a nonzero budget with
    // a wanted fd mixed among decoys, whose scan order the kernel does not guarantee.
    let (holders, truncated) = walk_fds_for(
        &tree.root,
        &BTreeSet::from([53180]),
        usize::MAX,
        0,
        Instant::now() + Duration::from_secs(3600),
    );

    assert!(
        holders.is_empty(),
        "the fd cap is hit before any fd of this process is read"
    );
    assert!(truncated);
}

#[test]
fn walk_fds_for_does_not_truncate_under_every_limit() {
    let tree = Tree::new("notruncate");
    tree.process(2000, "python3", 4500);
    tree.fd(2000, 3, "socket:[53180]");

    let (holders, truncated) = walk_fds_for(
        &tree.root,
        &BTreeSet::from([53180]),
        cleanux_protocol::MAX_SOCKET_HOLDERS,
        cleanux_protocol::MAX_FDS_PER_PROCESS,
        Instant::now() + cleanux_protocol::IDENTIFY_SOCKETS_DEADLINE,
    );

    assert_eq!(holders.len(), 1);
    assert!(
        !truncated,
        "production bounds must not bind on an ordinary small tree"
    );
}

#[test]
fn walk_fds_for_stops_at_an_already_elapsed_deadline() {
    let tree = Tree::new("deadline");
    let wanted: BTreeSet<u64> = (0..3).map(|i| 53180 + i).collect();
    for (i, pid) in (2000..2003).enumerate() {
        tree.process(pid, "python3", 4500);
        tree.fd(pid, 3, &format!("socket:[{}]", 53180 + i as u64));
    }

    let (holders, truncated) = walk_fds_for(
        &tree.root,
        &wanted,
        usize::MAX,
        usize::MAX,
        Instant::now(), // already in the past by the time the walk checks it
    );

    assert!(
        holders.is_empty(),
        "an already-elapsed deadline stops before the first process is read"
    );
    assert!(truncated);
}
