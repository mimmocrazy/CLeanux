//! Enumerating desktop applications apt/dpkg installed — the apt half of Phase 33's unified
//! uninstaller.
//!
//! Unlike the rest of this crate, everything here spawns subprocesses (`dpkg -S`,
//! `dpkg-query`, `apt-mark showmanual`) instead of reading `/var/lib/dpkg/status` directly.
//! `dpkg -S`'s multi-pattern batch form is the only way to resolve many `.desktop` files to
//! their owning packages in one process spawn rather than one per file, and `dpkg-query -W`
//! answers the same question `dpkg -l` does but in a script-stable, tab-separated form.
//!
//! # Why only `/usr/share/applications`
//!
//! Snap and Flatpak also drop `.desktop` files under their own directories —
//! `cleanux_procs::desktop_directories` lists all six, for icon lookups elsewhere in the
//! app. Scanning only the system directory here means a Snap- or Flatpak-owned entry is
//! never misattributed to apt; it surfaces under its own source's card instead.
//!
//! # Why `dpkg -S`'s and `dpkg-query`'s exit codes are ignored
//!
//! Given several arguments in one call, both tools print one line to stdout per match and
//! one diagnostic line to stderr per miss — but the process's exit code is non-zero if
//! **any** argument misses, even when others matched. Confirmed empirically: a single
//! genuinely-owned path (or installed package) exits `0` alone, but adding one bogus
//! argument to the same invocation flips the exit code to `1` while the real matches still
//! print correctly. Since a hand-installed `.desktop` file with no owning package, or a
//! `.desktop` file naming an id that dpkg has since removed, is an expected, common case
//! here — not an error — the exit code carries no information this module needs. Only
//! stdout is parsed, tolerating a non-zero exit exactly the way `cleanux_flatpak`'s own
//! subprocess wrappers already treat an expected non-zero exit as informative rather than
//! fatal.

use cleanux_command::system_command;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use cleanux_procs::{DesktopEntry, DesktopIndex};
use serde::Serialize;

/// Where apt/dpkg installs system-wide `.desktop` files.
///
/// Deliberately narrower than `cleanux_procs::desktop_directories()` — see the module docs.
pub const APT_APPLICATIONS_DIR: &str = "/usr/share/applications";

/// Invoked by absolute path so a poisoned `PATH` cannot redirect it.
const DPKG_BINARY: &str = "/usr/bin/dpkg";
/// Invoked by absolute path so a poisoned `PATH` cannot redirect it.
const DPKG_QUERY_BINARY: &str = "/usr/bin/dpkg-query";
/// Invoked by absolute path so a poisoned `PATH` cannot redirect it.
const APT_MARK_BINARY: &str = "/usr/bin/apt-mark";

/// The `-Wf'...'` format string read from every package: name, version, size, architecture,
/// essential flag, priority, and status — everything [`PackageFacts`] holds.
const DPKG_QUERY_FORMAT: &str =
    "${Package}\t${Version}\t${Installed-Size}\t${Architecture}\t${Essential}\t${Priority}\t${Status}\n";

/// One apt-installed application the unified uninstaller offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct InstalledApp {
    /// The application's display name, e.g. `GNOME Calculator`.
    pub name: String,
    /// The `.desktop` file's id (filename stem), e.g. `org.gnome.Calculator`.
    pub desktop_id: String,
    /// The apt package name, e.g. `gnome-calculator`. What `apt-get remove` takes.
    pub package_name: String,
    /// `amd64`, `all`, `i386`…
    pub architecture: String,
    pub version: String,
    /// dpkg's `Installed-Size` is reported in KiB; this is that value ×1024.
    pub size_bytes: u64,
    /// The `Icon=` value from the `.desktop` file, if any — resolved to an actual icon file
    /// elsewhere, the same as every other source's listing.
    pub icon: Option<String>,
    /// Names of sibling applications backed by the same package, e.g. removing
    /// `soffice.desktop`'s package also removes these. Empty when this app's package backs
    /// only this one `.desktop` entry.
    pub shares_package_with: Vec<String>,
    /// Whether `apt-mark` considers this package manually installed, as opposed to pulled in
    /// as a dependency. Informational only — never a filter: a GUI app pulled in
    /// transitively by a metapackage is still a real, visible app.
    pub manually_installed: bool,
}

/// Facts about one package, as read from `dpkg-query`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PackageFacts {
    pub version: String,
    /// Already converted from dpkg's KiB to bytes.
    pub size_bytes: u64,
    pub architecture: String,
    /// `Essential: yes` — apt refuses to remove these outright; so does the helper.
    pub essential: bool,
    /// `required`, `important`, `standard`, `optional`, or `extra`.
    pub priority: String,
    /// The full three-word status, e.g. `install ok installed` or `deinstall ok config-files`.
    pub status: String,
}

impl PackageFacts {
    /// Hard exclusion, no override: essential, required/important priority, or not currently
    /// fully installed all disqualify a package from this uninstaller — mirrored verbatim by
    /// the privileged helper's own re-validation before it ever runs `apt-get remove`.
    #[must_use]
    pub fn is_removable(&self) -> bool {
        !self.essential
            && self.priority != "required"
            && self.priority != "important"
            && self.status == "install ok installed"
    }
}

/// Scans `/usr/share/applications` for the apt-installed applications a user can remove.
///
/// Unprivileged and read-only: nothing here writes anything or requires root.
#[must_use]
pub fn scan_installed_apps() -> Vec<InstalledApp> {
    let apps_dir = Path::new(APT_APPLICATIONS_DIR);
    let entries = list_system_desktop_entries(apps_dir);
    if entries.is_empty() {
        return Vec::new();
    }

    let paths: Vec<PathBuf> = entries
        .iter()
        .map(|entry| apps_dir.join(format!("{}.desktop", entry.id)))
        .collect();

    let owners = parse_dpkg_search_output(&run_dpkg_search(&paths));

    let owned_entries: Vec<(DesktopEntry, String)> = entries
        .into_iter()
        .zip(paths)
        .filter_map(|(entry, path)| owners.get(&path).cloned().map(|package| (entry, package)))
        .collect();

    if owned_entries.is_empty() {
        return Vec::new();
    }

    let mut package_names: Vec<String> = owned_entries.iter().map(|(_, p)| p.clone()).collect();
    package_names.sort_unstable();
    package_names.dedup();

    let facts = parse_dpkg_query_output(&run_dpkg_query(&package_names));
    let manually_installed = parse_manually_installed(&run_apt_mark_showmanual());

    assemble_installed_apps(owned_entries, &facts, &manually_installed)
}

/// Every non-`NoDisplay` `.desktop` entry directly under `dir` — no precedence merging
/// needed, since this scan only ever looks at one directory.
fn list_system_desktop_entries(dir: &Path) -> Vec<DesktopEntry> {
    let index = DesktopIndex::from_dirs(std::slice::from_ref(&dir.to_path_buf()));
    index
        .entries()
        .filter(|entry| !entry.no_display)
        .cloned()
        .collect()
}

/// Runs `dpkg -S <path> [<path> ...]`, returning stdout regardless of exit status. See the
/// module docs for why the exit code is not informative here.
fn run_dpkg_search(paths: &[PathBuf]) -> String {
    if paths.is_empty() {
        return String::new();
    }
    system_command(DPKG_BINARY)
        .arg("-S")
        .args(paths)
        .env("LC_ALL", "C")
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

/// Runs `dpkg-query -Wf'<format>' <name> [<name> ...]`, returning stdout regardless of exit
/// status. See the module docs for why the exit code is not informative here.
fn run_dpkg_query(names: &[String]) -> String {
    if names.is_empty() {
        return String::new();
    }
    system_command(DPKG_QUERY_BINARY)
        .arg("-W")
        .arg(format!("-f{DPKG_QUERY_FORMAT}"))
        .args(names)
        .env("LC_ALL", "C")
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

/// Runs `apt-mark showmanual`, returning stdout. Read once per scan; purely informational.
fn run_apt_mark_showmanual() -> String {
    system_command(APT_MARK_BINARY)
        .arg("showmanual")
        .env("LC_ALL", "C")
        .output()
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

/// Parses `dpkg -S`'s stdout into `.desktop` path → owning package name.
///
/// Each match line is `package: /path` — or, for a path with more than one owner (a
/// diversion, or a genuine conflict), `package1, package2: /path`. The multi-owner form is
/// dropped rather than guessed at: attributing a shared file to an arbitrarily-chosen one of
/// its owners would make "uninstall this app" remove the wrong package.
///
/// The path half is required to actually look like a path (start with `/`) before the line
/// is trusted at all — `dpkg-query`'s own miss diagnostic, `dpkg-query: no path found
/// matching pattern /foo`, also splits cleanly on `": "` and would otherwise be misread as
/// package `dpkg-query` owning the nonsense path "no path found matching pattern /foo".
#[must_use]
pub fn parse_dpkg_search_output(output: &str) -> HashMap<PathBuf, String> {
    let mut owners = HashMap::new();

    for line in output.lines() {
        let Some((packages, path)) = line.rsplit_once(": ") else {
            continue;
        };
        if packages.contains(',') {
            continue;
        }
        let package = packages.trim();
        let path = path.trim();
        if package.is_empty() || !path.starts_with('/') {
            continue;
        }
        owners.insert(PathBuf::from(path), package.to_string());
    }

    owners
}

/// Parses `dpkg-query -Wf'<DPKG_QUERY_FORMAT>'`'s stdout into package name → [`PackageFacts`].
///
/// A line with fewer than seven tab-separated fields (truncated output, a stray diagnostic)
/// is dropped rather than partially trusted. An unparseable `Installed-Size` is treated as
/// `0` — the package's removability never depends on its size, only on `is_removable`'s three
/// fields, so a bad size number must not hide an otherwise-valid entry.
#[must_use]
pub fn parse_dpkg_query_output(output: &str) -> HashMap<String, PackageFacts> {
    let mut facts = HashMap::new();

    for line in output.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        let [package, version, size_kib, architecture, essential, priority, status] = fields[..]
        else {
            continue;
        };
        if package.is_empty() {
            continue;
        }

        let size_bytes = size_kib.trim().parse::<u64>().unwrap_or(0) * 1024;

        facts.insert(
            package.to_string(),
            PackageFacts {
                version: version.to_string(),
                size_bytes,
                architecture: architecture.to_string(),
                essential: essential.eq_ignore_ascii_case("yes"),
                priority: priority.to_string(),
                status: status.to_string(),
            },
        );
    }

    facts
}

/// Parses `apt-mark showmanual`'s stdout — one package name per line — into a set.
#[must_use]
pub fn parse_manually_installed(output: &str) -> HashSet<String> {
    output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect()
}

/// Combines dpkg-owned desktop entries with package facts into the final uninstaller list.
///
/// Hard exclusion, no override: a package missing from `facts` at all (dpkg-query found
/// nothing for it — an inconsistency between `dpkg -S`'s and `dpkg-query`'s view of the
/// database) or one that fails [`PackageFacts::is_removable`] is dropped entirely, along with
/// every `.desktop` entry it backs.
///
/// A package backing more than one surviving `.desktop` entry produces one row per entry,
/// each carrying the sibling names in `shares_package_with` — the confirmation dialog is
/// where "removing this also removes: …" belongs, not the list view.
#[must_use]
pub fn assemble_installed_apps(
    owned_entries: Vec<(DesktopEntry, String)>,
    facts: &HashMap<String, PackageFacts>,
    manually_installed: &HashSet<String>,
) -> Vec<InstalledApp> {
    let mut by_package: HashMap<String, Vec<DesktopEntry>> = HashMap::new();
    for (entry, package) in owned_entries {
        by_package.entry(package).or_default().push(entry);
    }

    let mut apps = Vec::new();

    for (package, mut entries) in by_package {
        let Some(package_facts) = facts.get(&package) else {
            continue;
        };
        if !package_facts.is_removable() {
            continue;
        }

        entries.sort_by(|a, b| a.name.cmp(&b.name));
        let sibling_names: Vec<String> = entries.iter().map(|e| e.name.clone()).collect();
        let is_manually_installed = manually_installed.contains(&package);

        for entry in &entries {
            let shares_package_with: Vec<String> = sibling_names
                .iter()
                .filter(|name| *name != &entry.name)
                .cloned()
                .collect();

            apps.push(InstalledApp {
                name: entry.name.clone(),
                desktop_id: entry.id.clone(),
                package_name: package.clone(),
                architecture: package_facts.architecture.clone(),
                version: package_facts.version.clone(),
                size_bytes: package_facts.size_bytes,
                icon: entry.icon.clone(),
                shares_package_with,
                manually_installed: is_manually_installed,
            });
        }
    }

    apps.sort_by(|a, b| a.name.cmp(&b.name));
    apps
}
