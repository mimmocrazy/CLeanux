//! What kind of storage a mounted filesystem actually sits on.
//!
//! The Home Disk card wants to say "NVMe SSD" or "HDD" next to the fullness figure, and every
//! bit of evidence for that is world-readable: no `dmidecode`, no root, no new privileged
//! `Action`. NVMe is SSD by protocol, so a device name alone settles it. Everything else needs
//! one read of `/sys/block/<disk>/queue/rotational` — `"0"` means solid-state, `"1"` means
//! spinning — against the *whole-disk* name, since the kernel does not expose a `rotational`
//! file per partition.

use std::path::Path;

/// What a filesystem's backing device physically is, as far as an unprivileged read can tell.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiskMedium {
    /// NVMe is solid-state by protocol; a `nvme*` device name is answer enough on its own.
    Nvme,
    Ssd,
    Hdd,
    /// The device name did not match a known convention, or `rotational` could not be read —
    /// a network share, an unusual mapper device, or a sandboxed/virtualized environment with
    /// no matching `/sys/block` entry. Never guessed at.
    Unknown,
}

impl DiskMedium {
    /// The word the Home Disk card's `.header-aside` shows.
    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            DiskMedium::Nvme => "NVMe SSD",
            DiskMedium::Ssd => "SSD",
            DiskMedium::Hdd => "HDD",
            DiskMedium::Unknown => "Disk",
        }
    }
}

/// Classifies the device behind `source` (a `/proc/mounts` source field, e.g.
/// `"/dev/nvme0n1p2"` or `"/dev/sda1"`), reading `rotational` under `sys_block_root` rather
/// than the hardcoded `/sys/block` — a parameter so tests point it at a temporary directory
/// instead of the real system, per this project's test-isolation rule.
#[must_use]
pub fn classify(source: &str, sys_block_root: &Path) -> DiskMedium {
    let device = source.strip_prefix("/dev/").unwrap_or(source);

    if device.starts_with("nvme") {
        return DiskMedium::Nvme;
    }

    let whole_disk = whole_disk_name(device);
    let rotational = sys_block_root.join(&whole_disk).join("queue/rotational");

    match std::fs::read_to_string(rotational) {
        Ok(text) => match text.trim() {
            "0" => DiskMedium::Ssd,
            "1" => DiskMedium::Hdd,
            _ => DiskMedium::Unknown,
        },
        Err(_) => DiskMedium::Unknown,
    }
}

/// Strips a partition suffix off a `/proc/mounts` device name, leaving the whole-disk name
/// `/sys/block` actually has an entry for: `"sda1"` → `"sda"`, `"mmcblk0p1"` → `"mmcblk0"`.
/// A name that matches no known convention — a mapper device, a network share, an already
/// whole-disk name — is returned unchanged; `classify` simply finds no matching
/// `/sys/block` entry for it and reports `Unknown` rather than guessing.
fn whole_disk_name(device: &str) -> String {
    if let Some(rest) = device.strip_prefix("mmcblk") {
        if let Some(p_index) = rest.find('p') {
            let (controller, after_p) = rest.split_at(p_index);
            let partition = &after_p[1..];
            if !partition.is_empty() && partition.bytes().all(|b| b.is_ascii_digit()) {
                return format!("mmcblk{controller}");
            }
        }
        return device.to_string();
    }

    for prefix in ["sd", "vd", "xvd"] {
        if let Some(rest) = device.strip_prefix(prefix) {
            let letters = rest.bytes().take_while(|b| b.is_ascii_lowercase()).count();
            if letters > 0 {
                return format!("{prefix}{}", &rest[..letters]);
            }
        }
    }

    device.to_string()
}
