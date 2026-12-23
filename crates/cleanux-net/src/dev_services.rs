//! Ports that are not IANA-registered but are a strong local-development convention — the
//! port a `create-react-app`/Vite dev server, a Flask debug server, a default Redis or
//! MongoDB install, or a FastAPI/Django dev server binds without any configuration.
//!
//! This table is never merged into [`crate::services::REGISTERED_PORTS`], and the two are
//! kept disjoint by construction (see the `no_overlap_with_registered_ports` test in
//! `tests/phase-24d/dev_services.rs`): `services` answers a registry fact — what a port is
//! *assigned* to — while this module answers a much weaker claim — what a port is
//! *conventionally* used for by a class of tools that predates any registration and does not
//! consult one. A caller must never present both as the same kind of statement: the UI phrases
//! this one as "commonly used for X", never "registered for X" and never "this is X".
//!
//! Some ports the request that motivated this table named — 22, 80, 443, 5432, 8080, 9090 —
//! are excluded here on purpose because [`crate::services::registered_service`] already has a
//! real, different answer for them (ssh, http, https, postgresql, http-alt, and — notably —
//! `websm`, not the Prometheus the convention would suggest for 9090). Showing a dev-service
//! guess beside a genuine IANA registration on the same row would put two competing claims on
//! one socket; the registration wins every time, and this table simply does not compete.

/// `(port, development convention)`, sorted by port. Small and curated, like
/// [`crate::services::REGISTERED_PORTS`], and for the same reason: a linear/binary scan over a
/// handful of entries needs no `HashMap`.
const DEV_SERVICE_PORTS: &[(u16, &str)] = &[
    (3000, "Node/React dev server"),
    (5000, "Flask/dev server"),
    (6379, "Redis"),
    (8000, "FastAPI/Django dev server"),
    (27017, "MongoDB"),
];

/// The development convention for `port`, if this table carries one.
///
/// Callers decide *when* to ask — this phase's rule matches
/// [`crate::services::registered_service`]'s: for a listening socket only, and only once a
/// registered-service lookup for the same port has already come back empty.
#[must_use]
pub fn dev_service(port: u16) -> Option<&'static str> {
    DEV_SERVICE_PORTS
        .binary_search_by_key(&port, |(p, _)| *p)
        .ok()
        .map(|index| DEV_SERVICE_PORTS[index].1)
}

/// Exposed for `tests/phase-24d/dev_services.rs`, which lives outside the crate per the
/// project's "tests live in /tests/phase-N/" rule and so cannot see a private `const`.
#[doc(hidden)]
#[must_use]
pub fn dev_service_ports_for_test() -> &'static [(u16, &'static str)] {
    DEV_SERVICE_PORTS
}
