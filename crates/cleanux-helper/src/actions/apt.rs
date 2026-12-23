//! apt/dpkg package actions: refresh, upgrade, and single-package uninstall.
//!
//! `package_command` also lives here — it is apt's own environment hardening, reused by
//! [`crate::actions::packages`] for `dpkg --purge`, which is why it is `pub(crate)`.

use cleanux_protocol::{
    validate_package_selector, ActionResult, Response, APT_GET_BINARY, DPKG_STATUS_PATH,
};

#[cfg(test)]
#[path = "../../../../tests/phase-6/helper_apt.rs"]
mod helper_apt;

#[cfg(test)]
#[path = "../../../../tests/phase-33/helper_uninstall_parsers.rs"]
mod helper_uninstall_parsers;

#[cfg(test)]
#[path = "../../../../tests/phase-63/helper_apt_removal.rs"]
mod helper_apt_removal;

#[cfg(test)]
#[path = "../../../../tests/phase-67/helper_apt_settings.rs"]
mod helper_apt_settings;

#[cfg(test)]
#[path = "../../../../tests/phase-67/helper_apt_answers.rs"]
mod helper_apt_answers;

/// The environment every package command runs in.
///
/// `LC_ALL=C` so the output this binary parses is not translated out from under it, and
/// `DEBIAN_FRONTEND=noninteractive` because there is no terminal here for debconf to ask its
/// questions on. It does not answer dpkg: what happens to a settings file the user has edited is
/// decided by [`KEEP_EDITED_SETTINGS`].
pub(crate) fn package_command(binary: &str) -> std::process::Command {
    let mut command = std::process::Command::new(binary);
    command
        .env_clear()
        .env("LC_ALL", "C")
        .env("DEBIAN_FRONTEND", "noninteractive")
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin");
    command
}

/// dpkg asks before it replaces a settings file the user has edited. With no terminal the
/// question fails, the upgrade stops and the package is left half configured.
///
/// These two take dpkg's own default answer, which is to keep the user's file, and keep it too
/// where there is no default. The maintainer's version goes beside it as `.dpkg-dist`. Never
/// `--force-confnew`, which discards the user's work.
const KEEP_EDITED_SETTINGS: [&str; 2] = [
    "-oDpkg::Options::=--force-confdef",
    "-oDpkg::Options::=--force-confold",
];

/// Whether apt-get or dpkg stopped because another program holds one of their locks. Both take
/// the locks before they change anything.
///
/// Only their own sentences count. The word alone also appears in a failed download of
/// `libblockdev`.
pub(crate) fn lock_is_held(stderr: &str) -> bool {
    stderr.lines().any(|line| {
        line.starts_with("E: Could not get lock ")
            || (line.starts_with("dpkg: error: ") && line.contains(" lock was locked by "))
    })
}

/// Why apt-get failed: its own words, then what dpkg said of the packages. apt-get passes that on
/// to stdout, and itself says only that dpkg returned an error code.
fn failure_detail(stderr: &str, stdout: &str) -> String {
    let mut errors = stderr.trim().to_string();
    let mut in_error = false;
    for line in stdout.lines() {
        in_error = line.starts_with("dpkg: error") || (in_error && line.starts_with(' '));
        if in_error {
            errors.push('\n');
            errors.push_str(line.trim_end());
        }
    }
    errors.trim_start().to_string()
}

/// Refreshes the package index. Downloads lists; installs nothing.
pub(crate) fn refresh_apt_index() -> Response {
    crate::audit("REFRESHING apt index");

    let output = package_command(APT_GET_BINARY).arg("update").output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {APT_GET_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    let stderr = String::from_utf8_lossy(&output.stderr);

    if !output.status.success() {
        let detail = stderr.trim();
        let reason = if lock_is_held(detail) {
            format!("another package operation is in progress, so the index was not refreshed: {detail}")
        } else if detail.is_empty() {
            format!("apt-get update exited with status {}", output.status)
        } else {
            format!("apt-get update failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    // apt exits 0 when *some* sources fail. Reporting that as a clean refresh would put a
    // green tick over an index that is still stale for whichever repository was unreachable.
    let sources_failed = parse_failed_sources(&stderr);
    for source in &sources_failed {
        crate::audit(&format!("SOURCE FAILED {source}"));
    }
    crate::audit(&format!(
        "REFRESHED apt index, {} source(s) failed",
        sources_failed.len()
    ));

    Response::Ok {
        result: ActionResult::AptIndexRefreshed { sources_failed },
    }
}

/// Upgrades packages — every one apt is willing to move, or only those named.
///
/// # The guard, and why it is the whole design
///
/// `apt-get upgrade` does not remove packages; `apt-get install --only-upgrade` normally does
/// not either. "Normally" is not a property a root process should rely on, because the one
/// case where it is wrong is the case that deletes the user's software while a progress
/// spinner says "updating".
///
/// So before anything is installed the helper runs **the same argv** with `-s` and reads apt's
/// own answer. If apt says it would remove anything, the whole transaction is refused and the
/// packages are named. The refusal points at `sudo apt full-upgrade`, because the operation is
/// legitimate — it is just not something to do by clicking a button in a list.
///
/// Note what makes this trustworthy: the simulation is not the one the app showed the user. It
/// is run here, now, from this binary, with the argv this binary is about to execute.
pub(crate) fn upgrade_apt(names: Option<Vec<String>>) -> Response {
    // Guard 1: re-validate. Already done in Action::validate; not taken on trust.
    if let Some(names) = &names {
        if names.is_empty() {
            let reason = "no packages given to upgrade".to_string();
            crate::audit(&format!("REFUSED: {reason}"));
            return Response::Rejected { reason };
        }
        for name in names {
            if let Err(reason) = validate_package_selector(name) {
                crate::audit(&format!("REFUSED {name:?}: {reason}"));
                return Response::Rejected { reason };
            }
        }
    }

    let arguments = upgrade_arguments(names.as_deref());

    // Guard 2: the simulation, with the exact argv about to be used for real — `-s` is the only
    // difference, so what apt is asked to work out is the transaction that would be committed.
    let mut simulation_arguments = vec!["-s".to_string()];
    simulation_arguments.extend(arguments.iter().cloned());

    let simulation = match package_command(APT_GET_BINARY)
        .args(&simulation_arguments)
        .output()
    {
        Ok(output) if output.status.success() => {
            String::from_utf8_lossy(&output.stdout).into_owned()
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let detail = stderr.trim();
            let reason = if lock_is_held(detail) {
                format!(
                    "another package operation is in progress, so nothing was upgraded: {detail}"
                )
            } else if detail.is_empty() {
                format!(
                    "apt could not work out what to do (status {})",
                    output.status
                )
            } else {
                format!("apt could not work out what to do: {detail}")
            };
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
        Err(e) => {
            let reason = format!("could not run {APT_GET_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    let removals = simulated_removals(&simulation);
    if !removals.is_empty() {
        let reason = removal_refusal(&removals);
        crate::audit(&format!(
            "REFUSED upgrade: apt would remove {}",
            removals.join(", ")
        ));
        return Response::Rejected { reason };
    }

    let planned = simulated_installs(&simulation);
    if planned.is_empty() {
        // Nothing to do is a real answer, and a truer one than running apt to no effect. On a
        // machine whose only updates are phased, this is what "upgrade everything" means.
        crate::audit("NOTHING to upgrade: apt's simulation installs nothing");
        return Response::Ok {
            result: ActionResult::AptUpgraded {
                upgraded: Vec::new(),
                config_files_kept: Vec::new(),
                reboot_required: reboot_is_required(),
            },
        };
    }

    // Guard 3: every name asked for is itself in the plan. apt may read a name as something else,
    // and the list the user chose from may be old.
    let missing = missing_from_plan(names.as_deref().unwrap_or_default(), &simulation);
    if !missing.is_empty() {
        let reason = format!(
            "apt has no upgrade to install for {}: nothing was changed. Refresh the list and \
             choose again",
            missing.join(", ")
        );
        crate::audit(&format!("REFUSED upgrade: {reason}"));
        return Response::Rejected { reason };
    }

    for package in &planned {
        crate::audit(&format!("UPGRADING {package}"));
    }

    // The same argv the simulation above ran, less its leading `-s`. Nothing is added here:
    // a flag appended at this point would land after the `--` barrier.
    let output = package_command(APT_GET_BINARY).args(&arguments).output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {APT_GET_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = failure_detail(&stderr, &String::from_utf8_lossy(&output.stdout));
        let reason = if lock_is_held(&stderr) {
            format!("another package operation is in progress, so nothing was upgraded: {detail}")
        } else if detail.is_empty() {
            format!("apt-get exited with status {}", output.status)
        } else {
            format!("apt-get failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let upgraded = installed_packages(&stdout);
    let config_files_kept = kept_config_files(&stdout);

    for path in &config_files_kept {
        crate::audit(&format!("CONFIG KEPT, new version at {path}"));
    }
    crate::audit(&format!("UPGRADED {} package(s)", upgraded.len()));

    Response::Ok {
        result: ActionResult::AptUpgraded {
            upgraded,
            config_files_kept,
            reboot_required: reboot_is_required(),
        },
    }
}

/// The **complete** argv, minus only the leading `-s` the simulation adds.
///
/// Assembled from constants plus validated names, which is what keeps `dist-upgrade`,
/// `full-upgrade`, `autoremove`, `--allow-remove-essential` and
/// `APT::Get::Always-Include-Phased-Updates` out of it: they are not absent because a check
/// rejects them, they are absent because nothing can put them here.
///
/// Every flag belongs in here rather than at the call site. `-y` used to be appended by the
/// caller, which put it *after* the `--` barrier — apt-get read it as a package name and the
/// upgrade failed. No test could see that, because the argv the tests checked was not the argv
/// that ran. One function assembles it, so what is asserted below is what is executed.
fn upgrade_arguments(names: Option<&[String]>) -> Vec<String> {
    // Options first, before the `--` barrier that may follow.
    let mut arguments = vec!["-y".to_string()];
    arguments.extend(KEEP_EDITED_SETTINGS.map(str::to_string));

    match names {
        None => arguments.push("upgrade".to_string()),
        Some(names) => {
            arguments.push("install".to_string());
            arguments.push("--only-upgrade".to_string());
            // Everything after this is a package name, never an option, however it is
            // spelled. Belt and braces beside the charset check the names already passed.
            arguments.push("--".to_string());
            arguments.extend(names.iter().cloned());
        }
    }

    arguments
}

/// The prefixes apt uses in a simulation for taking software away.
///
/// Both, not just `Remv`. apt's simulation vocabulary is `Inst`, `Conf`, `Remv` and `Purg`, and
/// a `Purg` line is a removal *plus* the deletion of the package's configuration — strictly
/// worse than the case this guard was written for. Matching only `Remv` left the worse of the
/// two able to pass through a guard whose whole purpose is to stop software disappearing behind
/// an update button.
const REMOVAL_PREFIXES: [&str; 2] = ["Remv ", "Purg "];

/// The packages apt says it would remove or purge. A non-empty result stops the whole
/// transaction.
///
/// One function answers "would this take software away?", so there is a single place to get it
/// right and a single place to read when asking whether it is right.
fn simulated_removals(simulation: &str) -> Vec<String> {
    simulation
        .lines()
        .filter_map(|line| {
            let line = line.trim();
            REMOVAL_PREFIXES
                .iter()
                .find_map(|prefix| line.strip_prefix(prefix))
        })
        .filter_map(|rest| rest.split_whitespace().next())
        .map(str::to_string)
        .collect()
}

/// The packages apt says it would install, in its own order.
fn simulated_installs(simulation: &str) -> Vec<String> {
    simulation
        .lines()
        .filter_map(|line| line.trim().strip_prefix("Inst "))
        .filter_map(|rest| rest.split_whitespace().next())
        .map(str::to_string)
        .collect()
}

/// The names asked for, `name` or `name:architecture`, that apt's plan does not install.
///
/// apt leaves the architecture off the name for the native one, and writes it at the end of the
/// row: `Inst curl [8.5.0-1] (8.5.0-2 Ubuntu:24.04/noble-updates [amd64])`. A package for every
/// architecture, `[all]`, is right for whichever was asked.
fn missing_from_plan(names: &[String], simulation: &str) -> Vec<String> {
    let installs = |asked: &str| {
        let (name, architecture) = match asked.split_once(':') {
            Some((name, architecture)) => (name, Some(architecture)),
            None => (asked, None),
        };
        simulation
            .lines()
            .filter_map(|line| line.trim().strip_prefix("Inst "))
            .any(|row| {
                let planned = row.split_whitespace().next().unwrap_or_default();
                planned.split(':').next() == Some(name)
                    && architecture
                        .is_none_or(|a| row.contains(&format!("[{a}]")) || row.contains("[all])"))
            })
    };
    names
        .iter()
        .filter(|asked| !installs(asked))
        .cloned()
        .collect()
}

/// How the refusal is phrased.
///
/// It names every package apt wanted to take away, and it names the command that would do the
/// job properly. A refusal that pretended the operation were impossible would be a lie about the
/// system; the point is that CLeanux will not remove software behind an "update" button, not
/// that the user is forbidden.
///
/// "REMOVE or PURGE" rather than "REMOVE": the two are not the same thing to a user, and a
/// message that said only "remove" for a transaction that would also delete their configuration
/// would be understating what was refused.
fn removal_refusal(removals: &[String]) -> String {
    format!(
        "This upgrade would REMOVE or PURGE {} package(s): {}. CLeanux will not remove software \
         behind an update button, so nothing was changed. If you want this, run it yourself and \
         watch what it says: sudo apt full-upgrade",
        removals.len(),
        removals.join(", ")
    )
}

/// The packages apt reported unpacking, read from its own output rather than echoed back from
/// the request — the two differ whenever a dependency came along for the ride.
fn installed_packages(stdout: &str) -> Vec<String> {
    let mut packages = Vec::new();

    for line in stdout.lines() {
        let trimmed = line.trim();
        for prefix in ["Setting up ", "Unpacking "] {
            if let Some(rest) = trimmed.strip_prefix(prefix) {
                if let Some(name) = rest.split_whitespace().next() {
                    let name = name.to_string();
                    if !packages.contains(&name) {
                        packages.push(name);
                    }
                }
            }
        }
    }

    packages
}

/// The maintainer's versions written beside the settings files the user had edited.
///
/// dpkg says this once, in a wall of scrolling text nobody reads. Having the output in hand
/// and not surfacing it would be choosing not to tell the user their configuration diverged.
fn kept_config_files(stdout: &str) -> Vec<String> {
    let mut kept = Vec::new();
    let mut file = None;

    for line in stdout.lines() {
        if let Some(rest) = line.strip_prefix("Configuration file '") {
            // Of a link dpkg writes `'/etc/link' (actually '/the/file')`, and uses the second.
            file = rest.rsplit('\'').nth(1).or(rest.strip_suffix('\''));
        } else if line.trim() == "==> Keeping old config file as default." {
            if let Some(file) = file.take() {
                kept.push(format!("{file}.dpkg-dist"));
            }
        }
    }

    kept
}

/// Sources apt could not reach, from its own `W:` warnings.
fn parse_failed_sources(stderr: &str) -> Vec<String> {
    stderr
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with("W:") || line.starts_with("Err:"))
        .map(|line| line.to_string())
        .collect()
}

/// Whether the machine now needs a restart to finish what was just installed.
fn reboot_is_required() -> bool {
    std::path::Path::new("/var/run/reboot-required").exists()
}

/// Uninstalls a package that is genuinely installed today — `apt-get remove <selector>`.
///
/// This is the mirror image of [`crate::actions::packages::purge_packages`]: that one only
/// ever acts on a package already in `deinstall ok config-files` state, this one only ever
/// acts on a package currently `install ok installed`. Both guards live here, re-read from
/// dpkg's status database at the moment of acting rather than trusted from the caller's scan —
/// the same principle as `start_time` in [`crate::actions::processes::terminate`].
///
/// Two refusals have no override: a package dpkg marks `Essential: yes`, or one whose
/// `Priority` is `required` or `important`. Neither check is about whether removing the
/// package would actually break the system today — it is that a GUI list is not where that
/// judgement call belongs.
///
/// Plain `remove`, never `--purge`: configuration files are left behind on purpose, because
/// [`crate::actions::packages::purge_packages`] is already the explicit, separate tool for
/// that.
///
/// # What else goes
///
/// `apt-get remove` also removes every package that depends on the one named, and `-y` answers
/// yes to that. Uninstalling Settings on a stock Ubuntu desktop removes GNOME Shell and the login
/// screen, all of them `optional` to dpkg. So the plan is worked out again here, with the argv
/// about to be executed, and it must be exactly the list the user confirmed. The essential and
/// priority refusals apply to every package in it, not only to the one that was clicked.
///
/// A package operation that starts between the simulation and the removal could still change the
/// plan. apt has no way to simulate and commit under one lock, so that window is accepted, as in
/// [`upgrade_apt`].
pub(crate) fn uninstall_apt_package(selector: &str, confirmed: &[String]) -> Response {
    // Validated once already in Action::validate. Re-checked here because this is the root
    // binary and the rule is that it trusts nothing, not even its own protocol crate.
    if let Err(reason) = validate_package_selector(selector) {
        crate::audit(&format!("REFUSED {selector:?}: {reason}"));
        return Response::Rejected { reason };
    }

    let (name, architecture) = match selector.split_once(':') {
        Some((name, architecture)) => (name, Some(architecture)),
        None => (selector, None),
    };

    let status_text = match std::fs::read_to_string(DPKG_STATUS_PATH) {
        Ok(text) => text,
        Err(e) => {
            let reason = format!("cannot read {DPKG_STATUS_PATH}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };
    let stanzas = parse_matching_package_stanzas(&status_text, name);

    let info = match architecture {
        Some(arch) => stanzas.iter().find(|s| s.architecture == arch),
        None => {
            if stanzas.len() > 1 {
                let architectures = stanzas
                    .iter()
                    .map(|s| s.architecture.as_str())
                    .collect::<Vec<_>>()
                    .join(", ");
                let reason = format!(
                    "{name} is installed for more than one architecture ({architectures}): \
                     name one explicitly"
                );
                crate::audit(&format!("REFUSED {selector}: ambiguous architecture"));
                return Response::Rejected { reason };
            }
            stanzas.first()
        }
    };

    let Some(info) = info else {
        let reason = format!("{selector} is not currently installed: nothing to uninstall");
        crate::audit(&format!("REFUSED {selector}: not installed"));
        return Response::Rejected { reason };
    };

    if info.status != "install ok installed" {
        let reason = format!(
            "{selector} is not currently installed (dpkg reports '{}'): nothing to uninstall",
            info.status
        );
        crate::audit(&format!("REFUSED {selector}: status '{}'", info.status));
        return Response::Rejected { reason };
    }

    if info.essential {
        let reason = format!(
            "{selector} is marked Essential by dpkg: CLeanux will not uninstall an essential \
             package"
        );
        crate::audit(&format!("REFUSED {selector}: essential"));
        return Response::Rejected { reason };
    }

    if info.priority == "required" || info.priority == "important" {
        let reason = format!(
            "{selector} has dpkg priority '{}': CLeanux will not uninstall a required or \
             important package",
            info.priority
        );
        crate::audit(&format!("REFUSED {selector}: priority '{}'", info.priority));
        return Response::Rejected { reason };
    }

    let arguments = removal_arguments(selector);
    let mut simulation_arguments = vec!["-s".to_string()];
    simulation_arguments.extend(arguments.iter().cloned());

    let simulation = match package_command(APT_GET_BINARY)
        .args(&simulation_arguments)
        .output()
    {
        Ok(output) if output.status.success() => {
            String::from_utf8_lossy(&output.stdout).into_owned()
        }
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let reason = format!(
                "apt could not work out what to remove ({}): {}",
                output.status,
                stderr.trim()
            );
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
        Err(e) => {
            let reason = format!("could not run {APT_GET_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if let Err(reason) = check_removal_plan(&simulation, &status_text, confirmed) {
        crate::audit(&format!("REFUSED {selector}: {reason}"));
        return Response::Rejected { reason };
    }

    for package in confirmed {
        crate::audit(&format!("UNINSTALLING {package}"));
    }

    // The same argv the simulation ran, less its leading `-s`.
    let output = package_command(APT_GET_BINARY).args(&arguments).output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {APT_GET_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = failure_detail(&stderr, &String::from_utf8_lossy(&output.stdout));
        let reason = if lock_is_held(&stderr) {
            format!("another package operation is in progress, so nothing was removed: {detail}")
        } else if detail.is_empty() {
            format!("apt-get exited with status {}", output.status)
        } else {
            format!("apt-get failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("UNINSTALLED {selector}"));

    Response::Ok {
        result: ActionResult::AptPackageUninstalled {
            name: selector.to_string(),
        },
    }
}

/// The complete argv of an uninstall, minus the `-s` the simulation puts in front.
///
/// `--no-auto-remove` because apt can be configured to sweep unused dependencies on every
/// removal, and `--no-purge` because it can be configured to delete configuration files with every
/// removal. Both are separate decisions, and not ones the dialog describes.
fn removal_arguments(selector: &str) -> Vec<String> {
    [
        "remove",
        "-y",
        "--no-auto-remove",
        "--no-purge",
        "--",
        selector,
    ]
    .map(str::to_string)
    .to_vec()
}

/// Whether apt's simulated plan may go ahead: only removals, exactly the confirmed ones, and
/// none of them a package the system is built on.
fn check_removal_plan(
    simulation: &str,
    status_text: &str,
    confirmed: &[String],
) -> Result<(), String> {
    let installs = simulated_installs(simulation);
    if !installs.is_empty() {
        return Err(format!(
            "this uninstall would also install or change {}: nothing was removed",
            installs.join(", ")
        ));
    }

    if simulation.lines().any(|line| line.starts_with("Purg ")) {
        return Err(
            "this uninstall would also delete configuration files: nothing was removed".to_string(),
        );
    }

    let planned = simulated_removals(simulation);
    if planned.is_empty() {
        return Err("apt would not remove anything".to_string());
    }

    let protected: Vec<&str> = planned
        .iter()
        .map(String::as_str)
        .filter(|package| is_protected(status_text, package))
        .collect();
    if !protected.is_empty() {
        return Err(format!(
            "this uninstall would also remove {}, which dpkg marks as essential, required or \
             important: nothing was removed",
            protected.join(", ")
        ));
    }

    match crate::actions::removal::drift_from_confirmed(&planned, confirmed) {
        Some(reason) => Err(reason),
        None => Ok(()),
    }
}

/// Whether dpkg marks `package` (`name` or `name:architecture`) as part of the base system.
///
/// apt leaves the architecture off for the native one. Every stanza of that name is then
/// considered: refusing one removal too many is the safe direction.
fn is_protected(status_text: &str, package: &str) -> bool {
    let (name, architecture) = match package.split_once(':') {
        Some((name, architecture)) => (name, Some(architecture)),
        None => (package, None),
    };
    parse_matching_package_stanzas(status_text, name)
        .iter()
        .filter(|stanza| architecture.is_none_or(|a| a == stanza.architecture))
        .any(|stanza| {
            stanza.essential || stanza.priority == "required" || stanza.priority == "important"
        })
}

/// One dpkg status stanza matching a package name, keyed by architecture.
///
/// Only the fields [`uninstall_apt_package`] needs to decide whether a removal is safe.
#[derive(Debug, PartialEq, Eq)]
struct PackageStatus {
    architecture: String,
    status: String,
    essential: bool,
    priority: String,
}

/// Every dpkg status stanza for `name`, one per architecture it is known under.
///
/// Reimplemented in a few lines rather than depending on `cleanux-dpkg`, for the same reason
/// [`crate::actions::packages::read_residual_selectors`] is: everything linked into this
/// binary runs as root, so it stays as small as it can be. Returns every matching stanza rather
/// than picking one, so the caller decides what an unqualified, ambiguous name means.
fn parse_matching_package_stanzas(text: &str, name: &str) -> Vec<PackageStatus> {
    let mut matches = Vec::new();

    let mut cur_name: Option<&str> = None;
    let mut cur_architecture: Option<&str> = None;
    let mut cur_status: Option<&str> = None;
    let mut cur_essential = false;
    let mut cur_priority: Option<&str> = None;

    for line in text.lines() {
        if line.trim().is_empty() {
            push_matching_stanza(
                name,
                cur_name,
                cur_architecture,
                cur_status,
                cur_essential,
                cur_priority,
                &mut matches,
            );
            cur_name = None;
            cur_architecture = None;
            cur_status = None;
            cur_essential = false;
            cur_priority = None;
            continue;
        }

        // Continuation lines start with whitespace and can never be one of these fields.
        if line.starts_with(' ') || line.starts_with('\t') {
            continue;
        }

        if let Some(value) = line.strip_prefix("Package: ") {
            cur_name = Some(value.trim());
        } else if let Some(value) = line.strip_prefix("Architecture: ") {
            cur_architecture = Some(value.trim());
        } else if let Some(value) = line.strip_prefix("Status: ") {
            cur_status = Some(value.trim());
        } else if let Some(value) = line.strip_prefix("Essential: ") {
            cur_essential = value.trim() == "yes";
        } else if let Some(value) = line.strip_prefix("Priority: ") {
            cur_priority = Some(value.trim());
        }
    }

    // A final stanza with no trailing blank line still counts.
    push_matching_stanza(
        name,
        cur_name,
        cur_architecture,
        cur_status,
        cur_essential,
        cur_priority,
        &mut matches,
    );

    matches
}

/// Appends the stanza just parsed to `matches` if its `Package` field is `name`.
///
/// Factored out of [`parse_matching_package_stanzas`] because the same check runs both at
/// each blank-line boundary and once more after the loop for a final stanza with no trailing
/// blank line.
#[allow(clippy::too_many_arguments)]
fn push_matching_stanza(
    name: &str,
    cur_name: Option<&str>,
    cur_architecture: Option<&str>,
    cur_status: Option<&str>,
    cur_essential: bool,
    cur_priority: Option<&str>,
    matches: &mut Vec<PackageStatus>,
) {
    if let (Some(n), Some(architecture), Some(status)) = (cur_name, cur_architecture, cur_status) {
        if n == name {
            matches.push(PackageStatus {
                architecture: architecture.to_string(),
                status: status.to_string(),
                essential: cur_essential,
                priority: cur_priority.unwrap_or("").to_string(),
            });
        }
    }
}
