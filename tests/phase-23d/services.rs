//! Phase 23D — the IANA-registered-ports table.
//!
//! `registered_service` answers "what is this port registered for", never "what is running on
//! it". These tests exist to keep that promise mechanical: a lookup near a real entry must not
//! resolve to it, and the table itself must stay sorted and duplicate-free or the binary search
//! silently starts lying.

use cleanux_net::registered_service;
use cleanux_net::services::registered_ports_for_test;

#[test]
fn the_table_is_sorted_so_the_binary_search_is_valid() {
    let ports = registered_ports_for_test();
    assert!(ports.windows(2).all(|pair| pair[0].0 < pair[1].0));
}

#[test]
fn a_registered_port_resolves() {
    assert_eq!(registered_service(631), Some("ipp"));
    assert_eq!(registered_service(22), Some("ssh"));
}

#[test]
fn an_unregistered_port_yields_none_never_a_nearby_guess() {
    // 631 and 636 are both registered; 632 sits between them and must not resolve to either
    // just because it is close.
    assert_eq!(registered_service(632), None);
    assert_eq!(registered_service(49152), None);
}

#[test]
fn no_port_is_listed_twice() {
    let mut ports: Vec<u16> = registered_ports_for_test()
        .iter()
        .map(|(port, _)| *port)
        .collect();
    let before = ports.len();
    ports.dedup();
    assert_eq!(ports.len(), before);
}
