//! Phase 24D — the local-development-convention ports table.
//!
//! `dev_service` answers "is this port a common convention for local development", a weaker
//! claim than `registered_service`'s "what is this port registered for with IANA" — and the
//! two must never agree on the same port, or a socket could end up with two contradictory
//! badges. These tests mirror `tests/phase-23d/services.rs`'s shape for the parts that carry
//! over (sorted, deduplicated, no nearby-port guessing) and add the one property specific to
//! this table: total disjointness from `REGISTERED_PORTS`.

use cleanux_net::dev_service;
use cleanux_net::dev_services::dev_service_ports_for_test;
use cleanux_net::services::registered_ports_for_test;

#[test]
fn the_table_is_sorted_so_the_binary_search_is_valid() {
    let ports = dev_service_ports_for_test();
    assert!(ports.windows(2).all(|pair| pair[0].0 < pair[1].0));
}

#[test]
fn every_listed_convention_resolves() {
    assert_eq!(dev_service(3000), Some("Node/React dev server"));
    assert_eq!(dev_service(5000), Some("Flask/dev server"));
    assert_eq!(dev_service(6379), Some("Redis"));
    assert_eq!(dev_service(8000), Some("FastAPI/Django dev server"));
    assert_eq!(dev_service(27017), Some("MongoDB"));
}

#[test]
fn an_unlisted_port_yields_none_never_a_nearby_guess() {
    // 5000 and 6379 are both listed; 5001 and 6378 sit near them and must not resolve to
    // either just because they are close.
    assert_eq!(dev_service(5001), None);
    assert_eq!(dev_service(6378), None);
    assert_eq!(dev_service(49152), None);
}

#[test]
fn no_port_is_listed_twice() {
    let mut ports: Vec<u16> = dev_service_ports_for_test()
        .iter()
        .map(|(port, _)| *port)
        .collect();
    let before = ports.len();
    ports.dedup();
    assert_eq!(ports.len(), before);
}

/// The property this table exists to keep: a port is either a registry fact or a development
/// habit, never presented as both. 9090 is the port this test would catch a regression on —
/// the request that motivated this table called it "Prometheus", but IANA already has it as
/// `websm`, so it must not appear here.
#[test]
fn no_dev_service_port_is_also_iana_registered() {
    let registered: Vec<u16> = registered_ports_for_test()
        .iter()
        .map(|(p, _)| *p)
        .collect();
    for &(port, name) in dev_service_ports_for_test() {
        assert!(
            !registered.contains(&port),
            "port {port} ({name}) is listed as a dev convention but is also IANA-registered"
        );
    }
}
