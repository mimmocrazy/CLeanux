//! Phase 7 — the little-endian hex addresses in `/proc/net`.
//!
//! This parser gets its own file because getting it wrong does not fail loudly. A byte-order
//! mistake still produces a valid-looking address, so every row on the screen would be
//! confidently mislabelled and nothing would crash. The expectations below are therefore
//! written as literal addresses a person can check by eye against `ss -tulpn`.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use cleanux_net::{parse_hex_address, Protocol};

fn v4(field: &str) -> Option<SocketAddr> {
    parse_hex_address(field, Protocol::Tcp)
}

fn v6(field: &str) -> Option<SocketAddr> {
    parse_hex_address(field, Protocol::Tcp6)
}

#[test]
fn loopback_cups_reads_as_the_address_ss_would_print() {
    // The canonical example: 0100007F is 127.0.0.1, not 1.0.0.127.
    assert_eq!(
        v4("0100007F:0277"),
        Some(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 631))
    );
}

#[test]
fn the_wildcard_listener_on_port_22_is_all_zeroes() {
    assert_eq!(
        v4("00000000:0016"),
        Some(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 22))
    );
}

#[test]
fn a_routable_address_keeps_its_octets_in_order() {
    assert_eq!(
        v4("6501A8C0:C1B2"),
        Some(SocketAddr::new(
            IpAddr::V4(Ipv4Addr::new(192, 168, 1, 101)),
            49586
        ))
    );
}

#[test]
fn ipv6_swaps_each_four_byte_group_independently() {
    // ::1 is the case that catches a parser swapping the whole 16 bytes instead of each
    // group: reversing all of them would put the 01 at the front and yield 100:: .
    assert_eq!(
        v6("00000000000000000000000001000000:0277"),
        Some(SocketAddr::new(IpAddr::V6(Ipv6Addr::LOCALHOST), 631))
    );
}

#[test]
fn the_ipv6_wildcard_is_the_unspecified_address() {
    assert_eq!(
        v6("00000000000000000000000000000000:0016"),
        Some(SocketAddr::new(IpAddr::V6(Ipv6Addr::UNSPECIFIED), 22))
    );
}

#[test]
fn a_link_local_address_survives_the_group_swap() {
    assert_eq!(
        v6("000080FE0000000078563412F0DEBC9A:0016"),
        Some(SocketAddr::new(
            IpAddr::V6(Ipv6Addr::new(
                0xfe80, 0x0000, 0x0000, 0x0000, 0x1234, 0x5678, 0x9abc, 0xdef0
            )),
            22
        ))
    );
}

#[test]
fn the_port_half_is_plain_big_endian() {
    // Unlike the address, the port is not byte-swapped. 1F90 is 8080, not 36895.
    assert_eq!(v4("0100007F:1F90").map(|a| a.port()), Some(8080));
    assert_eq!(v4("0100007F:0050").map(|a| a.port()), Some(80));
    assert_eq!(v4("0100007F:FFFF").map(|a| a.port()), Some(65535));
}

#[test]
fn an_address_of_the_wrong_width_for_its_protocol_is_refused() {
    // An IPv4 field read as IPv6, or the reverse, would otherwise parse into a plausible
    // address made of the wrong bytes.
    assert_eq!(v6("0100007F:0277"), None);
    assert_eq!(v4("00000000000000000000000001000000:0277"), None);
}

#[test]
fn malformed_fields_yield_none_and_never_panic() {
    // These files are read without locking, so a half-written row is normal. Every one of
    // these must be a `None`, not an unwrap on a slice index.
    for field in [
        "",
        ":",
        "0100007F",
        "0100007F:",
        ":0277",
        "ZZZZZZZZ:0277",
        "0100007F:ZZZZ",
        "0100007F:10000",   // past u16
        "0100007F:0277:99", // split_once takes the first colon, leaving a bad port
        "0100007",          // truncated mid-write
    ] {
        assert_eq!(v4(field), None, "{field:?} must not parse");
    }
}

#[test]
fn a_truncated_ipv6_field_yields_none() {
    for field in ["000080FE00000000785634:0016", "0000:0016", ":"] {
        assert_eq!(v6(field), None, "{field:?} must not parse");
    }
}
