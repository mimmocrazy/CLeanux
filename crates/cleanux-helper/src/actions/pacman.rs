//! pacman package actions: sync-refresh, upgrade, and single-package uninstall.
//!
//! Mirrors [`crate::actions::dnf`]'s responsibilities, but every guard here is a from-scratch
//! re-implementation against pacman's own output — never a generalisation shared with the
//! dnf code, for the same reason `dnf.rs` does not depend on `cleanux-pacman`: everything
//! linked into this binary runs as root, so it stays as small as it can be.
//!
//! No `unsafe` blocks, for the same reason `apt.rs`/`dnf.rs` have none: this file is pure
//! subprocess-spawning and text-parsing. This crate's `undocumented_unsafe_blocks = "deny"`
//! lint makes that absence verifiable rather than an oversight.
//!
//! # The one place this file cannot cleanly mirror dnf's guard shape
//!
//! dnf's `--assumeno` prints a full transaction summary — including distinct
//! `Removing:`/`Erasing:` sections — *without* proceeding, which is what
//! [`crate::actions::dnf::upgrade_dnf`]'s guard parses to refuse an unexpected removal.
//! pacman's closest analog, `pacman -Su --print`, is documented (`man pacman`) only to
//! "perform a dry run, but print the targets" — it stops after dependency resolution and
//! prints the resolved target list, with no confirmed parallel to dnf's separate removal
//! reporting. Neither the dev machine nor CI can run a real `pacman`, so guessing at a
//! removal-section format that may not exist would be worse than not looking for one at all.
//! Instead, [`upgrade_pacman`]'s guard **fails closed on the preview step itself**: any
//! non-zero exit from `pacman -Su --print` refuses the whole request outright, with no
//! attempt to distinguish "conflict" from "network error" — both mean "do not proceed". This
//! is a deliberate, documented departure from the dnf template, not an oversight.

use cleanux_protocol::{validate_pacman_package_selector, ActionResult, Response, PACMAN_BINARY};

#[cfg(test)]
#[path = "../../../../tests/phase-49/helper_pacman_parsers.rs"]
mod helper_pacman_parsers;

#[cfg(test)]
#[path = "../../../../tests/phase-67/helper_pacman_reason.rs"]
mod helper_pacman_reason;

/// Who still needs the package, which pacman writes on stdout while stderr only says that the
/// dependencies could not be satisfied.
fn broken_dependencies(stdout: &str) -> String {
    stdout
        .lines()
        .filter_map(|line| line.strip_prefix(":: "))
        .filter(|line| line.contains(" breaks dependency "))
        .map(|line| format!("\n{line}"))
        .collect()
}

/// The environment every pacman command runs in.
///
/// `LC_ALL=C` so the output this binary parses is not translated out from under it.
/// `--noconfirm` (passed by each call site) is pacman's own equivalent of dnf's `-y`.
fn pacman_command(binary: &str) -> std::process::Command {
    let mut command = std::process::Command::new(binary);
    command
        .env_clear()
        .env("LC_ALL", "C")
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin");
    command
}

/// Syncs pacman's local copy of every repository database (`pacman -Sy`). Installs and
/// upgrades nothing.
///
/// No per-repository failure reporting, unlike [`crate::actions::dnf::refresh_dnf_index`]:
/// `pacman -Sy`'s failure mode is a single overall exit code, so a failed sync surfaces as
/// [`Response::Failed`] rather than a partial [`ActionResult`].
pub(crate) fn refresh_pacman_index() -> Response {
    crate::audit("REFRESHING pacman index");

    let output = pacman_command(PACMAN_BINARY)
        .arg("-Sy")
        .arg("--noconfirm")
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {PACMAN_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.contains("unable to lock database") {
            format!(
                "another package operation is in progress, so the index was not refreshed: {detail}"
            )
        } else if detail.is_empty() {
            format!("pacman -Sy exited with status {}", output.status)
        } else {
            format!("pacman -Sy failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit("REFRESHED pacman index");

    Response::Ok {
        result: ActionResult::PacmanIndexRefreshed,
    }
}

/// Parses `pacman -Su --print --print-format "%n"`'s stdout: one resolved target package name
/// per line. Blank lines are skipped; nothing else needs recognising, since `--print-format
/// "%n"` never emits anything but the name field, one target per line.
fn pacman_print_targets(text: &str) -> Vec<String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect()
}

/// Package names whose presence in an upgrade means the running kernel is not the one now
/// installed. Arch has no equivalent of apt's `/var/run/reboot-required` file, so this is a
/// **heuristic**, not an authoritative read — and necessarily non-exhaustive: an unofficial
/// kernel package (`linux-xanmod`, `linux-zen-headers`'s sibling `linux-zen`, etc. beyond
/// what is listed) is not covered.
const ARCH_KERNEL_PACKAGE_NAMES: &[&str] = &[
    "linux",
    "linux-lts",
    "linux-hardened",
    "linux-zen",
    "linux-rt",
    "linux-rt-lts",
];

fn upgrade_touches_the_kernel(upgraded: &[String]) -> bool {
    upgraded
        .iter()
        .any(|name| ARCH_KERNEL_PACKAGE_NAMES.iter().any(|k| k == name))
}

/// Upgrades every package pacman is willing to move, using whatever sync database already
/// exists (`pacman -Su --noconfirm` — deliberately not `-Sy`: refreshing is
/// [`refresh_pacman_index`]'s job alone).
///
/// # The guard
///
/// `pacman -Su --print --print-format "%n" --noconfirm` resolves the transaction and prints
/// the target list without executing it. Any non-zero exit here refuses the whole request —
/// see this module's own doc comment for why this fails closed rather than parsing a removal
/// list dnf's guard can, but pacman's cannot be confirmed to expose.
///
/// # Why the preview's target list, not a re-parse of the real run's stdout, is reported
///
/// `--print` performs the exact same dependency resolution pacman would perform for the real
/// transaction, just short of executing it — nothing changes between the preview and the real
/// run below (same sync database, `--noconfirm` on both, no user input possible), so the
/// preview's resolved list already *is* the list of packages the real run upgrades. Pacman's
/// real, non-`--print` stdout is progress-bar-formatted and far less predictable than dnf's
/// clean transaction-summary text; reusing the already-validated preview list avoids parsing
/// it at all, rather than guessing at a format this project cannot verify against a real Arch
/// machine.
pub(crate) fn upgrade_pacman() -> Response {
    let preview_output = pacman_command(PACMAN_BINARY)
        .arg("-Su")
        .arg("--print")
        .arg("--print-format")
        .arg("%n")
        .arg("--noconfirm")
        .output();

    let preview_output = match preview_output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {PACMAN_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !preview_output.status.success() {
        let stderr = String::from_utf8_lossy(&preview_output.stderr);
        let detail = stderr.trim();
        let reason = if detail.is_empty() {
            format!(
                "pacman could not work out what to do (status {})",
                preview_output.status
            )
        } else {
            format!("pacman could not work out what to do: {detail}")
        };
        crate::audit(&format!("REFUSED upgrade: {reason}"));
        return Response::Rejected { reason };
    }

    let planned = pacman_print_targets(&String::from_utf8_lossy(&preview_output.stdout));
    if planned.is_empty() {
        crate::audit("NOTHING to upgrade: pacman's preview proposes nothing");
        return Response::Ok {
            result: ActionResult::PacmanUpgraded {
                upgraded: Vec::new(),
                reboot_required: false,
            },
        };
    }

    for package in &planned {
        crate::audit(&format!("UPGRADING {package}"));
    }

    let output = pacman_command(PACMAN_BINARY)
        .arg("-Su")
        .arg("--noconfirm")
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {PACMAN_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.contains("unable to lock database") {
            format!("another package operation is in progress, so nothing was upgraded: {detail}")
        } else if detail.is_empty() {
            format!("pacman exited with status {}", output.status)
        } else {
            format!(
                "pacman failed: {detail}{}",
                broken_dependencies(&String::from_utf8_lossy(&output.stdout))
            )
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    let reboot_required = upgrade_touches_the_kernel(&planned);
    crate::audit(&format!("UPGRADED {} package(s)", planned.len()));

    Response::Ok {
        result: ActionResult::PacmanUpgraded {
            upgraded: planned,
            reboot_required,
        },
    }
}

/// Packages the helper refuses to uninstall through this action, whatever the caller asks.
///
/// # Why a fixed list, and why it is not equivalent to apt's guard
///
/// Same reasoning as [`cleanux_protocol::DNF_PROTECTED_PACKAGES`]'s doc comment: pacman's
/// local database has no essential-package flag at all (Phase 48 already established this),
/// so there is no field to read that says "the system depends on this". This list is the
/// honest substitute — a hand-maintained, necessarily non-exhaustive set of packages whose
/// removal would cost the user their boot, their network, or their package manager itself.
const PACMAN_PROTECTED_PACKAGES: &[&str] = &[
    // The kernel, and the tools this app itself needs to still be able to act afterward.
    "linux",
    "linux-lts",
    "linux-hardened",
    "linux-zen",
    "linux-firmware",
    "systemd",
    "systemd-libs",
    "glibc",
    "pacman",
    "bash",
    "coreutils",
    "filesystem",
    "polkit",
    // Networking: removing this remotely and the machine is gone.
    "networkmanager",
    // Getting the machine to boot at all.
    "grub",
    "efibootmgr",
    // Security policy and privilege escalation itself.
    "sudo",
    "pambase",
];

/// Whether `name` is on [`PACMAN_PROTECTED_PACKAGES`]. Pacman package names are always
/// lowercase (already enforced by [`validate_pacman_package_selector`] before this is ever
/// called), so a plain equality check is enough — unlike dnf's case-insensitive check, which
/// exists because real rpm names mix case.
fn is_pacman_protected(name: &str) -> bool {
    PACMAN_PROTECTED_PACKAGES.contains(&name)
}

/// The pure half of the "is this package genuinely installed" check: `pacman -Q <name>`'s
/// stdout (`<name> <version>` on success), parsed without ever invoking a real `pacman`.
///
/// Confirms only when stdout is exactly one non-empty line whose first field equals
/// `expected` exactly — an ambiguous or mismatched answer is treated as "not confirmed",
/// never a guess. Mirrors [`crate::actions::dnf::rpm_q_confirms_installed`] in that respect.
fn pacman_q_confirms_installed(stdout: &str, expected: &str) -> bool {
    let mut lines = stdout
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    let Some(first) = lines.next() else {
        return false;
    };
    if lines.next().is_some() {
        return false;
    }
    first
        .split_whitespace()
        .next()
        .is_some_and(|name| name == expected)
}

/// Uninstalls a package that is genuinely installed today — `pacman -R --noconfirm
/// <selector>`.
///
/// Plain `-R`, not `-Rs`/`-Rns`: the most conservative variant, leaving now-unneeded
/// dependencies and configuration files in place, the same restraint
/// [`crate::actions::dnf::uninstall_dnf_package`] shows by never removing more than what was
/// asked. No simulate-first step, unlike apt and dnf: plain `-R` fails when another package still
/// needs this one, so it cannot take anything along that the user was not shown.
pub(crate) fn uninstall_pacman_package(selector: String) -> Response {
    // Validated once already in Action::validate. Re-checked here because this is the root
    // binary and the rule is that it trusts nothing, not even its own protocol crate.
    if let Err(reason) = validate_pacman_package_selector(&selector) {
        crate::audit(&format!("REFUSED {selector:?}: {reason}"));
        return Response::Rejected { reason };
    }

    if is_pacman_protected(&selector) {
        let reason = format!("{selector} is a protected package: CLeanux will not uninstall it");
        crate::audit(&format!("REFUSED {selector}: protected"));
        return Response::Rejected { reason };
    }

    // A fresh pacman -Q, not the caller's scan: the same "re-prove the caller's view of the
    // world at the moment of acting" principle as start_time in TerminateProcess.
    let query = pacman_command(PACMAN_BINARY)
        .arg("-Q")
        .arg(&selector)
        .output();

    let query = match query {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {PACMAN_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !query.status.success() {
        let reason = format!("{selector} is not currently installed: nothing to uninstall");
        crate::audit(&format!("REFUSED {selector}: not installed"));
        return Response::Rejected { reason };
    }

    let stdout = String::from_utf8_lossy(&query.stdout);
    if !pacman_q_confirms_installed(&stdout, &selector) {
        let reason = format!("{selector} is not currently installed: nothing to uninstall");
        crate::audit(&format!(
            "REFUSED {selector}: pacman query did not confirm a single installed package"
        ));
        return Response::Rejected { reason };
    }

    crate::audit(&format!("UNINSTALLING {selector}"));

    // No shell, no command string: a fixed binary and a selector proved above to match
    // pacman's charset, to not be on the protected list, and to currently be installed.
    let output = pacman_command(PACMAN_BINARY)
        .arg("-R")
        .arg("--noconfirm")
        .arg(&selector)
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {PACMAN_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.contains("unable to lock database") {
            format!("another package operation is in progress, so nothing was removed: {detail}")
        } else if detail.is_empty() {
            format!("pacman exited with status {}", output.status)
        } else {
            format!(
                "pacman failed: {detail}{}",
                broken_dependencies(&String::from_utf8_lossy(&output.stdout))
            )
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("UNINSTALLED {selector}"));

    Response::Ok {
        result: ActionResult::PacmanPackageUninstalled { name: selector },
    }
}
