//! Detects which Linux distribution family this machine belongs to, and whether the
//! Fedora/Arch package-manager binaries (`dnf`, `pacman`) exist.
//!
//! # Why this exists
//!
//! Phases 1-44 could assume Debian/Ubuntu: every scan and every privileged action was
//! written directly against `dpkg`/`apt`. Extending CLeanux to Fedora and Arch needs a
//! single, shared answer to "which family am I on" that the rest of the app — frontend
//! included — can read, rather than each new manager's code independently guessing.
//!
//! # Detection is a hint, never a gate
//!
//! `Distro` drives coarse decisions only: which manager-specific UI even mounts its probes,
//! and whether to show an honest "not yet" message instead of a Debian-shaped feature. It is
//! never the sole authority on whether a privileged action is safe to offer — a machine can
//! misreport `ID_LIKE`, or run a derivative distro with its own package manager layered on
//! top. Whether `dnf`/`pacman` actually exist and answer stays a separate, binary-existence
//! probe ([`dnf_available`], [`pacman_available`]), following the same "a missing binary
//! degrades gracefully, it never causes an error" principle Phase 4 established for
//! snap/flatpak.

use std::fs;
use std::path::Path;
use std::sync::OnceLock;

use serde::Serialize;

/// The distribution families CLeanux tells apart.
///
/// `OpenSuse` is recognised even though no openSUSE support is built (Phases 45-50 cover
/// Debian/Ubuntu, Fedora and Arch only) — the Cleaner → Configs tab uses it to show an honest
/// "coming soon" message on openSUSE too, rather than a broken-looking scan attempt.
///
/// `Unknown` keeps the raw `ID=` value from `/etc/os-release` rather than discarding it, so a
/// distro this crate does not yet recognise is still nameable in the UI and in bug reports.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "family", content = "raw")]
pub enum Distro {
    Debian,
    Fedora,
    Arch,
    OpenSuse,
    Unknown(String),
}

/// Where a live system's distro facts live. Read directly, never via a subprocess (no
/// `lsb_release`, no `hostnamectl`) — matching this codebase's existing preference for
/// parsing a stable file over shelling out (see `cleanux-dpkg`'s `/var/lib/dpkg/status`
/// parsing).
const OS_RELEASE_PATH: &str = "/etc/os-release";

static DETECTED: OnceLock<Distro> = OnceLock::new();

/// The cached, real-machine answer.
///
/// `/etc/os-release` is read at most once per process: nothing here re-reads the file on
/// every tab switch or IPC round trip, which matters once the frontend starts asking on
/// every relevant mount rather than once at startup.
#[must_use]
pub fn detect() -> Distro {
    DETECTED
        .get_or_init(|| {
            let contents = fs::read_to_string(OS_RELEASE_PATH).unwrap_or_default();
            detect_from_str(&contents)
        })
        .clone()
}

/// The pure core: parses `os-release`'s `KEY=VALUE` format directly, matching `ID=` and,
/// where the exact `ID` isn't one of the four families, its declared `ID_LIKE=` fallbacks
/// (this is how Manjaro, which sets `ID=manjaro` and `ID_LIKE=arch`, resolves to `Arch`).
///
/// Tested only via fixtures (`tests/phase-45/fixtures/`) — `detect()` above is the thin I/O
/// wrapper, exercised only through this pure counterpart, following this codebase's existing
/// convention (`cleanux-distro` -> `cleanux-dpkg`'s `scan_residual_packages`/`installed.rs`
/// split, `cleanux-updates`'s `parse_apt_simulation`).
#[must_use]
pub fn detect_from_str(contents: &str) -> Distro {
    let mut id: Option<String> = None;
    let mut id_like: Vec<String> = Vec::new();

    for line in contents.lines() {
        let Some((key, value)) = line.trim().split_once('=') else {
            continue;
        };
        let value = unquote(value.trim()).to_ascii_lowercase();
        match key.trim() {
            "ID" => id = Some(value),
            "ID_LIKE" => id_like = value.split_whitespace().map(str::to_string).collect(),
            _ => {}
        }
    }

    let Some(id) = id else {
        return Distro::Unknown(String::new());
    };

    if id == "ubuntu" || id == "debian" || id_like.iter().any(|l| l == "debian") {
        return Distro::Debian;
    }
    if id == "fedora" || id == "rhel" || id_like.iter().any(|l| l == "fedora" || l == "rhel") {
        return Distro::Fedora;
    }
    if id == "arch" || id == "manjaro" || id_like.iter().any(|l| l == "arch") {
        return Distro::Arch;
    }
    if id == "opensuse"
        || id.starts_with("opensuse-")
        || id == "sles"
        || id_like.iter().any(|l| l.starts_with("suse"))
    {
        return Distro::OpenSuse;
    }

    Distro::Unknown(id)
}

/// Strips one layer of matching double quotes, the way `os-release` values are usually
/// written (`ID="fedora"`) though the format does not require it (Arch's own `/etc/os-release`
/// leaves `ID=arch` bare).
fn unquote(value: &str) -> &str {
    value
        .strip_prefix('"')
        .and_then(|v| v.strip_suffix('"'))
        .unwrap_or(value)
}

/// Where Fedora's and Arch's package managers install, checked directly rather than walking
/// `$PATH` — matching `cleanux-flatpak`/`cleanux-snap`'s own `binary_available` idiom.
const DNF_BINARY: &str = "/usr/bin/dnf";
const PACMAN_BINARY: &str = "/usr/bin/pacman";

/// Present on every system started from an OSTree or bootc image: Silverblue, Kinoite, Bluefin,
/// Bazzite and the like. The same file rpm-ostree and systemd's own units look for.
const IMAGE_MARKER: &str = "/run/ostree-booted";

/// Whether this system is one image, replaced whole at a restart, rather than a set of packages.
#[must_use]
pub fn image_based() -> bool {
    Path::new(IMAGE_MARKER).exists()
}

/// Whether this machine is managed with `dnf`.
///
/// Image-based systems ship the program too, and it refuses to change anything there: the
/// system folders are read-only and the packages belong to the image.
#[must_use]
pub fn dnf_available() -> bool {
    dnf_manages(binary_available(Path::new(DNF_BINARY)), image_based())
}

/// [`dnf_available`]'s decision, apart from the machine it is asked on.
#[must_use]
pub fn dnf_manages(installed: bool, image_based: bool) -> bool {
    installed && !image_based
}

/// Whether this machine has `pacman`. See [`dnf_available`].
#[must_use]
pub fn pacman_available() -> bool {
    binary_available(Path::new(PACMAN_BINARY))
}

/// Whether a given binary path exists as a regular file. Split out so tests can point at a
/// temp directory instead of asserting things about the machine running them — same shape as
/// `cleanux_flatpak::binary_available`/`cleanux_snap::binary_available`. `is_file` rather than
/// `exists` on purpose: a directory left behind at the expected path (e.g. after a package is
/// removed) is not a binary, and must not read as one being available.
#[must_use]
pub fn binary_available(path: &Path) -> bool {
    path.is_file()
}
