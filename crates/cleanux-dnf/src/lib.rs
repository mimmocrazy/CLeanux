//! Enumerating desktop applications dnf/rpm installed — the Fedora half of Phase 33's
//! unified uninstaller, mirroring `cleanux-dpkg::installed`'s own shape as closely as the two
//! tools' outputs allow.
//!
//! # Why `rpm`, never `dnf`
//!
//! `dnf`'s own startup (a Python process resolving its plugin stack) is slow compared to
//! `rpm`, which talks to the same on-disk database directly. The developer's explicit
//! performance requirement for this phase is that the installed-app listing shell out to
//! `rpm -qa --queryformat` and never `dnf` — the query format below is that exact string.
//!
//! # Why file ownership is resolved one path at a time
//!
//! `dpkg -S <path1> <path2> ...` can batch every `.desktop` file into one call because each
//! answer line echoes back the path it matched (`package: /path`) — correspondence survives
//! however many paths in the batch miss. `rpm -qf` does not: given several paths in one
//! invocation it still prints one package name (or nothing, to stderr) per match, with no
//! path attached, so a batched call's output cannot be attributed back to which input path it
//! answered once any path in the batch is unowned — which is the common case here, since a
//! hand-installed `.desktop` file with no owning package is expected, not exceptional.
//! Resolving ownership one `rpm -qf` call per `.desktop` file avoids that ambiguity outright,
//! at the cost of one process spawn per file rather than one total — correctness over speed
//! here, unlike the `-qa` listing itself, which stays the single fast call the performance
//! requirement asks for.
//!
//! # Package facts rpm cannot give
//!
//! `assemble_installed_apps`'s `PackageFacts::is_removable` checks `essential`, `priority`
//! and `status` — concepts dpkg's status database records natively and rpm's does not expose
//! the same way. Every rpm-sourced `PackageFacts` here reports `essential: false`,
//! `priority: "optional"` and `status: "install ok installed"` — true of everything `rpm -qa`
//! lists at all, since rpm's database, unlike dpkg's, keeps no "removed but not purged"
//! entries. Nothing is wrongly excluded from the list by these defaults; the privileged
//! uninstall action Phase 47 adds keeps its own from-scratch guard, the same way apt's,
//! snap's and Flatpak's each already do — this crate's optimism governs only what gets
//! *listed*, never what a privileged action is allowed to do.
//!
//! `%{ARCH}` is deliberately absent from the query format below (the developer's requirement
//! names the format string verbatim), so every [`PackageFacts::architecture`] this crate
//! produces is an empty string. `src-tauri/src/apps.rs::dnf_apps` reports that as `None`
//! rather than showing a blank value where an architecture belongs.

use cleanux_command::system_command;
use std::collections::HashMap;
use std::path::{Path, PathBuf};

use cleanux_concurrency::fan_out;
use cleanux_dpkg::{assemble_installed_apps, InstalledApp, PackageFacts};
use cleanux_procs::{DesktopEntry, DesktopIndex};

/// How many `.desktop` files have their owning package resolved at once. Each is still its own
/// `rpm -qf` call — see the module docs for why batching the *arguments* of one call is unsafe
/// — this only bounds how many of those single-path calls run concurrently.
const MAX_CONCURRENT_RPM_QUERIES: usize = 64;

/// Where dnf/rpm installs system-wide `.desktop` files — the same FHS location apt uses, but
/// named for this crate rather than imported from `cleanux_dpkg::APT_APPLICATIONS_DIR`: only
/// one of the two package managers is ever actually present on a given machine.
pub const RPM_APPLICATIONS_DIR: &str = "/usr/share/applications";

const RPM_BINARY: &str = "/usr/bin/rpm";

/// `rpm -qa`'s format string, used verbatim per the developer's performance requirement:
/// name, combined version-release, size (already bytes — unlike dpkg's `Installed-Size`,
/// rpm's `%{SIZE}` needs no ×1024 conversion), and a summary line that this crate parses but
/// currently discards (`InstalledApp` has nowhere to put it).
const RPM_QUERYFORMAT: &str = "%{NAME}\t%{VERSION}-%{RELEASE}\t%{SIZE}\t%{SUMMARY}\n";

/// Whether this machine has `rpm`. Distinct from `cleanux_distro::dnf_available` (which
/// checks for `dnf` itself, for coarse IA gating) and from `cleanux_updates::dnf_available`
/// (which also checks for `dnf`, since that crate calls `dnf` for update information) — this
/// one answers the one question this crate's own scan actually depends on.
#[must_use]
pub fn rpm_available() -> bool {
    binary_available(Path::new(RPM_BINARY))
}

/// Whether a given binary path exists. Split out so tests can point at a temp directory
/// instead of asserting things about the machine running them — same shape as
/// `cleanux_flatpak`/`cleanux_snap`/`cleanux_distro`'s own `binary_available`.
#[must_use]
pub fn binary_available(path: &Path) -> bool {
    path.is_file()
}

/// Scans `/usr/share/applications` for the dnf-installed applications a user can remove.
///
/// Unprivileged and read-only: nothing here writes anything or requires root. Deliberately
/// left untested directly — see `tests/phase-46/dnf_installed_apps.rs`'s doc comment for why,
/// following the same convention `cleanux_dpkg::scan_installed_apps` already established.
#[must_use]
pub fn scan_installed_apps() -> Vec<InstalledApp> {
    let apps_dir = Path::new(RPM_APPLICATIONS_DIR);
    let entries = list_system_desktop_entries(apps_dir);
    if entries.is_empty() {
        return Vec::new();
    }

    // One `rpm -qf` call per `.desktop` file, run concurrently instead of one after another —
    // each candidate keeps its own single-path call (see the module docs for why batching the
    // arguments is unsafe), only the waiting for all of them happens at once now.
    let candidates: Vec<(DesktopEntry, PathBuf)> = entries
        .into_iter()
        .map(|entry| {
            let path = apps_dir.join(format!("{}.desktop", entry.id));
            (entry, path)
        })
        .collect();

    let packages = fan_out(&candidates, MAX_CONCURRENT_RPM_QUERIES, |(_entry, path)| {
        owning_package(path)
    });

    let owned_entries: Vec<(DesktopEntry, String)> = candidates
        .into_iter()
        .zip(packages)
        .filter_map(|((entry, _path), package)| package.map(|package| (entry, package)))
        .collect();

    if owned_entries.is_empty() {
        return Vec::new();
    }

    let facts = parse_rpm_qa_output(&run_rpm_qa());

    // rpm exposes no equivalent of `apt-mark showmanual` this crate can read without shelling
    // out to `dnf` itself — an empty set here means every dnf-sourced app comes out of
    // `assemble_installed_apps` with `manually_installed: false`, which `dnf_apps` in
    // `src-tauri/src/apps.rs` reports as `None` (unknown), never as a claimed `false`.
    assemble_installed_apps(owned_entries, &facts, &std::collections::HashSet::new())
}

/// Every non-`NoDisplay` `.desktop` entry directly under `dir`. Duplicated from
/// `cleanux_dpkg::installed`, which does not export its own copy — see this module's docs for
/// why the two crates each keep their own from-scratch reader rather than sharing one.
fn list_system_desktop_entries(dir: &Path) -> Vec<DesktopEntry> {
    let index = DesktopIndex::from_dirs(std::slice::from_ref(&dir.to_path_buf()));
    index
        .entries()
        .filter(|entry| !entry.no_display)
        .cloned()
        .collect()
}

/// Runs `rpm -qa --queryformat '<RPM_QUERYFORMAT>'`, returning stdout regardless of exit
/// status — matching `cleanux_dpkg`'s own runners, on the same reasoning: a real answer on
/// stdout is never invalidated by an unrelated stderr diagnostic.
fn run_rpm_qa() -> String {
    system_command(RPM_BINARY)
        .arg("-qa")
        .arg("--queryformat")
        .arg(RPM_QUERYFORMAT)
        .env("LC_ALL", "C")
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

/// Parses `rpm -qa --queryformat '<RPM_QUERYFORMAT>'`'s stdout into package name →
/// [`PackageFacts`], covering every package on the machine — `rpm -qa` takes no name filter,
/// unlike `dpkg-query -W`, so there is no narrower call to make.
///
/// A line with fewer than four tab-separated fields is dropped rather than partially
/// trusted, mirroring `cleanux_dpkg::parse_dpkg_query_output`. An unparseable size is treated
/// as `0` for the same reason that function gives: removability never depends on size.
#[must_use]
pub fn parse_rpm_qa_output(output: &str) -> HashMap<String, PackageFacts> {
    let mut facts = HashMap::new();

    for line in output.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let [name, version, size_bytes, _summary] = fields[..] else {
            continue;
        };
        if name.is_empty() {
            continue;
        }

        facts.insert(
            name.to_string(),
            PackageFacts {
                version: version.to_string(),
                size_bytes: size_bytes.trim().parse::<u64>().unwrap_or(0),
                architecture: String::new(),
                essential: false,
                priority: "optional".to_string(),
                status: "install ok installed".to_string(),
            },
        );
    }

    facts
}

/// Runs `rpm -qf <path> --queryformat '%{NAME}\n'`, returning stdout regardless of exit
/// status. An unowned path (the common, expected case for a hand-installed `.desktop` file)
/// prints rpm's diagnostic to stderr and nothing to stdout, exactly like `dpkg -S`'s own miss
/// behaviour.
fn run_rpm_query_file(path: &Path) -> String {
    system_command(RPM_BINARY)
        .arg("-qf")
        .arg(path)
        .arg("--queryformat")
        .arg("%{NAME}\n")
        .env("LC_ALL", "C")
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

/// Parses one `rpm -qf --queryformat '%{NAME}\n'` answer into the owning package name.
///
/// `None` when the path is unowned (empty stdout) or owned by more than one package (more
/// than one non-empty line) — the multi-owner case is dropped rather than guessed at, the
/// same rule `cleanux_dpkg::parse_dpkg_search_output` applies to a path with more than one
/// owner.
#[must_use]
pub fn parse_rpm_query_file_output(output: &str) -> Option<String> {
    let mut names = output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    let first = names.next()?;
    if names.next().is_some() {
        return None;
    }
    Some(first.to_string())
}

/// Resolves one `.desktop` file's owning package, spawning `rpm -qf` — see the module docs
/// for why this happens one path at a time rather than batched.
fn owning_package(path: &Path) -> Option<String> {
    parse_rpm_query_file_output(&run_rpm_query_file(path))
}
