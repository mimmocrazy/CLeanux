//! Finding packages that were removed but never purged.
//!
//! When you `apt remove` a package, dpkg keeps its configuration files and its database
//! entry forever, in the state `deinstall ok config-files` — `rc` in `dpkg -l`. Nothing in a
//! normal desktop session ever mentions these again. This crate finds them and reports
//! exactly what each one still holds on disk, so the UI can show that before anything is
//! purged.
//!
//! # Why this needs no privilege
//!
//! `/var/lib/dpkg/status` is world-readable, as is `/var/lib/dpkg/info/`. Scanning is
//! therefore entirely unprivileged, the same as reading `/proc` in Phase 1 and `~/.cache` in
//! Phase 2. Only the purge itself needs root, and that goes through the helper
//! ([`cleanux_protocol::Action::PurgePackages`]). This crate is never linked into the
//! privileged binary.
//!
//! Every function takes its paths as parameters rather than hardcoding `/var/lib/dpkg`, so
//! tests run against fixtures under `tests/phase-3/fixtures/` and never the machine's real
//! package database.
//!
//! [`installed`] is a different animal, added in Phase 33: it finds apt-installed
//! applications the unified uninstaller can remove, and unlike everything above it does spawn
//! subprocesses (`dpkg -S`, `dpkg-query`, `apt-mark`) rather than reading the status file
//! directly. See that module's own docs for why.

use std::path::{Path, PathBuf};

use md5::{Digest, Md5};
use serde::Serialize;

pub mod installed;

pub use installed::{
    assemble_installed_apps, parse_dpkg_query_output, parse_dpkg_search_output,
    parse_manually_installed, scan_installed_apps, InstalledApp, PackageFacts,
    APT_APPLICATIONS_DIR,
};

/// dpkg's status database, on a normal Debian/Ubuntu system.
pub const DPKG_STATUS_PATH: &str = "/var/lib/dpkg/status";

/// Where dpkg keeps each package's file list and maintainer scripts.
pub const DPKG_INFO_DIR: &str = "/var/lib/dpkg/info";

/// Where dpkg itself is installed, checked directly rather than walking `$PATH` — matching
/// `cleanux_flatpak`/`cleanux_snap`/`cleanux_distro`/`cleanux_dnf`'s own `binary_available`
/// idiom. Added in Phase 46: until a second installed-apps backend (`cleanux-dnf`) existed,
/// this crate's own scan was the only one there was, so nothing needed to ask first.
const DPKG_BINARY: &str = "/usr/bin/dpkg";

/// Whether this machine has dpkg. Distinct from `cleanux_updates`'s own `apt_available`
/// (which checks for `apt-get`, since that crate calls `apt-get`, not `dpkg`) — this one
/// answers the one question `crate::installed::scan_installed_apps` actually depends on.
#[must_use]
pub fn dpkg_available() -> bool {
    binary_available(Path::new(DPKG_BINARY))
}

/// Whether a given binary path exists. Split out so tests can point at a temp directory
/// instead of asserting things about the machine running them — same shape as
/// `cleanux_flatpak`/`cleanux_snap`/`cleanux_distro`'s own `binary_available`.
#[must_use]
pub fn binary_available(path: &Path) -> bool {
    path.is_file()
}

/// The status line that means "removed, but its configuration was kept".
const RESIDUAL_STATUS: &str = "deinstall ok config-files";

/// A package dpkg still remembers although the package itself is gone.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ResidualPackage {
    /// The bare package name, e.g. `linux-image-unsigned-7.0.0-27-generic`.
    pub name: String,
    /// `amd64`, `all`, `i386`… Always present in dpkg's status database.
    pub architecture: String,
    /// The unambiguous `name:architecture` form, which is what gets sent to the helper.
    ///
    /// Multi-arch systems can hold two entries with the same name, so the bare name is not
    /// a unique key. Qualifying it means the helper never has to guess which one was meant.
    pub selector: String,
    /// `Config-Version`: the version whose configuration is still on disk.
    pub version: Option<String>,
    /// The first line of `Description`, for the UI. Never the full prose.
    pub summary: String,
    /// The configuration files dpkg recorded for this package, each with its current state.
    pub conffiles: Vec<Conffile>,
    /// Leftovers under `/var/lib/dpkg/info/` — the `.list`, `.md5sums` and, notably, the
    /// `.postrm` maintainer script that a purge will execute as root.
    pub info_files: Vec<PathBuf>,
    /// Total size of everything above that actually exists on disk right now.
    pub bytes_on_disk: u64,
}

impl ResidualPackage {
    /// True when purging this package would only remove a database entry.
    ///
    /// Common in practice — most residual kernel packages have no `Conffiles:` at all — and
    /// the UI must say so rather than imply disk space is about to be reclaimed.
    #[must_use]
    pub fn is_database_entry_only(&self) -> bool {
        self.bytes_on_disk == 0
    }

    /// True when at least one configuration file no longer matches the checksum dpkg
    /// recorded, meaning the user edited it by hand.
    #[must_use]
    pub fn has_local_modifications(&self) -> bool {
        self.conffiles
            .iter()
            .any(|c| c.state == ConffileState::LocallyModified)
    }
}

/// One configuration file dpkg is still tracking.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Conffile {
    pub path: PathBuf,
    pub state: ConffileState,
    /// Zero when the file is no longer on disk.
    pub size_bytes: u64,
}

/// What has happened to a configuration file since dpkg installed it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ConffileState {
    /// Still byte-for-byte what the package shipped. Nothing of the user's is in it.
    Unmodified,
    /// The user edited it. **This is the one case where purging destroys something
    /// irreplaceable**, and the UI must say so before the user confirms.
    LocallyModified,
    /// The user already deleted it. There is nothing left to remove.
    AlreadyDeleted,
    /// It exists but could not be read, so no honest comparison is possible. Reported as
    /// its own state rather than quietly assumed unmodified.
    Unreadable,
}

/// Every package in `deinstall ok config-files`, sorted largest-on-disk first.
///
/// A malformed stanza is skipped rather than aborting the scan: dpkg's database is written
/// by other tools, and one unparseable entry must not hide every other finding.
#[must_use]
pub fn scan_residual_packages(status_path: &Path, info_dir: &Path) -> Vec<ResidualPackage> {
    let Ok(text) = std::fs::read_to_string(status_path) else {
        return Vec::new();
    };

    let mut packages: Vec<ResidualPackage> = parse_status(&text)
        .into_iter()
        .filter(|stanza| stanza.status.as_deref() == Some(RESIDUAL_STATUS))
        .filter_map(|stanza| build_package(stanza, info_dir))
        .collect();

    packages.sort_by(|a, b| {
        b.bytes_on_disk
            .cmp(&a.bytes_on_disk)
            .then_with(|| a.name.cmp(&b.name))
    });
    packages
}

/// Turns one residual stanza into a report of what is actually on disk.
///
/// Returns `None` when the stanza has no usable name or architecture — dpkg always writes
/// both, so their absence means the entry is malformed and cannot be acted on safely.
fn build_package(stanza: Stanza, info_dir: &Path) -> Option<ResidualPackage> {
    let name = stanza.name?;
    let architecture = stanza.architecture?;
    if name.is_empty() || architecture.is_empty() {
        return None;
    }

    let conffiles: Vec<Conffile> = stanza
        .conffiles
        .iter()
        .map(|(path, recorded_md5)| inspect_conffile(path, recorded_md5))
        .collect();

    let info_files = find_info_files(info_dir, &name, &architecture);

    let bytes_on_disk = conffiles.iter().map(|c| c.size_bytes).sum::<u64>()
        + info_files
            .iter()
            .map(|p| std::fs::metadata(p).map_or(0, |m| m.len()))
            .sum::<u64>();

    Some(ResidualPackage {
        selector: format!("{name}:{architecture}"),
        name,
        architecture,
        version: stanza.config_version.or(stanza.version),
        summary: stanza.summary.unwrap_or_default(),
        conffiles,
        info_files,
        bytes_on_disk,
    })
}

/// Compares a configuration file against the checksum dpkg recorded when it installed it.
///
/// The comparison is the whole point: a mismatch means the user edited the file, and that
/// turns "delete a leftover config" into "delete something the user wrote". MD5 is what
/// dpkg itself records, so this is a change detector against dpkg's own bookkeeping, not a
/// security decision.
fn inspect_conffile(path: &Path, recorded_md5: &str) -> Conffile {
    let Ok(metadata) = std::fs::symlink_metadata(path) else {
        return Conffile {
            path: path.to_path_buf(),
            state: ConffileState::AlreadyDeleted,
            size_bytes: 0,
        };
    };

    let size_bytes = metadata.len();

    let state = match std::fs::read(path) {
        Ok(bytes) if md5_hex(&bytes).eq_ignore_ascii_case(recorded_md5) => {
            ConffileState::Unmodified
        }
        Ok(_) => ConffileState::LocallyModified,
        Err(_) => ConffileState::Unreadable,
    };

    Conffile {
        path: path.to_path_buf(),
        state,
        size_bytes,
    }
}

/// Lowercase hex MD5, the form dpkg writes into `Conffiles:`.
#[must_use]
pub fn md5_hex(bytes: &[u8]) -> String {
    use std::fmt::Write;

    let digest = Md5::digest(bytes);
    digest.iter().fold(String::new(), |mut hex, b| {
        let _ = write!(hex, "{b:02x}");
        hex
    })
}

/// Files under `info_dir` belonging to this package.
///
/// dpkg names them `<package>.<ext>` for the native or `all` architecture and
/// `<package>:<arch>.<ext>` for a foreign one. The match is on the exact stem before the
/// first `.`, never a substring: `linux-image-generic.list` must not be attributed to a
/// package called `linux-image`.
///
/// The qualified form wins outright when it exists. On a multi-arch system the same name can
/// appear twice, and only one of the two owns the unqualified files — so attributing them to
/// both would double-count bytes and, worse, tell the user that purging the `i386` entry
/// deletes a `postrm` script that actually belongs to the `amd64` one.
fn find_info_files(info_dir: &Path, name: &str, architecture: &str) -> Vec<PathBuf> {
    let qualified = format!("{name}:{architecture}");

    let Ok(entries) = std::fs::read_dir(info_dir) else {
        return Vec::new();
    };

    let mut unqualified = Vec::new();
    let mut exact = Vec::new();

    for entry in entries.flatten() {
        let file_name = entry.file_name();
        let Some((stem, _)) = file_name.to_string_lossy().split_once('.').map(|(s, e)| {
            // Owned, so the borrow of file_name ends with this closure.
            (s.to_string(), e.to_string())
        }) else {
            continue;
        };

        if stem == qualified {
            exact.push(entry.path());
        } else if stem == name {
            unqualified.push(entry.path());
        }
    }

    let mut files = if exact.is_empty() { unqualified } else { exact };
    files.sort();
    files
}

/// One parsed stanza of the status database, reduced to the fields this crate uses.
#[derive(Debug, Default)]
struct Stanza {
    name: Option<String>,
    architecture: Option<String>,
    status: Option<String>,
    version: Option<String>,
    config_version: Option<String>,
    summary: Option<String>,
    /// `(path, recorded md5)`. The optional third field dpkg may append (`newconffile`,
    /// `obsolete`) is parsed and discarded: it describes dpkg's own upgrade bookkeeping,
    /// not whether the file is still there or edited, which is what this crate reports.
    conffiles: Vec<(PathBuf, String)>,
}

/// Splits the status database into stanzas and reads the fields of each.
///
/// The format is RFC-822-like: `Field: value` lines, with continuation lines starting with a
/// space or tab, and stanzas separated by a blank line. Continuations are why this cannot be
/// a line-by-line `starts_with` scan — `Description` and `Conffiles` both continue with
/// leading spaces, so the parser has to remember which field it is inside.
fn parse_status(text: &str) -> Vec<Stanza> {
    let mut stanzas = Vec::new();
    let mut current = Stanza::default();
    let mut started = false;
    let mut field = String::new();

    for line in text.lines() {
        if line.trim().is_empty() {
            if started {
                stanzas.push(std::mem::take(&mut current));
                started = false;
            }
            field.clear();
            continue;
        }

        if line.starts_with(' ') || line.starts_with('\t') {
            // A continuation line. Only two fields interest us here: Conffiles, whose
            // continuations are the entries themselves, and Description, whose first
            // continuation is discarded because the summary is on the Description line.
            if field == "conffiles" {
                if let Some(entry) = parse_conffile_line(line) {
                    current.conffiles.push(entry);
                }
            }
            continue;
        }

        let Some((key, value)) = line.split_once(':') else {
            // Not a field and not a continuation: unparseable. Skip the line rather than
            // the whole stanza, so one bad line cannot hide a real residual package.
            continue;
        };

        started = true;
        field = key.trim().to_ascii_lowercase();
        let value = value.trim().to_string();

        match field.as_str() {
            "package" => current.name = Some(value),
            "architecture" => current.architecture = Some(value),
            "status" => current.status = Some(value),
            "version" => current.version = Some(value),
            "config-version" => current.config_version = Some(value),
            "description" => current.summary = Some(value),
            _ => {}
        }
    }

    if started {
        stanzas.push(current);
    }

    stanzas
}

/// Parses one ` /path md5 [marker]` line from a `Conffiles:` block.
///
/// Peeling tokens off the right is what makes paths containing spaces work: the checksum,
/// and the optional `newconffile`/`obsolete` marker after it, are fixed-shape tokens at the
/// end, so whatever remains in front of them is the path — however many spaces it holds.
fn parse_conffile_line(line: &str) -> Option<(PathBuf, String)> {
    let line = line.trim();

    let (path, md5) = match line.rsplit_once(' ') {
        // ` /path md5` — no marker.
        Some((path, last)) if is_md5(last) => (path, last),
        // ` /path md5 marker` — drop the marker and take the token before it. The marker
        // describes dpkg's own upgrade bookkeeping, not whether the file is still there or
        // edited, which is what this crate reports.
        Some((rest, _marker)) => match rest.rsplit_once(' ') {
            Some((path, md5)) if is_md5(md5) => (path, md5),
            _ => return None,
        },
        None => return None,
    };

    // dpkg occasionally records an obsolete conffile with no checksum at all. Without one
    // there is nothing to compare against, so the entry is dropped rather than reported
    // with a state this crate would have to invent.
    if path.trim().is_empty() {
        return None;
    }

    Some((PathBuf::from(path.trim()), md5.to_ascii_lowercase()))
}

/// True for exactly 32 hex digits — the shape of every checksum dpkg writes.
fn is_md5(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|b| b.is_ascii_hexdigit())
}
