//! What kind of link a network interface is, and which one is actually busy.
//!
//! Both questions are answered from `/sys/class/net`, world-readable and free of any
//! `dmidecode`/root dependency — in keeping with everything else in this crate. "Which
//! interface" matters because [`crate::net_dev::NetDevSampler`] only ever hands back one
//! system-wide summed rate; the Home Network card wants to name the interface that summed
//! rate is actually about.

use std::collections::HashMap;
use std::path::Path;

/// What a network interface physically is, as far as an unprivileged sysfs read can tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IfaceKind {
    Wifi,
    Ethernet,
    /// Neither marker matched: a VPN tunnel, a container `veth`, loopback, or anything else
    /// sysfs does not tag as either. Never guessed at.
    Other,
}

impl IfaceKind {
    /// The word the Home Network card's `.header-aside` shows.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            IfaceKind::Wifi => "Wi-Fi",
            IfaceKind::Ethernet => "Ethernet",
            IfaceKind::Other => "Network",
        }
    }
}

/// Classifies `iface` by what exists under `{sys_class_net_root}/{iface}/`, a parameter
/// rather than the hardcoded `/sys/class/net` so tests build their own tiny fixture tree.
///
/// Wi-Fi is a `wireless` or `phy80211` entry — the two markers the kernel has used across
/// driver generations (legacy WEXT drivers expose the former, modern `cfg80211`/`mac80211`
/// ones the latter; a real wireless interface commonly has both, but only one is guaranteed).
/// Ethernet falls back to `ARPHRD_ETHER` (`"1"`) in the interface's `type` file — the same
/// number every real Ethernet NIC and every plain bridge/veth reports, so it is only checked
/// once Wi-Fi's own, more specific marker has already come back negative.
#[must_use]
pub fn classify(iface: &str, sys_class_net_root: &Path) -> IfaceKind {
    let iface_dir = sys_class_net_root.join(iface);

    if iface_dir.join("wireless").exists() || iface_dir.join("phy80211").exists() {
        return IfaceKind::Wifi;
    }

    match std::fs::read_to_string(iface_dir.join("type")) {
        Ok(text) if text.trim() == "1" => IfaceKind::Ethernet,
        _ => IfaceKind::Other,
    }
}

/// The busiest interface between two `/proc/net/dev` readings — the name to put beside the
/// summed rate [`crate::net_dev::NetDevSampler`] already reports.
///
/// "Busiest" means the largest positive `(rx + tx)` byte delta between `current` and
/// `previous`, the same two per-interface maps [`crate::net_dev::NetDevSampler`] already
/// diffs before summing. When every interface is idle (every delta zero) or there is no
/// previous reading to diff against at all, this falls back to the interface with the
/// largest cumulative total in `current` — an idle machine still gets a name to show, rather
/// than none at all. Ties at either stage keep the alphabetically-first interface name, so
/// the result is deterministic regardless of `HashMap` iteration order.
#[must_use]
pub fn primary_interface(
    current: &HashMap<String, (u64, u64)>,
    previous: &HashMap<String, (u64, u64)>,
) -> Option<String> {
    let mut names: Vec<&String> = current.keys().collect();
    names.sort();

    let mut best_by_delta: Option<(&str, u64)> = None;
    for name in &names {
        // `name` came from `current.keys()` two lines above, so this lookup cannot miss.
        let &(rx, tx) = current
            .get(name.as_str())
            .expect("name was just collected from current.keys()");
        let Some(&(previous_rx, previous_tx)) = previous.get(name.as_str()) else {
            continue;
        };
        let delta = rx.saturating_sub(previous_rx) + tx.saturating_sub(previous_tx);
        if delta == 0 {
            continue;
        }
        if best_by_delta.is_none_or(|(_, best)| delta > best) {
            best_by_delta = Some((name.as_str(), delta));
        }
    }
    if let Some((name, _)) = best_by_delta {
        return Some(name.to_string());
    }

    let mut best_by_total: Option<(&str, u64)> = None;
    for name in &names {
        let &(rx, tx) = current
            .get(name.as_str())
            .expect("name was just collected from current.keys()");
        let total = rx.saturating_add(tx);
        if best_by_total.is_none_or(|(_, best)| total > best) {
            best_by_total = Some((name.as_str(), total));
        }
    }
    best_by_total.map(|(name, _)| name.to_string())
}
