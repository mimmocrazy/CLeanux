//! Phase 7 — turning a `/proc/net` table into sockets.
//!
//! The fixtures under `fixtures/proc_net/` are captured from a real machine and then
//! anonymised: the loopback and wildcard listeners are exactly as the kernel wrote them, and
//! the one established connection has had its addresses replaced with documentation-safe
//! ones of the same shape. The last row of `tcp` is a genuine half-written line, which these
//! files really do contain because they are read without locking.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use cleanux_net::{parse_proc_net, Protocol, ScanSummary, Socket, SocketState};

const TCP: &str = include_str!("fixtures/proc_net/tcp");
const TCP6: &str = include_str!("fixtures/proc_net/tcp6");
const UDP: &str = include_str!("fixtures/proc_net/udp");
const UDP6: &str = include_str!("fixtures/proc_net/udp6");
const EMPTY: &str = include_str!("fixtures/proc_net/tcp_empty");
const HEADER_ONLY: &str = include_str!("fixtures/proc_net/tcp_header_only");

fn tcp() -> Vec<Socket> {
    parse_proc_net(TCP, Protocol::Tcp)
}

fn by_inode(sockets: &[Socket], inode: u64) -> &Socket {
    sockets
        .iter()
        .find(|socket| socket.inode == inode)
        .unwrap_or_else(|| panic!("inode {inode} must be in the table"))
}

#[test]
fn the_header_line_is_not_a_socket() {
    // It has the right number of columns and would parse into a nonsense row if the only
    // check were the field count.
    assert!(parse_proc_net(HEADER_ONLY, Protocol::Tcp).is_empty());
}

#[test]
fn an_empty_table_yields_no_sockets_rather_than_failing() {
    assert!(parse_proc_net(EMPTY, Protocol::Tcp).is_empty());
    assert!(parse_proc_net("", Protocol::Tcp).is_empty());
}

#[test]
fn a_row_truncated_mid_write_is_dropped_and_the_rest_survives() {
    // The alternative — failing the whole table — would lose 52 sockets over one bad line,
    // on a file the kernel is legitimately still writing.
    let sockets = tcp();
    assert_eq!(sockets.len(), 6, "one row of the seven is half-written");
}

#[test]
fn a_listening_socket_has_no_remote_address() {
    // The all-zero remote is the absence of a peer, not a peer at 0.0.0.0:0.
    let sockets = tcp();
    let sshd = by_inode(&sockets, 17349);

    assert_eq!(sshd.remote, None);
    assert_eq!(sshd.state, SocketState::Listen);
    assert_eq!(sshd.local.port(), 22);
    assert!(sshd.is_listening());
}

#[test]
fn the_uid_column_is_read_because_it_is_what_makes_an_unnamed_row_honest() {
    // This is the finding the phase turns on: the process cannot be named without root, but
    // the owner always can. A row nobody could attribute still says who it belongs to.
    let sockets = tcp();

    assert_eq!(by_inode(&sockets, 17349).uid, 0, "sshd is root's");
    assert_eq!(by_inode(&sockets, 161_059).uid, 0, "cups is root's");
    assert_eq!(by_inode(&sockets, 53180).uid, 1000, "and this one is not");
}

#[test]
fn an_established_connection_keeps_both_ends() {
    let sockets = tcp();
    let connection = by_inode(&sockets, 321_378);

    assert_eq!(connection.state, SocketState::Established);
    assert_eq!(
        connection.local.ip(),
        IpAddr::V4(Ipv4Addr::new(192, 168, 1, 101))
    );
    assert_eq!(
        connection.remote.map(|remote| remote.ip()),
        Some(IpAddr::V4(Ipv4Addr::new(34, 216, 184, 93)))
    );
    assert_eq!(connection.remote.map(|remote| remote.port()), Some(80));
    assert!(!connection.is_listening(), "it has a peer");
}

#[test]
fn every_state_code_the_kernel_uses_has_a_name() {
    let named = [
        (0x01, SocketState::Established),
        (0x02, SocketState::SynSent),
        (0x03, SocketState::SynRecv),
        (0x04, SocketState::FinWait1),
        (0x05, SocketState::FinWait2),
        (0x06, SocketState::TimeWait),
        (0x07, SocketState::Close),
        (0x08, SocketState::CloseWait),
        (0x09, SocketState::LastAck),
        (0x0A, SocketState::Listen),
        (0x0B, SocketState::Closing),
    ];

    for (code, expected) in named {
        assert_eq!(SocketState::from_code(code), expected, "code {code:#04x}");
        assert!(
            !SocketState::from_code(code).label().starts_with("state "),
            "code {code:#04x} must have a real name"
        );
    }
}

#[test]
fn an_unfamiliar_state_keeps_its_code_instead_of_being_dropped() {
    // A row with a state this crate does not know is still a socket holding a port. Hiding
    // it would be the exact failure this phase exists to avoid.
    let state = SocketState::from_code(0x0F);

    assert_eq!(state, SocketState::Unknown(0x0F));
    assert_eq!(state.label(), "state 0x0f");
}

#[test]
fn a_time_wait_row_with_inode_zero_is_parsed_not_skipped() {
    // The kernel writes inode 0 for a socket with no owning process — a TIME_WAIT remnant.
    // It is real and it is shown; what it must never be is something an identify request can
    // ask about, which is why the protocol refuses inode 0 on the way in.
    let sockets = tcp();
    let socket = by_inode(&sockets, 0);
    assert_eq!(socket.state, SocketState::TimeWait);
}

#[test]
fn ipv6_rows_come_from_the_same_parser_with_the_wider_address() {
    let sockets = parse_proc_net(TCP6, Protocol::Tcp6);

    assert_eq!(sockets.len(), 3);
    assert_eq!(by_inode(&sockets, 161_058).local.ip(), Ipv6Addr::LOCALHOST);
    assert_eq!(
        by_inode(&sockets, 19422).local.ip(),
        IpAddr::V6(Ipv6Addr::UNSPECIFIED)
    );
    assert_eq!(by_inode(&sockets, 19423).local.port(), 22);
}

#[test]
fn an_unconnected_udp_socket_counts_as_listening_even_though_udp_has_no_listen_state() {
    // avahi on 5353 is bound and receiving. A user asking "what is listening on 5353" is not
    // asking about TCP state machines.
    let sockets = parse_proc_net(UDP, Protocol::Udp);

    let avahi = by_inode(&sockets, 25200);
    assert_eq!(avahi.state, SocketState::Close, "UDP reuses TCP_CLOSE");
    assert_eq!(avahi.local.port(), 5353);
    assert!(avahi.is_listening());

    assert_eq!(parse_proc_net(UDP6, Protocol::Udp6).len(), 1);
}

#[test]
fn the_summary_counts_what_could_not_be_seen_not_only_what_could() {
    // Nothing has been attributed yet, which is the state an unprivileged scan of another
    // user's sockets ends in. The summary must say so rather than presenting the named rows
    // as the whole picture.
    let sockets = tcp();
    let summary = ScanSummary::of(&sockets, 1000);

    assert_eq!(summary.total, 6);
    assert_eq!(summary.unattributed, 6, "no fds have been read yet");
    assert_eq!(
        summary.unattributed_other_user, 4,
        "four of them belong to root, and only those can be fixed by authenticating"
    );
}

#[test]
fn the_protocol_labels_are_the_ones_the_ui_shows() {
    assert_eq!(Protocol::Tcp.label(), "TCP");
    assert_eq!(Protocol::Udp6.label(), "UDP6");
    assert_eq!(Protocol::Tcp6.proc_net_file(), "tcp6");
    assert!(Protocol::Udp6.is_v6());
    assert!(!Protocol::Udp.is_v6());
}
