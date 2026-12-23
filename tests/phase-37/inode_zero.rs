//! Phase 37 — inode 0 is a real kernel value, and it can never be identified.
//!
//! `/proc/net/{tcp,tcp6,udp,udp6}` legitimately writes `0` in a row's `inode` column when the
//! socket has no file-descriptor owner — commonly a `TIME_WAIT` entry. No process can ever
//! hold inode 0, so it must never reach the privileged `identify_sockets` call: the helper's
//! own guard correctly refuses a request naming inode 0 (see `tests/phase-7/identify_guard.rs`),
//! which used to surface as a raw, unhelpful error toast on any scan containing one.

use std::net::{Ipv4Addr, SocketAddr};

use cleanux_net::{unattributed_inodes, Protocol, ScanSummary, Socket, SocketState};

fn socket(inode: u64, uid: u32) -> Socket {
    Socket {
        protocol: Protocol::Tcp,
        local: SocketAddr::from((Ipv4Addr::LOCALHOST, 0)),
        remote: None,
        state: SocketState::TimeWait,
        uid,
        user: None,
        inode,
        holders: Vec::new(),
        registered_service: None,
        dev_service: None,
    }
}

#[test]
fn inode_zero_is_never_offered_up_for_identification() {
    let sockets = vec![socket(0, 1000), socket(53180, 1000), socket(0, 0)];

    let inodes = unattributed_inodes(&sockets);

    assert_eq!(inodes, vec![53180]);
}

#[test]
fn an_all_inode_zero_scan_asks_for_nothing() {
    let sockets = vec![socket(0, 1000), socket(0, 0)];

    assert!(unattributed_inodes(&sockets).is_empty());
}

#[test]
fn scan_summary_still_counts_inode_zero_sockets_as_unattributed() {
    // ScanSummary::of() answers a different question than unattributed_inodes() — "how many
    // rows have no holder" stays a true fact about inode-0 sockets even though they are no
    // longer offered up as something an elevated lookup could fix.
    let sockets = vec![socket(0, 1000), socket(0, 2000), socket(53180, 1000)];

    let summary = ScanSummary::of(&sockets, 1000);

    assert_eq!(summary.total, 3);
    assert_eq!(summary.unattributed, 3);
    assert_eq!(summary.unattributed_other_user, 1);
}
