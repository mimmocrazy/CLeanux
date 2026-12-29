//! What is out of date, across the package managers that ship software to this machine.
//!
//! # Why this crate exists separately from the ones that clean
//!
//! Phases 3 and 4 answered "what can be removed". This one answers "what is behind", which
//! turns out to be a harder question to answer honestly. `apt list --upgradable` and
//! `apt-get -s upgrade` disagree on this machine — two packages against none — and neither
//! is lying: the first lists what has a newer candidate, the second what apt would actually
//! do. The difference is Ubuntu's phased rollout, and a tool that shows only the first number
//! is telling the user about work that pressing its own button will not perform.
//!
//! So the rule here is that **the simulation is the answer**. Everything the user sees about
//! what will happen comes from `apt-get -s`, parsed from the same output apt prints before it
//! acts. The upgradable list is used only to explain what the simulation left out.
//!
//! # Privilege
//!
//! Nothing in this crate needs any. `apt list`, `apt-get -s`, `apt-cache policy`,
//! `snap refresh --list`, `flatpak remote-ls --updates` and `dnf check-update` all answer an
//! unprivileged caller. Only applying an update needs root, and that lives in the helper
//! behind a closed enum.

#![forbid(unsafe_code)]

use cleanux_brew::{Brew, BrewUpdate};
use cleanux_command::system_command;
use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::SystemTime;

use serde::{Deserialize, Serialize};

pub mod removal;
pub mod system_image;

/// Read-only commands this crate runs. Absolute paths, never resolved through `PATH`.
const APT_GET: &str = "/usr/bin/apt-get";
const APT: &str = "/usr/bin/apt";
const APT_CACHE: &str = "/usr/bin/apt-cache";
const SNAP: &str = "/usr/bin/snap";
const FLATPAK: &str = "/usr/bin/flatpak";
/// Read-only: `dnf check-update` only lists what is available, never installs it.
const DNF: &str = "/usr/bin/dnf";

/// Where dnf5 keeps root's index: the one the system refreshes, and the helper too.
const DNF_SYSTEM_INDEX: &str = "/var/cache/libdnf5";
const PACMAN: &str = "/usr/bin/pacman";

/// Why an available upgrade is not in the simulation.
///
/// `Ready` is the only status that means "pressing the button installs this". The other two
/// exist so the UI can say *why* a package it just listed is not going to be touched, which
/// is the question a number alone leaves the user asking.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UpgradeStatus {
    /// `apt-get -s upgrade` would install it.
    Ready,
    /// Deferred by Ubuntu's phased rollout. `percent` is how far the rollout has reached.
    Phased { percent: Option<u8> },
    /// Kept back for another reason — typically a new dependency `upgrade` may not add.
    HeldBack,
}

/// One package with a newer version available.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Upgrade {
    pub name: String,
    pub architecture: String,
    pub from_version: String,
    pub to_version: String,
    /// The pocket the new version comes from, e.g. `resolute-updates`.
    pub origin: String,
    /// Whether that pocket is a security one. Marked, never silently reordered.
    pub security: bool,
    pub status: UpgradeStatus,
}

/// What `apt-get -s` says it would do.
///
/// `remove` is the field the helper's guard reads. Everything else is for the preview.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Simulation {
    /// `Inst` lines: package names, in apt's own order.
    pub install: Vec<String>,
    /// `Remv` and `Purg` lines. A non-empty list here is what makes the helper refuse.
    ///
    /// Both prefixes, because a purge takes the software away *and* deletes its configuration:
    /// listing only `Remv` would understate the transaction in the more damaging direction.
    pub remove: Vec<String>,
    /// Names apt reported as deferred by phasing.
    pub phased: Vec<String>,
    /// Names apt reported as kept back for another reason.
    pub held_back: Vec<String>,
    pub upgraded: u32,
    pub newly_installed: u32,
    pub to_remove: u32,
    pub not_upgraded: u32,
    /// True when apt printed a summary line at all. Without one the output was not a
    /// simulation, and treating an unparsed blob as "nothing will happen" would be a lie in
    /// the dangerous direction.
    pub parsed: bool,
}

/// A snap with a newer revision waiting.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SnapUpdate {
    pub name: String,
    pub version: String,
    pub revision: String,
    pub size: String,
    pub publisher: String,
    pub notes: String,
}

/// snapd's own refresh schedule, which runs whether or not this app exists.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct RefreshSchedule {
    pub timer: Option<String>,
    pub last: Option<String>,
    pub next: Option<String>,
}

/// Which flatpak installation a ref belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Installation {
    User,
    System,
}

/// A flatpak ref with an update available.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FlatpakUpdate {
    pub reference: String,
    pub version: String,
    pub branch: String,
    pub installation: Installation,
}

/// Facts about the machine's own update arrangements.
///
/// These are here because the alternative is a tool that implies it is the only thing keeping
/// the system current, when on a stock Ubuntu it is not.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct SystemContext {
    /// Seconds since the package index was last refreshed successfully.
    pub index_age_seconds: Option<u64>,
    /// Whether `unattended-upgrades` is configured to run.
    pub unattended_upgrades: bool,
    /// Set when `/var/run/reboot-required` exists: the upgrade is not finished.
    pub reboot_required: bool,
    /// The packages that asked for the restart, named rather than counted.
    pub reboot_required_by: Vec<String>,
}

/// The paths [`system_context`] reads, as parameters so tests never touch the real system.
#[derive(Debug, Clone)]
pub struct ContextPaths {
    pub update_stamp: PathBuf,
    pub periodic_config_dir: PathBuf,
    pub reboot_required: PathBuf,
    pub reboot_required_pkgs: PathBuf,
}

impl Default for ContextPaths {
    fn default() -> Self {
        Self {
            update_stamp: PathBuf::from("/var/lib/apt/periodic/update-success-stamp"),
            periodic_config_dir: PathBuf::from("/etc/apt/apt.conf.d"),
            reboot_required: PathBuf::from("/var/run/reboot-required"),
            reboot_required_pkgs: PathBuf::from("/var/run/reboot-required.pkgs"),
        }
    }
}

/// Everything the Updates tab shows, gathered in one pass.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpdateReport {
    pub apt: Vec<Upgrade>,
    pub apt_available: bool,
    /// Set when `apt` is available but the scan itself failed — a held lock, a broken
    /// `sources.list`, a network apt could not reach. `apt_available: true` with an empty
    /// `apt` and this still `None` means apt ran and genuinely found nothing to upgrade;
    /// `#[serde(default)]` so a fixture built before this field existed still deserialises.
    #[serde(default)]
    pub apt_error: Option<String>,
    pub snaps: Vec<SnapUpdate>,
    pub snap_available: bool,
    /// Same distinction as [`Self::apt_error`], for `snap refresh --list`.
    #[serde(default)]
    pub snap_error: Option<String>,
    pub snap_schedule: RefreshSchedule,
    pub flatpaks: Vec<FlatpakUpdate>,
    pub flatpak_available: bool,
    /// Same distinction as [`Self::apt_error`], for `flatpak remote-ls --updates`.
    #[serde(default)]
    pub flatpak_error: Option<String>,
    /// `dnf check-update`'s upgrade list. As of Phase 47, populated the same way `apt` is —
    /// unlike apt there is no separate simulation step, so every entry here already carries
    /// `UpgradeStatus::Ready`: dnf's own dry-run/removal guard lives in the privileged
    /// helper, not in this read-only scan.
    #[serde(default)]
    pub dnf: Vec<Upgrade>,
    #[serde(default)]
    pub dnf_available: bool,
    /// Same distinction as [`Self::apt_error`], now that Phase 47 gives dnf a real scan:
    /// set only when `dnf` is available but `dnf check-update` itself failed (not a lock —
    /// dnf's lock is per-transaction, not per-read — but no network, a broken repo, or
    /// similar). `dnf_available: true` with an empty `dnf` and this still `None` means the
    /// system is genuinely current.
    #[serde(default)]
    pub dnf_error: Option<String>,
    /// Pacman's update list, from `pacman -Qu` (see [`scan_pacman_updates`]). Reads whatever
    /// sync database already exists — never implicitly refreshed — so this can be stale
    /// until a `RefreshPacmanIndex` action (or the user's own `pacman -Sy`) has run recently.
    #[serde(default)]
    pub pacman: Vec<Upgrade>,
    #[serde(default)]
    pub pacman_available: bool,
    /// Same distinction as [`Self::apt_error`]/[`Self::dnf_error`]: set only when `pacman` is
    /// available but `pacman -Qu` itself failed (a missing/corrupted sync database, not "no
    /// updates" — see [`scan_pacman_updates`]'s doc comment for the exit-code contract).
    /// `pacman_available: true` with an empty `pacman` and this still `None` means the
    /// system is genuinely current (as of whatever sync database `pacman -Qu` last saw).
    #[serde(default)]
    pub pacman_error: Option<String>,
    /// The system itself on Silverblue and Bluefin, where it is one image and not packages.
    /// `None` everywhere else, and when reading it failed.
    #[serde(default)]
    pub system: Option<system_image::SystemImage>,
    #[serde(default)]
    pub system_available: bool,
    #[serde(default)]
    pub system_error: Option<String>,
    /// Homebrew's packages with a newer version, by the index already on this machine.
    #[serde(default)]
    pub brew: Vec<BrewUpdate>,
    #[serde(default)]
    pub brew_available: bool,
    /// Same distinction as [`Self::apt_error`], for `brew outdated`.
    #[serde(default)]
    pub brew_error: Option<String>,
    pub context: SystemContext,
}

// ---------------------------------------------------------------------------------------
// Parsing. Pure functions over captured text, so every case below is a fixture in
// tests/phase-6/fixtures/ rather than a machine that has to be in the right state.
// ---------------------------------------------------------------------------------------

/// Parses `apt-get -s`.
///
/// apt prints two things worth reading: machine-oriented `Inst`/`Conf`/`Remv`/`Purg` lines, and a
/// summary line. It also prints, in prose, the sets it decided not to touch — the phased ones
/// and the kept-back ones. Those prose blocks are the only place apt states *why*, so they are
/// parsed too rather than re-derived by diffing lists, which would guess at a reason apt
/// already gave.
pub fn parse_apt_simulation(text: &str) -> Simulation {
    let mut simulation = Simulation::default();
    let mut block: Option<&'static str> = None;

    for line in text.lines() {
        let trimmed = line.trim();

        // A continuation line of a prose block: indented, and not one of apt's own keywords.
        if let Some(kind) = block {
            if line.starts_with(' ') && !trimmed.is_empty() && !is_apt_keyword_line(trimmed) {
                let names = trimmed.split_whitespace().map(str::to_string);
                match kind {
                    "phased" => simulation.phased.extend(names),
                    _ => simulation.held_back.extend(names),
                }
                continue;
            }
            block = None;
        }

        if trimmed.starts_with("The following upgrades have been deferred due to phasing") {
            block = Some("phased");
            continue;
        }
        if trimmed.starts_with("The following packages have been kept back") {
            block = Some("held");
            continue;
        }

        if let Some(rest) = trimmed.strip_prefix("Inst ") {
            if let Some(name) = rest.split_whitespace().next() {
                simulation.install.push(name.to_string());
            }
            continue;
        }
        // `Purg` as well as `Remv`: a purge is a removal *plus* the deletion of the package's
        // configuration. Reading only `Remv` would leave the preview showing nothing while the
        // helper refused the transaction — the user would be told "no" without being shown what
        // for, which is the opposite of how this project is meant to behave.
        if let Some(rest) = strip_removal_prefix(trimmed) {
            if let Some(name) = rest.split_whitespace().next() {
                simulation.remove.push(name.to_string());
            }
            continue;
        }

        if let Some(counts) = parse_summary_line(trimmed) {
            simulation.upgraded = counts.0;
            simulation.newly_installed = counts.1;
            simulation.to_remove = counts.2;
            simulation.not_upgraded = counts.3;
            simulation.parsed = true;
        }
    }

    simulation
}

/// The prefixes apt uses in a simulation for taking software away.
///
/// The helper keeps its own copy of this list rather than importing it: the root process does
/// not take the unprivileged side's word for what counts as a removal.
const REMOVAL_PREFIXES: [&str; 2] = ["Remv ", "Purg "];

/// The rest of the line when it announces a removal, `None` when it announces anything else.
fn strip_removal_prefix(trimmed: &str) -> Option<&str> {
    REMOVAL_PREFIXES
        .iter()
        .find_map(|prefix| trimmed.strip_prefix(prefix))
}

/// Whether a line inside a prose block is apt starting a new section rather than listing names.
fn is_apt_keyword_line(trimmed: &str) -> bool {
    trimmed.starts_with("The following")
        || trimmed.starts_with("Inst ")
        || trimmed.starts_with("Conf ")
        || strip_removal_prefix(trimmed).is_some()
        || parse_summary_line(trimmed).is_some()
}

/// `N upgraded, N newly installed, N to remove and N not upgraded.`
fn parse_summary_line(line: &str) -> Option<(u32, u32, u32, u32)> {
    if !line.contains("upgraded,") || !line.contains("newly installed") {
        return None;
    }

    let numbers: Vec<u32> = line
        .split_whitespace()
        .filter_map(|token| token.parse::<u32>().ok())
        .collect();

    match numbers.as_slice() {
        [upgraded, newly, remove, not_upgraded, ..] => {
            Some((*upgraded, *newly, *remove, *not_upgraded))
        }
        _ => None,
    }
}

/// Parses `apt list --upgradable`.
///
/// Rows look like
/// `curl/resolute-security 8.14.1-2ubuntu2 amd64 [upgradable from: 8.14.1-2ubuntu1]`.
/// The `WARNING:` preamble and the `Listing...` header are apt talking to a human and are
/// skipped; a row that does not carry `[upgradable from:` is not one of these and is skipped
/// rather than guessed at.
#[must_use]
pub fn parse_upgradable(text: &str) -> Vec<Upgrade> {
    let mut upgrades = Vec::new();

    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with("WARNING:") || line.starts_with("Listing") {
            continue;
        }
        let Some((head, tail)) = line.split_once(" [upgradable from: ") else {
            continue;
        };
        let from_version = tail.trim_end_matches(']').trim().to_string();

        let mut fields = head.split_whitespace();
        let (Some(name_origin), Some(to_version)) = (fields.next(), fields.next()) else {
            continue;
        };
        let architecture = fields.next().unwrap_or("").to_string();

        let Some((name, origins)) = name_origin.split_once('/') else {
            continue;
        };

        // apt joins several origins with a comma when a version is in more than one pocket.
        // The first is the one it would install from; a security pocket anywhere in the list
        // still means this is a security update.
        let origin = origins.split(',').next().unwrap_or(origins).to_string();
        let security = origins
            .split(',')
            .any(|pocket| pocket.ends_with("-security"));

        upgrades.push(Upgrade {
            name: name.to_string(),
            architecture,
            from_version,
            to_version: to_version.to_string(),
            origin,
            security,
            status: UpgradeStatus::Ready,
        });
    }

    upgrades
}

/// Parses one line of `dnf check-update` output into an [`Upgrade`], or `None` for anything
/// that is not a package row: a blank line, the "Last metadata expiration check" banner, a
/// section header, or an indented detail line under one.
///
/// The row shape (`<name>.<arch>   <version>   <repo>`, three whitespace-separated fields)
/// is the same across dnf4 and dnf5 — unlike the transaction-summary headers
/// `cleanux-helper`'s upgrade guard parses, `check-update`'s output format has not changed
/// between generations.
fn parse_dnf_check_update_line(line: &str) -> Option<Upgrade> {
    let mut fields = line.split_whitespace();
    let (Some(name_arch), Some(version), Some(origin)) =
        (fields.next(), fields.next(), fields.next())
    else {
        return None;
    };
    if fields.next().is_some() {
        // A genuine check-update row is always exactly three fields; a fourth means this is
        // something else — most likely an indented "obsoleted by" detail line, which is
        // never a standalone upgrade in its own right.
        return None;
    }

    let (name, architecture) = name_arch.rsplit_once('.')?;
    if name.is_empty() || architecture.is_empty() {
        return None;
    }

    Some(Upgrade {
        name: name.to_string(),
        architecture: architecture.to_string(),
        // dnf check-update never reports the version currently installed, only the
        // candidate — unlike apt's "[upgradable from: ...]" tag — so this is deliberately
        // left empty rather than guessed at. Documented as a known limitation.
        from_version: String::new(),
        to_version: version.to_string(),
        origin: origin.to_string(),
        // No second `--security` invocation is made in this phase, so this is always
        // false. Never read as a claim that none of these updates are security-relevant.
        security: false,
        status: UpgradeStatus::Ready,
    })
}

/// Parses `dnf check-update`'s stdout into the packages it lists as having a newer version.
///
/// Tolerant of the banner line, blank lines, and an `Obsoleting Packages` section — dnf
/// prints that section last, pairing each obsoleted package with the package that replaces
/// it (an indented detail line), and neither half of that pairing is an ordinary available
/// update, so parsing stops there rather than misreading them as one.
#[must_use]
pub fn parse_dnf_check_update(text: &str) -> Vec<Upgrade> {
    let mut upgrades = Vec::new();

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with("Last metadata expiration check") {
            continue;
        }
        if trimmed.eq_ignore_ascii_case("Obsoleting Packages") {
            break;
        }
        if let Some(upgrade) = parse_dnf_check_update_line(line) {
            upgrades.push(upgrade);
        }
    }

    upgrades
}

/// Parses one line of `pacman -Qu` output into an [`Upgrade`], or `None` for anything that
/// is not a well-formed row.
///
/// The row shape is `<name> <old-version> -> <new-version>`, optionally followed by a
/// trailing `[ignored]` annotation for a package the user's `IgnorePkg` configuration
/// excludes from upgrades. Such rows are skipped entirely — not a parsing gap, but correct
/// behaviour: pacman itself will not touch that package on a real upgrade, so listing it as
/// pending would show a false promise.
///
/// **A genuine improvement over [`parse_dnf_check_update_line`], stated plainly rather than
/// left to read as parity**: `pacman -Qu` reports the version currently installed
/// (`<old-version>`), unlike `dnf check-update`, which never does — so `from_version` is
/// populated for real here.
///
/// `origin` (a repository name) has no equivalent field in this output and is left empty;
/// `security` is always `false` — both documented known limitations, matching dnf's own stub
/// fields.
fn parse_pacman_qu_line(line: &str) -> Option<Upgrade> {
    let mut fields = line.split_whitespace();
    let name = fields.next()?;
    let old_version = fields.next()?;
    let arrow = fields.next()?;
    if arrow != "->" {
        return None;
    }
    let new_version = fields.next()?;

    // A trailing "[ignored]" (or any other unrecognized trailing token) means pacman itself
    // will not upgrade this package — never report it as pending.
    if fields.next().is_some() {
        return None;
    }

    if name.is_empty() || old_version.is_empty() || new_version.is_empty() {
        return None;
    }

    Some(Upgrade {
        name: name.to_string(),
        // pacman -Qu carries no architecture field the way dnf's <name>.<arch> row does.
        architecture: String::new(),
        from_version: old_version.to_string(),
        to_version: new_version.to_string(),
        origin: String::new(),
        security: false,
        status: UpgradeStatus::Ready,
    })
}

/// Parses `pacman -Qu`'s stdout into the packages it lists as having a newer version.
#[must_use]
pub fn parse_pacman_qu(text: &str) -> Vec<Upgrade> {
    let mut upgrades = Vec::new();

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(upgrade) = parse_pacman_qu_line(trimmed) {
            upgrades.push(upgrade);
        }
    }

    upgrades
}

/// Splits a combined `apt-cache policy` call's output into one stanza per package, keyed by
/// name — so a single batched call for every phased package can still be fed to
/// [`parse_phasing`] one package at a time, unchanged.
///
/// `apt-cache policy` opens each package's stanza with an unindented `<name>:` header line —
/// present even for a single-package call (confirmed by this crate's own fixture) — while
/// every other line in a stanza (`Installed:`, `Candidate:`, the version table) is indented.
/// A stanza runs from its header to the next header or the end of the text.
///
/// `pub` for the same reason [`split_result`] is: this is plain data manipulation with no
/// system dependency, and testing it directly is more honest than testing it only indirectly
/// through `scan_apt`, which shells out to the real `apt-cache` and cannot be scripted with a
/// multi-package fixture.
#[must_use]
pub fn split_policy_stanzas(policy_text: &str) -> HashMap<&str, &str> {
    let mut headers: Vec<(&str, usize)> = Vec::new();
    let mut offset = 0usize;

    for line in policy_text.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\n', '\r']);
        if !trimmed.is_empty()
            && !trimmed.starts_with(char::is_whitespace)
            && trimmed.ends_with(':')
        {
            headers.push((&trimmed[..trimmed.len() - 1], offset));
        }
        offset += line.len();
    }

    headers
        .iter()
        .enumerate()
        .map(|(index, &(name, start))| {
            let end = headers
                .get(index + 1)
                .map_or(policy_text.len(), |&(_, next_start)| next_start);
            (name, &policy_text[start..end])
        })
        .collect()
}

/// Reads the rollout percentage out of `apt-cache policy`, which prints `(phased 10%)` beside
/// the candidate version.
#[must_use]
pub fn parse_phasing(policy_text: &str) -> Option<u8> {
    let start = policy_text.find("(phased ")? + "(phased ".len();
    let rest = &policy_text[start..];
    let end = rest.find('%')?;
    rest[..end].trim().parse().ok()
}

/// One row per package, however many architectures of it are installed.
///
/// A computer with 32-bit libraries (Steam, Wine) has `libc6` for amd64 *and* for i386, and
/// `apt list --upgradable` prints both. They move together, are asked for by one name and are
/// chosen with one checkbox, so they are one upgrade: the first row stays, with every
/// architecture named on it, and it is a security update if any of them is.
#[must_use]
pub fn one_row_per_package(upgrades: Vec<Upgrade>) -> Vec<Upgrade> {
    let mut rows: Vec<Upgrade> = Vec::with_capacity(upgrades.len());
    let mut seen: HashMap<String, usize> = HashMap::new();

    for upgrade in upgrades {
        let Some(&index) = seen.get(&upgrade.name) else {
            seen.insert(upgrade.name.clone(), rows.len());
            rows.push(upgrade);
            continue;
        };
        let row = &mut rows[index];
        row.security |= upgrade.security;
        if !row
            .architecture
            .split(", ")
            .any(|known| known == upgrade.architecture)
        {
            row.architecture.push_str(", ");
            row.architecture.push_str(&upgrade.architecture);
        }
    }

    rows
}

/// Marks each upgrade with what the simulation actually decided about it.
///
/// The upgradable list says what *could* move; the simulation says what *will*. Anything in
/// the first and not the second is labelled with apt's own reason, and a package apt named as
/// phased is labelled phased even if it also appears kept back.
pub fn apply_simulation(upgrades: &mut [Upgrade], simulation: &Simulation) {
    for upgrade in upgrades.iter_mut() {
        upgrade.status = if simulation.phased.contains(&upgrade.name) {
            UpgradeStatus::Phased { percent: None }
        } else if simulation.held_back.contains(&upgrade.name) {
            UpgradeStatus::HeldBack
        } else if simulation.install.contains(&upgrade.name) {
            UpgradeStatus::Ready
        } else {
            // Available, but the simulation neither installs it nor explains it. Saying
            // "held back" without apt's reason is still truer than implying it is ready.
            UpgradeStatus::HeldBack
        };
    }
}

/// Parses the table `snap refresh --list` prints.
///
/// Addressed from both ends, never by fixed index: a sideloaded snap has an **empty publisher
/// column**, so a row can have one field fewer than the header suggests. This is the same
/// discipline Phase 4's `snap list --all` parser uses, and for the same reason.
#[must_use]
pub fn parse_snap_refresh_list(table: &str) -> Vec<SnapUpdate> {
    let mut updates = Vec::new();

    for line in table.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("Name")
            || trimmed.starts_with("All snaps up to date")
        {
            continue;
        }

        let fields: Vec<&str> = trimmed.split_whitespace().collect();
        // Name, Version, Rev, Size, [Publisher], Notes — five when the publisher is empty.
        if fields.len() < 5 {
            continue;
        }

        let publisher = if fields.len() >= 6 {
            fields[fields.len() - 2].to_string()
        } else {
            String::new()
        };

        updates.push(SnapUpdate {
            name: fields[0].to_string(),
            version: fields[1].to_string(),
            revision: fields[2].to_string(),
            size: fields[3].to_string(),
            publisher,
            notes: fields[fields.len() - 1].to_string(),
        });
    }

    updates
}

/// Parses `snap refresh --time`, which is `key: value` per line.
#[must_use]
pub fn parse_snap_refresh_time(text: &str) -> RefreshSchedule {
    let mut schedule = RefreshSchedule::default();

    for line in text.lines() {
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let value = value.trim().to_string();
        match key.trim() {
            "timer" => schedule.timer = Some(value),
            "last" => schedule.last = Some(value),
            "next" => schedule.next = Some(value),
            _ => {}
        }
    }

    schedule
}

/// Parses `flatpak remote-ls --updates --columns=application,version,branch` for one
/// installation.
///
/// Tab-separated, and a ref with no version prints an empty field rather than omitting it. The
/// installation comes from the caller: `remote-ls` has no column for it.
#[must_use]
pub fn parse_flatpak_updates(text: &str, installation: Installation) -> Vec<FlatpakUpdate> {
    let mut updates = Vec::new();

    for line in text.lines() {
        let fields: Vec<&str> = line.split('\t').collect();
        if fields[0].trim().is_empty() {
            continue;
        }

        updates.push(FlatpakUpdate {
            reference: fields[0].trim().to_string(),
            version: fields.get(1).unwrap_or(&"").trim().to_string(),
            branch: fields.get(2).unwrap_or(&"").trim().to_string(),
            installation,
        });
    }

    updates
}

/// Reads the machine's own update arrangements from the paths it is given.
#[must_use]
pub fn system_context(paths: &ContextPaths) -> SystemContext {
    let index_age_seconds = std::fs::metadata(&paths.update_stamp)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|modified| SystemTime::now().duration_since(modified).ok())
        .map(|age| age.as_secs());

    let reboot_required = paths.reboot_required.exists();
    let reboot_required_by = std::fs::read_to_string(&paths.reboot_required_pkgs)
        .map(|text| {
            text.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();

    SystemContext {
        index_age_seconds,
        unattended_upgrades: unattended_upgrades_enabled(&paths.periodic_config_dir),
        reboot_required,
        reboot_required_by,
    }
}

/// Whether apt is configured to install updates on its own.
///
/// The setting is `APT::Periodic::Unattended-Upgrade "1"`, and any file under `apt.conf.d` may
/// set it — later files win, so the last value seen is the answer.
pub fn unattended_upgrades_enabled(config_dir: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir(config_dir) else {
        return false;
    };

    let mut files: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .collect();
    files.sort();

    let mut enabled = false;
    for path in files {
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        for line in text.lines() {
            let line = line.trim();
            if line.starts_with("//") || !line.contains("APT::Periodic::Unattended-Upgrade") {
                continue;
            }
            if let Some(value) = line.split('"').nth(1) {
                enabled = value.trim() != "0";
            }
        }
    }

    enabled
}

// ---------------------------------------------------------------------------------------
// Runners. Thin wrappers that capture output and hand it to the parsers above.
// ---------------------------------------------------------------------------------------

/// Runs a read-only command with a predictable locale, so parsing is not locale-dependent.
fn run(binary: &str, args: &[&str]) -> Result<String, String> {
    let output = system_command(binary)
        .args(args)
        .env("LC_ALL", "C")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .output()
        .map_err(|e| format!("could not run {binary}: {e}"))?;

    // apt writes its "not a stable CLI interface" warning to stderr and still succeeds, and
    // `apt-get -s` reports a failed resolution through its exit status. Both streams matter,
    // so a non-zero status carries stderr rather than being flattened to "failed".
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        if detail.is_empty() {
            return Err(format!("{binary} exited with status {}", output.status));
        }
        return Err(format!("{binary} failed: {detail}"));
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[must_use]
pub fn apt_available() -> bool {
    Path::new(APT_GET).is_file()
}

#[must_use]
pub fn snap_available() -> bool {
    Path::new(SNAP).is_file()
}

#[must_use]
pub fn flatpak_available() -> bool {
    Path::new(FLATPAK).is_file()
}

/// Whether this machine is managed with dnf: `false` on an image-based system, which has the
/// program and cannot use it. One answer for the whole app, so it is asked where it is decided.
#[must_use]
pub fn dnf_available() -> bool {
    cleanux_distro::dnf_available()
}

/// Whether this machine has pacman. Distinct from `cleanux_distro::pacman_available` and
/// `cleanux_pacman::pacman_available` for the same "each crate keeps its own" reason
/// [`dnf_available`] states.
#[must_use]
pub fn pacman_available() -> bool {
    Path::new(PACMAN).is_file()
}

/// The apt half of the scan: what could move, what apt would actually move, and why not.
///
/// # Errors
///
/// Returns an error if `apt`, `apt-get` or `apt-cache` cannot be run or exits non-zero.
pub fn scan_apt() -> Result<Vec<Upgrade>, String> {
    let listing = run(APT, &["list", "--upgradable"])?;
    let mut upgrades = one_row_per_package(parse_upgradable(&listing));

    let simulation = parse_apt_simulation(&run(APT_GET, &["-s", "upgrade"])?);
    apply_simulation(&mut upgrades, &simulation);

    // Only the phased ones need a second command, and only to put a number on the sentence.
    // One combined `apt-cache policy` call for every phased name, rather than one call per
    // package: the command accepts multiple names and prints one stanza per package, so the
    // repeated-process overhead was pure waste — `split_policy_stanzas` gets each package's
    // stanza back out for the unchanged `parse_phasing` to read.
    let phased_names: Vec<&str> = upgrades
        .iter()
        .filter(|upgrade| matches!(upgrade.status, UpgradeStatus::Phased { .. }))
        .map(|upgrade| upgrade.name.as_str())
        .collect();

    if !phased_names.is_empty() {
        let mut args = vec!["policy", "--"];
        args.extend(phased_names);
        if let Ok(policy) = run(APT_CACHE, &args) {
            let stanzas = split_policy_stanzas(&policy);
            for upgrade in &mut upgrades {
                if let UpgradeStatus::Phased { percent } = &mut upgrade.status {
                    if let Some(stanza) = stanzas.get(upgrade.name.as_str()) {
                        *percent = parse_phasing(stanza);
                    }
                }
            }
        }
    }

    Ok(upgrades)
}

/// Simulates what upgrading these packages would do, without touching anything.
///
/// The app shows this to the user; the helper runs the same simulation again before acting,
/// because a preview the caller supplies is not evidence.
///
/// # Errors
///
/// Returns an error if `apt-get` cannot be run or exits non-zero.
pub fn simulate_selected(names: &[String]) -> Result<Simulation, String> {
    let mut args: Vec<&str> = vec!["-s", "install", "--only-upgrade"];
    args.extend(names.iter().map(String::as_str));
    Ok(parse_apt_simulation(&run(APT_GET, &args)?))
}

/// Simulates `apt-get upgrade` — the everything path.
///
/// # Errors
///
/// Returns an error if `apt-get` cannot be run or exits non-zero.
pub fn simulate_all() -> Result<Simulation, String> {
    Ok(parse_apt_simulation(&run(APT_GET, &["-s", "upgrade"])?))
}

/// The snap half of the scan: everything `snap refresh --list` says is pending.
///
/// # Errors
///
/// Returns an error if `snap` cannot be run or exits non-zero.
pub fn scan_snaps() -> Result<Vec<SnapUpdate>, String> {
    Ok(parse_snap_refresh_list(&run(SNAP, &["refresh", "--list"])?))
}

#[must_use]
pub fn snap_schedule() -> RefreshSchedule {
    run(SNAP, &["refresh", "--time"])
        .map(|text| parse_snap_refresh_time(&text))
        .unwrap_or_default()
}

/// The arguments that list one installation's pending flatpak updates.
///
/// One call per installation, because `remote-ls` cannot say which one a ref belongs to: it
/// rejects `installation` as a column, which only `flatpak list` knows.
#[must_use]
pub fn flatpak_updates_args(installation: Installation) -> [&'static str; 4] {
    let scope = match installation {
        Installation::User => "--user",
        Installation::System => "--system",
    };
    [
        "remote-ls",
        "--updates",
        scope,
        "--columns=application,version,branch",
    ]
}

/// Everything `flatpak remote-ls --updates` says is pending, in the system installation and in
/// the user's own. Both contact the remotes, so they run side by side.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be run or exits non-zero for either installation: a
/// half-read list would understate what is pending.
pub fn scan_flatpaks() -> Result<Vec<FlatpakUpdate>, String> {
    let scan_one = |installation| {
        run(FLATPAK, &flatpak_updates_args(installation))
            .map(|text| parse_flatpak_updates(&text, installation))
    };
    let (system, user) = thread::scope(|scope| {
        let user = scope.spawn(|| scan_one(Installation::User));
        let system = scan_one(Installation::System);
        (
            system,
            user.join()
                .unwrap_or_else(|_| Err("the flatpak scan stopped unexpectedly".to_string())),
        )
    });

    let mut updates = system?;
    updates.extend(user?);
    Ok(updates)
}

/// Updates the user's own flatpak installation. Never reaches the helper: `~/.local/share/
/// flatpak` is the user's directory, so asking for a password here would be theatre.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be run or exits non-zero.
pub fn update_user_flatpak() -> Result<String, String> {
    run(
        FLATPAK,
        &["update", "--user", "--noninteractive", "--assumeyes"],
    )
}

/// Reads the system's index where there is one, as apt and pacman do.
///
/// Without this dnf keeps a second index for each user, trusted for two days. "Refresh index"
/// did not touch it, so new updates stayed out of the list, and the list could promise what the
/// helper did not find. With no system index, `-C` would answer "nothing to update": then dnf
/// downloads its own.
#[must_use]
pub fn dnf_check_update_arguments(system_index: &Path) -> Vec<String> {
    let mut arguments = vec!["check-update".to_string()];
    let downloaded = std::fs::read_dir(system_index).is_ok_and(|sources| {
        sources
            .flatten()
            .any(|source| source.path().join("repodata/repomd.xml").is_file())
    });
    if downloaded {
        arguments.push("-C".to_string());
        arguments.push(format!("--setopt=cachedir={}", system_index.display()));
    }
    arguments
}

/// The dnf half of the scan: everything `dnf check-update` says has a newer version.
///
/// `dnf check-update`'s exit code is part of its contract, not an error signal: `100` means
/// updates are available (the normal, common case) and `0` means the system is already
/// current — both are treated as success and stdout is parsed either way. Any other exit
/// code is a genuine failure. Getting this backwards would make the ordinary "there are
/// updates" case look like the scan failed.
///
/// # Errors
///
/// Returns an error if `dnf` cannot be run, or exits with any code other than `0` or `100`.
pub fn scan_dnf_updates() -> Result<Vec<Upgrade>, String> {
    let output = system_command(DNF)
        .args(dnf_check_update_arguments(Path::new(DNF_SYSTEM_INDEX)))
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("could not run {DNF}: {e}"))?;

    match output.status.code() {
        Some(0) | Some(100) => Ok(one_row_per_package(parse_dnf_check_update(
            &String::from_utf8_lossy(&output.stdout),
        ))),
        _ => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let detail = stderr.trim();
            if detail.is_empty() {
                Err(format!(
                    "dnf check-update exited with status {}",
                    output.status
                ))
            } else {
                Err(format!("dnf check-update failed: {detail}"))
            }
        }
    }
}

/// The pacman half of the scan: everything `pacman -Qu` says has a newer version.
///
/// `pacman -Qu` reads whatever sync database already exists on disk — unlike `checkupdates`
/// (the separate `pacman-contrib` script, deliberately not used here to avoid depending on a
/// package this app cannot assume is installed), it never fetches a fresh one. Its list can
/// therefore be **stale** until [`crate`]'s pacman index-refresh action (or the user's own
/// `pacman -Sy`) has run recently — a known limitation, the same kind of honest caveat
/// [`parse_dnf_check_update_line`]'s doc comment already carries for `from_version`/`security`.
///
/// # Exit-code contract — best-effort, unverified
///
/// Neither the dev machine nor CI can run a real `pacman`, so this is a best-effort
/// reconstruction, not a verified contract (the same honesty applied to the dnf4/dnf5
/// fixture pairs elsewhere in this project): `pacman -Q`-family commands conventionally exit
/// non-zero when a query matches nothing, with no message on stderr. Exit code `0` (upgrades
/// found) and a non-zero exit with empty stderr (read as "no packages match" — i.e. fully
/// up to date) are both treated as success, with stdout parsed regardless; a non-zero exit
/// that *does* carry stderr text (a missing sync database, a corrupted db) is a genuine
/// failure. Getting this backwards would make the ordinary "fully up to date" case look like
/// the scan failed.
///
/// # Errors
///
/// Returns an error if `pacman` cannot be run, or exits non-zero with a non-empty stderr.
pub fn scan_pacman_updates() -> Result<Vec<Upgrade>, String> {
    let output = system_command(PACMAN)
        .arg("-Qu")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("could not run {PACMAN}: {e}"))?;

    if output.status.success() {
        return Ok(parse_pacman_qu(&String::from_utf8_lossy(&output.stdout)));
    }

    let stderr = String::from_utf8_lossy(&output.stderr);
    let detail = stderr.trim();
    if detail.is_empty() {
        // No message on stderr: read as "no packages match" (fully up to date), the
        // documented-but-unverified convention every pacman -Q-family query shares.
        return Ok(parse_pacman_qu(&String::from_utf8_lossy(&output.stdout)));
    }

    Err(format!("pacman -Qu failed: {detail}"))
}

/// Gathers everything the Updates tab shows. A manager that is not installed is an empty
/// section with a stated reason, never an error that hides the other two.
///
/// The five managers are probed concurrently — each is an independent subprocess call with no
/// shared state, so there is nothing to gain by waiting for apt to finish before asking snap.
/// `std::thread::scope` rather than [`cleanux_concurrency::fan_out`]: the five scans return
/// different `Vec<T>` types (`Upgrade`, `SnapUpdate`, `FlatpakUpdate`), which don't fit
/// `fan_out`'s single-`R` shape, and this already runs inside a plain blocking call
/// (`src-tauri/src/updates.rs`), not an async context, so a scope is the natural fit.
#[must_use]
pub fn scan() -> UpdateReport {
    let apt_available = apt_available();
    let snap_available = snap_available();
    let flatpak_available = flatpak_available();
    let dnf_available = dnf_available();
    let pacman_available = pacman_available();
    let system_available = system_image::system_image_available();
    let homebrew = Brew::find();

    let (
        (apt, apt_error),
        (snaps, snap_error),
        (flatpaks, flatpak_error),
        (dnf, dnf_error),
        (pacman, pacman_error),
        (system, system_error),
        (brew, brew_error),
    ) = thread::scope(|scope| {
        let apt_handle = apt_available.then(|| scope.spawn(scan_apt));
        let snap_handle = snap_available.then(|| scope.spawn(scan_snaps));
        let flatpak_handle = flatpak_available.then(|| scope.spawn(scan_flatpaks));
        let dnf_handle = dnf_available.then(|| scope.spawn(scan_dnf_updates));
        let pacman_handle = pacman_available.then(|| scope.spawn(scan_pacman_updates));
        let system_handle = system_available
            .then(|| scope.spawn(|| system_image::scan_system_image().map(|image| vec![image])));
        let brew_handle = homebrew
            .as_ref()
            .map(|homebrew| scope.spawn(|| homebrew.updates()));

        (
            join_scan(apt_handle),
            join_scan(snap_handle),
            join_scan(flatpak_handle),
            join_scan(dnf_handle),
            join_scan(pacman_handle),
            join_scan(system_handle),
            join_scan(brew_handle),
        )
    });

    UpdateReport {
        apt,
        apt_available,
        apt_error,
        snaps,
        snap_available,
        snap_error,
        snap_schedule: if snap_available {
            snap_schedule()
        } else {
            RefreshSchedule::default()
        },
        flatpaks,
        flatpak_available,
        flatpak_error,
        dnf,
        dnf_available,
        dnf_error,
        pacman,
        pacman_available,
        pacman_error,
        system: system.into_iter().next(),
        system_available,
        system_error,
        brew,
        brew_available: homebrew.is_some(),
        brew_error,
        context: system_context(&ContextPaths::default()),
    }
}

/// Splits a fallible scan into what [`UpdateReport`] actually stores: the list on success (or
/// empty on failure — never inventing entries), and the failure's message kept alongside it
/// rather than discarded.
///
/// `pub` only so `tests/phase-42/update_source_diagnostics.rs` can exercise this mapping
/// directly — `scan_apt`/`scan_snaps`/`scan_flatpaks` shell out to the real system binaries and
/// are not something a test can make fail on demand, but the split from their `Result` into a
/// report's `(list, error)` pair is plain data manipulation with no such dependency.
#[must_use]
pub fn split_result<T>(result: Result<Vec<T>, String>) -> (Vec<T>, Option<String>) {
    match result {
        Ok(items) => (items, None),
        Err(message) => (Vec::new(), Some(message)),
    }
}

/// Joins one scan's scoped thread handle — or `None`, when its manager is not installed and
/// [`scan`] never spawned it — into the `(list, error)` pair [`UpdateReport`] stores, reusing
/// [`split_result`]'s existing mapping. A panic inside the scanned closure propagates out of
/// this call exactly as it would have out of a direct, unspawned call.
fn join_scan<'scope, T>(
    handle: Option<thread::ScopedJoinHandle<'scope, Result<Vec<T>, String>>>,
) -> (Vec<T>, Option<String>) {
    match handle {
        Some(handle) => split_result(
            handle
                .join()
                .unwrap_or_else(|panic| std::panic::resume_unwind(panic)),
        ),
        None => (Vec::new(), None),
    }
}

/// Groups upgrades by status for display, keeping apt's order within each group.
#[must_use]
pub fn group_by_status(upgrades: &[Upgrade]) -> BTreeMap<String, Vec<Upgrade>> {
    let mut groups: BTreeMap<String, Vec<Upgrade>> = BTreeMap::new();
    for upgrade in upgrades {
        let key = match upgrade.status {
            UpgradeStatus::Ready => "ready",
            UpgradeStatus::Phased { .. } => "phased",
            UpgradeStatus::HeldBack => "held_back",
        };
        groups
            .entry(key.to_string())
            .or_default()
            .push(upgrade.clone());
    }
    groups
}
