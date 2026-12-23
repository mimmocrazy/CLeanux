//! Phase 34, item 10 (TC-M2) — `network.rs`'s two pieces of pure logic: the display sort and
//! the unprivileged-holder filter.
//!
//! `unprivileged_holders` used to take a concrete `ProcfsSource`, which meant it could only be
//! exercised against the real `/proc`. Phase 34 generalised it to any `ProcSource`, purely so
//! it could be run here against `FixtureSource` — the same fixture-backed test double
//! `tests/phase-7/fd_count.rs` already uses — rather than against the real filesystem. The
//! fixture at `tests/phase-7/fixtures/procfs` is reused as-is: pid 1000 has no `fd` directory
//! (an EACCES stand-in), pid 2000 holds sockets 53180 and 53181 among five descriptors, pid
//! 2001 is a forked child sharing socket 53180, and pid 3000 holds no sockets at all.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::PathBuf;

use cleanux_net::{Protocol, Socket, SocketState};
use cleanux_procs::FixtureSource;

use super::*;

fn fixture() -> FixtureSource {
    FixtureSource::new(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tests/phase-7/fixtures/procfs")
            .canonicalize()
            .expect("the phase-7 procfs fixture must exist"),
    )
}

fn socket(port: u16, state: SocketState, inode: u64) -> Socket {
    Socket {
        protocol: Protocol::Tcp,
        local: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
        remote: None,
        state,
        uid: 1000,
        user: None,
        inode,
        holders: Vec::new(),
        registered_service: None,
        dev_service: None,
    }
}

mod unprivileged_holders_tests {
    use super::*;

    #[test]
    fn a_process_with_no_fd_directory_contributes_no_holder() {
        // pid 1000 (EACCES stand-in) is filtered out before `stat` is ever read for it.
        let holders = unprivileged_holders(&fixture());
        assert!(
            holders.values().flatten().all(|h| h.pid != 1000),
            "a denied process must never appear as a holder"
        );
    }

    #[test]
    fn a_process_holding_no_sockets_contributes_no_holder() {
        // pid 3000 has a readable fd directory but nothing socket-shaped in it.
        let holders = unprivileged_holders(&fixture());
        assert!(holders.values().flatten().all(|h| h.pid != 3000));
    }

    #[test]
    fn a_socket_shared_by_a_forked_child_lists_both_pids() {
        let holders = unprivileged_holders(&fixture());
        let mut pids: Vec<i32> = holders
            .get(&53180)
            .expect("inode 53180 must have holders")
            .iter()
            .map(|h| h.pid)
            .collect();
        pids.sort_unstable();
        assert_eq!(pids, vec![2000, 2001]);
    }

    #[test]
    fn a_socket_held_by_only_one_process_lists_only_that_one() {
        let holders = unprivileged_holders(&fixture());
        let pids: Vec<i32> = holders
            .get(&53181)
            .expect("inode 53181 must have a holder")
            .iter()
            .map(|h| h.pid)
            .collect();
        assert_eq!(pids, vec![2000]);
    }

    #[test]
    fn holder_identity_carries_the_process_name() {
        let holders = unprivileged_holders(&fixture());
        let holder = holders
            .get(&53181)
            .and_then(|hs| hs.first())
            .expect("inode 53181 must resolve to pid 2000's holder");
        assert_eq!(holder.comm, "python3");
    }
}

mod sort_for_display_tests {
    use super::*;

    #[test]
    fn listening_sockets_sort_before_established_ones() {
        let mut sockets = vec![
            socket(443, SocketState::Established, 1),
            socket(80, SocketState::Listen, 2),
        ];

        sort_for_display(&mut sockets);

        assert_eq!(sockets[0].inode, 2, "the listening socket must come first");
        assert_eq!(sockets[1].inode, 1);
    }

    #[test]
    fn within_the_same_listening_state_lower_ports_come_first() {
        let mut sockets = vec![
            socket(8080, SocketState::Listen, 1),
            socket(22, SocketState::Listen, 2),
            socket(443, SocketState::Listen, 3),
        ];

        sort_for_display(&mut sockets);

        let ports: Vec<u16> = sockets.iter().map(|s| s.local.port()).collect();
        assert_eq!(ports, vec![22, 443, 8080]);
    }

    #[test]
    fn a_port_tie_breaks_on_inode_for_a_deterministic_order() {
        let mut sockets = vec![
            socket(8080, SocketState::Listen, 99),
            socket(8080, SocketState::Listen, 5),
        ];

        sort_for_display(&mut sockets);

        assert_eq!(sockets[0].inode, 5);
        assert_eq!(sockets[1].inode, 99);
    }
}
