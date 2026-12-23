//! Phase 7 — matching sockets to the processes holding them open.
//!
//! Attribution is deliberately additive and deliberately incomplete. An unprivileged pass
//! names only the caller's own processes; an elevated one fills the gaps. Neither is allowed
//! to guess: an inode nobody claims stays empty and is counted as unattributed, because a
//! wrong name on a listening port is worse than no name at all.

use std::collections::HashMap;

use cleanux_net::{
    attribute, inode_map, parse_proc_net, socket_inode_from_link, unattributed_inodes, Holder,
    Protocol, ScanSummary,
};

const TCP: &str = include_str!("fixtures/proc_net/tcp");

fn holder(pid: i32, comm: &str) -> Holder {
    Holder {
        pid,
        comm: comm.to_string(),
        // Fixture data only: every call site in this file passes a small positive literal.
        #[allow(clippy::cast_sign_loss)]
        start_time: 4500 + pid as u64,
        exe: None,
        cmdline: Vec::new(),
    }
}

#[test]
fn a_socket_fd_yields_its_inode_and_nothing_else_does() {
    assert_eq!(socket_inode_from_link("socket:[53180]"), Some(53180));
    assert_eq!(socket_inode_from_link("socket:[53180]\n"), Some(53180));

    // Everything else in an fd directory. A parser that took "the digits between brackets"
    // would happily claim a pipe as a socket.
    for target in [
        "/home/user/data.log",
        "pipe:[99001]",
        "anon_inode:[eventpoll]",
        "anon_inode:[timerfd]",
        "/dev/null",
        "socket:[]",
        "socket:[abc]",
        "socket:53180",
        "",
    ] {
        assert_eq!(socket_inode_from_link(target), None, "{target:?}");
    }
}

#[test]
fn the_map_names_the_holder_of_each_inode() {
    let map = inode_map(vec![
        (holder(2000, "python3"), vec![53180, 53181]),
        (holder(3000, "idle-app"), vec![]),
    ]);

    assert_eq!(map[&53180][0].comm, "python3");
    assert_eq!(map[&53181][0].pid, 2000);
    assert!(!map.contains_key(&17349), "nothing claims sshd's socket");
}

#[test]
fn one_process_holding_a_socket_on_several_fds_is_still_one_holder() {
    // A `dup` gives the same socket two descriptors. Reporting the process twice would make
    // the UI say two things hold the port.
    let map = inode_map(vec![(holder(2000, "python3"), vec![53180, 53180, 53180])]);

    assert_eq!(map[&53180].len(), 1);
}

#[test]
fn two_processes_sharing_a_socket_after_fork_are_both_named() {
    // Both genuinely hold it. Picking one would be a guess, and the guess would be wrong
    // half the time about which process to offer to terminate.
    let map = inode_map(vec![
        (holder(2001, "python3"), vec![53180]),
        (holder(2000, "python3"), vec![53180]),
    ]);

    let holders = &map[&53180];
    assert_eq!(holders.len(), 2);
    assert_eq!(
        holders.iter().map(|h| h.pid).collect::<Vec<_>>(),
        vec![2000, 2001],
        "sorted, so the UI order does not depend on directory iteration order"
    );
}

#[test]
fn attribution_fills_the_rows_it_can_and_leaves_the_rest_empty() {
    let mut sockets = parse_proc_net(TCP, Protocol::Tcp);
    let map = inode_map(vec![(holder(2000, "python3"), vec![53180])]);

    attribute(&mut sockets, &map);

    let named = sockets.iter().find(|s| s.inode == 53180).expect("present");
    assert_eq!(named.holders.len(), 1);
    assert_eq!(named.holders[0].comm, "python3");

    let sshd = sockets.iter().find(|s| s.inode == 17349).expect("present");
    assert!(
        sshd.holders.is_empty(),
        "root's socket must stay unnamed, not be attributed to the nearest candidate"
    );
}

#[test]
fn a_second_pass_fills_the_gaps_without_disturbing_what_was_already_named() {
    // This is the shape of the elevated Identify: the unprivileged scan runs first, the user
    // authenticates, and the answer is merged into the same list they were already looking at.
    let mut sockets = parse_proc_net(TCP, Protocol::Tcp);

    attribute(
        &mut sockets,
        &inode_map(vec![(holder(2000, "python3"), vec![53180])]),
    );
    attribute(
        &mut sockets,
        &inode_map(vec![(holder(700, "sshd"), vec![17349])]),
    );

    assert_eq!(
        sockets
            .iter()
            .find(|s| s.inode == 17349)
            .expect("present")
            .holders[0]
            .comm,
        "sshd"
    );
    assert_eq!(
        sockets
            .iter()
            .find(|s| s.inode == 53180)
            .expect("present")
            .holders
            .len(),
        1,
        "the first pass's answer is neither lost nor duplicated"
    );
}

#[test]
fn attributing_the_same_holder_twice_does_not_duplicate_it() {
    let mut sockets = parse_proc_net(TCP, Protocol::Tcp);
    let map = inode_map(vec![(holder(2000, "python3"), vec![53180])]);

    attribute(&mut sockets, &map);
    attribute(&mut sockets, &map);

    assert_eq!(
        sockets
            .iter()
            .find(|s| s.inode == 53180)
            .expect("present")
            .holders
            .len(),
        1
    );
}

#[test]
fn a_holder_that_exited_between_the_two_reads_leaves_the_row_unattributed() {
    // The scan saw the socket; by the time the fds were read the process was gone. The row
    // says nobody was found, which is the truth, rather than naming whatever now has the pid.
    let mut sockets = parse_proc_net(TCP, Protocol::Tcp);

    attribute(&mut sockets, &HashMap::new());

    assert!(sockets.iter().all(|socket| socket.holders.is_empty()));
    assert_eq!(ScanSummary::of(&sockets, 1000).unattributed, sockets.len());
}

#[test]
fn the_identify_request_asks_only_about_the_rows_that_are_actually_missing() {
    // Not "everything": the elevated call carries exactly the gaps the user can see, and
    // carries nothing at all when there are none.
    let mut sockets = parse_proc_net(TCP, Protocol::Tcp);
    attribute(
        &mut sockets,
        &inode_map(vec![(holder(2000, "python3"), vec![53180])]),
    );

    let inodes = unattributed_inodes(&sockets);

    assert!(!inodes.contains(&53180), "already named");
    assert!(inodes.contains(&17349));
    assert_eq!(
        inodes,
        {
            let mut sorted = inodes.clone();
            sorted.sort_unstable();
            sorted
        },
        "sorted and deduplicated, so the request is stable between scans"
    );
}
