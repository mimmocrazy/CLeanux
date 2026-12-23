//! What a port number is registered for, per IANA — a fact about a registry, not a claim
//! about this machine.
//!
//! [`registered_service`] answers "what is 631 registered for", never "what is running on
//! 631". The distinction is the whole point of this module: a port number cannot prove which
//! program opened it, so the UI built on this table must say *"registered for IPP"*, and must
//! never say *"this is CUPS"* — a claim this table has no way to support.
//!
//! The list is a curated ~60 entries relevant to a desktop machine, not a full mirror of
//! `/etc/services` or the IANA registry, which run to tens of thousands of assignments most
//! users will never see a socket for.

/// `(port, IANA-registered name)`, sorted by port so the table can be read as documentation
/// and searched with a linear scan — small enough that a `HashMap`'s overhead would not pay
/// for itself.
const REGISTERED_PORTS: &[(u16, &str)] = &[
    (20, "ftp-data"),
    (21, "ftp"),
    (22, "ssh"),
    (23, "telnet"),
    (25, "smtp"),
    (37, "time"),
    (53, "domain"),
    (67, "bootps"),
    (68, "bootpc"),
    (69, "tftp"),
    (70, "gopher"),
    (79, "finger"),
    (80, "http"),
    (88, "kerberos"),
    (110, "pop3"),
    (111, "sunrpc"),
    (113, "ident"),
    (119, "nntp"),
    (123, "ntp"),
    (135, "epmap"),
    (137, "netbios-ns"),
    (138, "netbios-dgm"),
    (139, "netbios-ssn"),
    (143, "imap"),
    (161, "snmp"),
    (162, "snmptrap"),
    (177, "xdmcp"),
    (179, "bgp"),
    (194, "irc"),
    (389, "ldap"),
    (443, "https"),
    (445, "microsoft-ds"),
    (465, "smtps"),
    (500, "isakmp"),
    (514, "syslog"),
    (515, "printer"),
    (543, "klogin"),
    (544, "kshell"),
    (548, "afpovertcp"),
    (554, "rtsp"),
    (587, "submission"),
    (631, "ipp"),
    (636, "ldaps"),
    (646, "ldp"),
    (873, "rsync"),
    (989, "ftps-data"),
    (990, "ftps"),
    (993, "imaps"),
    (995, "pop3s"),
    (1080, "socks"),
    (1194, "openvpn"),
    (1433, "ms-sql-s"),
    (1434, "ms-sql-m"),
    (1701, "l2tp"),
    (1723, "pptp"),
    (1883, "mqtt"),
    (2049, "nfs"),
    (3306, "mysql"),
    (3389, "ms-wbt-server"),
    (3690, "svn"),
    (4369, "epmd"),
    (5060, "sip"),
    (5061, "sips"),
    (5222, "xmpp-client"),
    (5269, "xmpp-server"),
    (5353, "mdns"),
    (5432, "postgresql"),
    (5900, "rfb"),
    (8080, "http-alt"),
    (9090, "websm"),
    (9418, "git"),
    (11211, "memcache"),
];

/// The IANA-registered name for `port`, if this table carries one.
///
/// Callers decide *when* to ask — this phase's rule is "for a listening socket only": a
/// registration describes what a port is for, and that reading only makes sense for a socket
/// actually offering something on it, not for one merely connected out on an ephemeral port
/// that happens to fall in this range.
#[must_use]
pub fn registered_service(port: u16) -> Option<&'static str> {
    REGISTERED_PORTS
        .binary_search_by_key(&port, |(p, _)| *p)
        .ok()
        .map(|index| REGISTERED_PORTS[index].1)
}

/// Exposed for `tests/phase-23d/services.rs`, which lives outside the crate per the project's
/// "tests live in /tests/phase-N/" rule and so cannot see a private `const`.
#[doc(hidden)]
#[must_use]
pub fn registered_ports_for_test() -> &'static [(u16, &'static str)] {
    REGISTERED_PORTS
}
