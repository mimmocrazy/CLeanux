//! Phase 31J — network interface classification, for the Home Network card's
//! `.header-aside`.
//!
//! `classify` reads a temp `/sys/class/net`-shaped fixture, never the real one: this
//! developer's own Wi-Fi interface is not something a test may depend on existing.

use cleanux_net::{classify_iface, IfaceKind};
use std::path::PathBuf;

/// A `/sys/class/net` stand-in in a temp directory, removed on drop.
struct SysClassNet {
    dir: PathBuf,
}

impl SysClassNet {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "cleanux-sys-class-net-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        Self { dir }
    }

    fn iface_dir(&self, iface: &str) -> PathBuf {
        let dir = self.dir.join(iface);
        std::fs::create_dir_all(&dir).expect("iface dir");
        dir
    }

    fn root(&self) -> &std::path::Path {
        &self.dir
    }
}

impl Drop for SysClassNet {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn a_wireless_marker_reads_as_wifi() {
    let sys = SysClassNet::new("wireless-marker");
    let iface = sys.iface_dir("wlan0");
    std::fs::create_dir_all(iface.join("wireless")).expect("wireless dir");
    // A wireless interface still reports ARPHRD_ETHER too — the wireless marker must win.
    std::fs::write(iface.join("type"), "1\n").expect("write type");

    assert_eq!(classify_iface("wlan0", sys.root()), IfaceKind::Wifi);
    assert_eq!(IfaceKind::Wifi.label(), "Wi-Fi");
}

#[test]
fn a_phy80211_marker_also_reads_as_wifi() {
    // The marker modern mac80211/cfg80211 drivers expose, distinct from the legacy WEXT
    // "wireless" directory checked above.
    let sys = SysClassNet::new("phy80211-marker");
    let iface = sys.iface_dir("wlp0s20f3");
    std::fs::create_dir_all(iface.join("phy80211")).expect("phy80211 dir");
    std::fs::write(iface.join("type"), "1\n").expect("write type");

    assert_eq!(classify_iface("wlp0s20f3", sys.root()), IfaceKind::Wifi);
}

#[test]
fn arphrd_ether_without_a_wireless_marker_reads_as_ethernet() {
    let sys = SysClassNet::new("ethernet");
    let iface = sys.iface_dir("eth0");
    std::fs::write(iface.join("type"), "1\n").expect("write type");

    assert_eq!(classify_iface("eth0", sys.root()), IfaceKind::Ethernet);
    assert_eq!(IfaceKind::Ethernet.label(), "Ethernet");
}

#[test]
fn a_non_ethernet_type_code_reads_as_other() {
    // 65534 is ARPHRD_NONE — a tunnel/VPN interface (e.g. tailscale0 on this developer's own
    // machine), neither Wi-Fi nor a plain Ethernet link.
    let sys = SysClassNet::new("tunnel");
    let iface = sys.iface_dir("tailscale0");
    std::fs::write(iface.join("type"), "65534\n").expect("write type");

    assert_eq!(classify_iface("tailscale0", sys.root()), IfaceKind::Other);
    assert_eq!(IfaceKind::Other.label(), "Network");
}

#[test]
fn a_missing_interface_directory_reads_as_other_rather_than_crashing() {
    let sys = SysClassNet::new("missing");

    assert_eq!(classify_iface("ghost0", sys.root()), IfaceKind::Other);
}
