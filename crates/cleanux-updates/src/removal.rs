//! What uninstalling one package would really take away, worked out without privileges.
//!
//! `apt-get remove` and `dnf remove` also remove everything that depends on the package named.
//! This asks each package manager for the full list so it can be shown before anything is
//! confirmed. The helper works the plan out again on its own and refuses if the two differ.

use cleanux_command::system_command;
use std::path::Path;

use serde::Serialize;

use crate::{parse_apt_simulation, run, APT_GET};

const DPKG_QUERY: &str = "/usr/bin/dpkg-query";
const RPM: &str = "/usr/bin/rpm";

/// Where distributions list what dnf must never remove, `gnome-shell` on Fedora for one.
const DNF_PROTECTED_DIR: &str = "/etc/dnf/protected.d";

/// Dependents of dependents are found one layer per round. Far above any real chain, and only
/// here so that a surprising answer from rpm cannot loop forever.
const MAX_RPM_ROUNDS: usize = 64;

/// Everything one uninstall would remove, and why it may not go ahead.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RemovalPlan {
    /// Every package that would go, the requested one included. This exact list is what the
    /// helper is later asked to hold the uninstall to.
    pub packages: Vec<String>,
    /// Set when CLeanux will not do this, whatever is confirmed.
    pub blocked: Option<String>,
}

/// Works out an apt uninstall with `apt-get -s`, using the same arguments as the helper.
///
/// # Errors
///
/// When apt refuses or cannot resolve the removal, with its own message.
pub fn plan_apt_removal(selector: &str) -> Result<RemovalPlan, String> {
    let simulation = parse_apt_simulation(&run(
        APT_GET,
        &[
            "-s",
            "remove",
            "-y",
            "--no-auto-remove",
            "--no-purge",
            "--",
            selector,
        ],
    )?);
    if simulation.remove.is_empty() {
        return Err(format!("apt would not remove anything for {selector}"));
    }

    let blocked = if simulation.install.is_empty() {
        let mut arguments = vec![
            "-W",
            "-f=${binary:Package}\\t${Essential}\\t${Priority}\\n",
            "--",
        ];
        arguments.extend(simulation.remove.iter().map(String::as_str));
        let protected = base_system_packages(&run(DPKG_QUERY, &arguments)?);
        (!protected.is_empty()).then(|| {
            format!(
                "It would also remove {}, which the system marks as essential or important.",
                protected.join(", ")
            )
        })
    } else {
        Some(format!(
            "It would also install or change {}.",
            simulation.install.join(", ")
        ))
    };

    Ok(RemovalPlan {
        packages: simulation.remove,
        blocked,
    })
}

/// The packages dpkg calls essential, required or important, from `name\tessential\tpriority`
/// lines. The architecture dpkg adds to some names is left off.
#[must_use]
pub fn base_system_packages(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            let name = fields.next()?;
            let essential = fields.next()?;
            let priority = fields.next()?;
            (essential == "yes" || priority == "required" || priority == "important")
                .then(|| name.split(':').next().unwrap_or(name).to_string())
        })
        .collect()
}

/// Works out an rpm uninstall.
///
/// `dnf remove --assumeno` needs root, but `rpm -e --test` does not. It names only the direct
/// dependents, so each round adds those to the set and asks again, until rpm has no objection.
///
/// # Errors
///
/// When the package is not installed exactly once, or rpm objects for another reason.
pub fn plan_dnf_removal(name: &str, is_protected: fn(&str) -> bool) -> Result<RemovalPlan, String> {
    let installed = run(
        RPM,
        &["-q", "--queryformat", "%{NAME}.%{ARCH}\\n", "--", name],
    )?;
    let mut installed = installed.lines();
    let (Some(target), None) = (installed.next(), installed.next()) else {
        return Err(format!("{name} is not installed exactly once"));
    };

    let mut packages = vec![target.to_string()];
    for _ in 0..MAX_RPM_ROUNDS {
        let objections = rpm_erase_test(&packages)?;
        if objections.is_empty() {
            let by_system = dnf_protected_names(Path::new(DNF_PROTECTED_DIR));
            let protected: Vec<&str> = packages
                .iter()
                .map(String::as_str)
                .filter(|package| {
                    let name = package.rsplit_once('.').map_or(*package, |(name, _)| name);
                    is_protected(name) || by_system.iter().any(|listed| listed == name)
                })
                .collect();
            let blocked = (!protected.is_empty()).then(|| {
                format!(
                    "It would also remove {}, which is protected on this system.",
                    protected.join(", ")
                )
            });
            return Ok(RemovalPlan { packages, blocked });
        }

        let before = packages.len();
        for dependent in parse_rpm_dependents(&objections) {
            if !packages.contains(&dependent) {
                packages.push(dependent);
            }
        }
        if packages.len() == before {
            return Err(format!(
                "rpm would not remove {name}: {}",
                objections.trim()
            ));
        }
    }
    Err(format!(
        "the packages that depend on {name} could not be worked out"
    ))
}

/// The package names listed in the `*.conf` files of dnf's protected directory.
///
/// dnf enforces these itself, so this only decides whether the refusal comes before the password
/// or after it. A directory that cannot be read therefore counts as empty.
#[must_use]
pub fn dnf_protected_names(directory: &Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|extension| extension == "conf")
        })
        .filter_map(|path| std::fs::read_to_string(path).ok())
        .flat_map(|text| {
            text.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty() && !line.starts_with('#'))
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .collect()
}

/// What rpm objects to about erasing exactly `packages`; empty when it would go through.
fn rpm_erase_test(packages: &[String]) -> Result<String, String> {
    let output = system_command(RPM)
        .args(["-e", "--test", "--"])
        .args(packages)
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("could not run {RPM}: {e}"))?;
    if output.status.success() {
        return Ok(String::new());
    }
    let objections = String::from_utf8_lossy(&output.stderr).into_owned();
    if objections.trim().is_empty() {
        return Err(format!("{RPM} exited with status {}", output.status));
    }
    Ok(objections)
}

/// The installed packages rpm names in "… is needed by (installed) name-version-release.arch",
/// each once and as `name.arch`.
#[must_use]
pub fn parse_rpm_dependents(text: &str) -> Vec<String> {
    let mut dependents = Vec::new();
    for line in text.lines() {
        let Some((_, nevra)) = line.split_once(" is needed by (installed) ") else {
            continue;
        };
        // From the right, because a name may itself contain dashes and dots.
        let Some(dependent) = nevra.trim().rsplit_once('.').and_then(|(rest, arch)| {
            let (rest, _release) = rest.rsplit_once('-')?;
            let (name, _version) = rest.rsplit_once('-')?;
            Some(format!("{name}.{arch}"))
        }) else {
            continue;
        };
        if !dependents.contains(&dependent) {
            dependents.push(dependent);
        }
    }
    dependents
}
