//! dnf/rpm package actions: refresh, upgrade, and single-package uninstall.
//!
//! Mirrors [`crate::actions::apt`]'s responsibilities exactly, but every guard here is a
//! from-scratch re-implementation against dnf's/rpm's own output and database — never a
//! generalisation shared with the apt code, for the same reason `apt.rs` does not depend on
//! `cleanux-dpkg`: everything linked into this binary runs as root, so it stays as small as
//! it can be.
//!
//! No `unsafe` blocks. Like `apt.rs`, this file is pure subprocess-spawning and
//! text-parsing, so there is nothing for a `// SAFETY:` comment to document — this crate's
//! `undocumented_unsafe_blocks = "deny"` lint makes that absence verifiable rather than an
//! oversight: an unsafe block without a safety comment fails the build.

use cleanux_protocol::{
    is_dnf_protected, validate_rpm_package_selector, ActionResult, Response, DNF_BINARY, RPM_BINARY,
};

#[cfg(test)]
#[path = "../../../../tests/phase-47/helper_dnf_parsers.rs"]
mod helper_dnf_parsers;

#[cfg(test)]
#[path = "../../../../tests/phase-63/helper_dnf_removal.rs"]
mod helper_dnf_removal;

#[cfg(test)]
#[path = "../../../../tests/phase-67/helper_dnf_sources.rs"]
mod helper_dnf_sources;

#[cfg(test)]
#[path = "../../../../tests/phase-67/helper_dnf_answers.rs"]
mod helper_dnf_answers;

/// The environment every dnf/rpm command runs in.
///
/// `LC_ALL=C` so the output this binary parses is not translated out from under it. No
/// `DEBIAN_FRONTEND` equivalent is needed: dnf's own `-y`/`--assumeno` is enough to stop it
/// blocking on a prompt, and `rpm -q` never prompts at all.
fn dnf_command(binary: &str) -> std::process::Command {
    let mut command = std::process::Command::new(binary);
    command
        .env_clear()
        .env("LC_ALL", "C")
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin");
    command
}

/// Whether dnf stopped because another program holds the lock of the packages, which it takes
/// before it changes anything. Most of the time dnf waits instead.
///
/// Only the sentences of dnf5 and of rpm count. The word alone also appears in a failed download
/// of `libblockdev`.
fn dnf_lock_is_held(stderr: &str) -> bool {
    stderr.lines().any(|line| {
        line.contains("Failed to obtain rpm transaction lock")
            || (line.contains("can't create transaction lock on ")
                && line.contains("temporarily unavailable"))
    })
}

/// Refreshes dnf's repository metadata. Downloads metadata; installs nothing.
pub(crate) fn refresh_dnf_index() -> Response {
    crate::audit("REFRESHING dnf index");

    // Without `--refresh`, dnf uses metadata that has not expired and contacts nobody.
    let output = dnf_command(DNF_BINARY)
        .args(["makecache", "--refresh", "-y"])
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {DNF_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);

    if !output.status.success() {
        let detail = stderr.trim();
        let reason = if dnf_lock_is_held(detail) {
            format!(
                "another package operation is in progress, so the index was not refreshed: {detail}"
            )
        } else if detail.is_empty() {
            format!("dnf makecache exited with status {}", output.status)
        } else {
            format!("dnf makecache failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    // dnf, like apt, can exit 0 while individual repositories failed to synchronise.
    // Reporting that as a clean refresh would put a green tick over metadata that is still
    // stale for whichever repository was unreachable.
    let mut repos_failed = repos_failed_from_output(&stdout);
    for repo in repos_failed_from_output(&stderr) {
        if !repos_failed.contains(&repo) {
            repos_failed.push(repo);
        }
    }
    for repo in &repos_failed {
        crate::audit(&format!("REPO FAILED {repo}"));
    }
    crate::audit(&format!(
        "REFRESHED dnf index, {} repo(s) failed",
        repos_failed.len()
    ));

    Response::Ok {
        result: ActionResult::DnfIndexRefreshed { repos_failed },
    }
}

/// Repository names dnf reports it could not synchronise, from its own
/// `Failed to synchronize cache for repo '<name>'` lines.
///
/// dnf5 has no such line. It writes one row for each repository, `<name>  ???% | …`, and the
/// errors below it as `>>> …`; a row that ends at 100% got there in the end. The name is cut at
/// the width of its column.
fn repos_failed_from_output(text: &str) -> Vec<String> {
    const MARKER: &str = "Failed to synchronize cache for repo '";
    let mut repos = Vec::new();
    let mut row = None;

    for line in text.lines() {
        if line.starts_with(">>>") {
            if let Some(name) = row.take() {
                if !repos.contains(&name) {
                    repos.push(name);
                }
            }
            continue;
        }
        row = line
            .split_once("% |")
            .and_then(|(before, _)| before.trim().rsplit_once(' '))
            .filter(|(_, percent)| *percent != "100")
            .map(|(name, _)| name.trim().to_string());

        if let Some(start) = line.find(MARKER) {
            let rest = &line[start + MARKER.len()..];
            if let Some(end) = rest.find('\'') {
                let name = rest[..end].to_string();
                if !repos.contains(&name) {
                    repos.push(name);
                }
            }
        }
    }

    repos
}

/// One of the three transaction sections dnf's own output groups package rows under.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DnfSection {
    None,
    Install,
    Upgrade,
    Remove,
}

/// Recognises a dnf transaction-summary section header, tolerant of both dnf4's and dnf5's
/// known label variants for the same bucket. Case-insensitive, and unrecognised headers are
/// ignored (mapped to [`DnfSection::None`]) rather than mis-bucketed — an unrecognised header
/// line never becomes, nor is treated as containing, a package row.
///
/// The removal headers were checked in phase 63 against dnf 4.14 and dnf5 5.4, in containers:
/// both write "Removing dependent packages:" for the packages that go because they need the one
/// being removed. The `erasing` spellings have not been seen from either and are kept as a
/// harmless extra.
fn classify_dnf_header(trimmed: &str) -> DnfSection {
    const INSTALL_HEADERS: &[&str] = &[
        "installing:",
        "installing dependencies:",
        "installing weak dependencies:",
    ];
    const UPGRADE_HEADERS: &[&str] = &["upgrading:", "upgrading dependencies:"];
    const REMOVE_HEADERS: &[&str] = &[
        "removing:",
        "removing dependencies:",
        "removing dependent packages:",
        "removing unused dependencies:",
        "erasing:",
        "erasing dependencies:",
    ];

    let lower = trimmed.to_ascii_lowercase();
    if INSTALL_HEADERS.contains(&lower.as_str()) {
        DnfSection::Install
    } else if UPGRADE_HEADERS.contains(&lower.as_str()) {
        DnfSection::Upgrade
    } else if REMOVE_HEADERS.contains(&lower.as_str()) {
        DnfSection::Remove
    } else {
        DnfSection::None
    }
}

/// The package names listed under every section matching `want`.
///
/// dnf's own convention — shared by dnf4 and dnf5 alike — is that a section header sits at
/// column 0 and every package row belonging to it is indented; a blank line, an unindented
/// non-header line (a separator, "Transaction Summary", a size total, …) or another header
/// all end the current section. That structural cue is what lets this stay tolerant of
/// generation-specific header wording without needing to recognise every possible
/// non-package line by name.
fn dnf_transaction_names(text: &str, want: DnfSection) -> Vec<String> {
    let mut names = Vec::new();
    let mut current = DnfSection::None;

    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            current = DnfSection::None;
            continue;
        }

        let indented = line.starts_with(' ') || line.starts_with('\t');
        if !indented {
            current = classify_dnf_header(trimmed);
            continue;
        }

        // A row nested deeper than its section is a note about the row above it, such as
        // dnf5's "   replacing curl …", and not another package.
        let nested = line[1..].starts_with([' ', '\t']);
        if current == want && !nested {
            if let Some(name) = trimmed.split_whitespace().next() {
                names.push(name.to_string());
            }
        }
    }

    names
}

/// The packages dnf's transaction summary says it would remove or erase. A non-empty result
/// stops the whole upgrade — the same role [`crate::actions::apt::upgrade_apt`]'s removal
/// guard plays for apt, independently re-implemented against dnf's own output grammar.
fn dnf_transaction_removals(text: &str) -> Vec<String> {
    dnf_transaction_names(text, DnfSection::Remove)
}

/// The packages dnf's transaction summary says it would install or upgrade.
fn dnf_transaction_upgrades(text: &str) -> Vec<String> {
    let mut names = dnf_transaction_names(text, DnfSection::Upgrade);
    for name in dnf_transaction_names(text, DnfSection::Install) {
        if !names.contains(&name) {
            names.push(name);
        }
    }
    names
}

/// Whether the preview says what would be done, even if that is nothing.
///
/// A preview with packages in it counts, whatever its status: declining one exits non-zero. One
/// without packages counts only when dnf was content with it. An upgrade that cannot be installed
/// also ends in "Nothing to do." and exit 0, with the reason under `Problem`.
fn dnf_preview_is_an_answer(success: bool, stdout: &str, stderr: &str) -> bool {
    let proposes = !dnf_transaction_upgrades(stdout).is_empty()
        || !dnf_transaction_removals(stdout).is_empty();
    proposes
        || (success
            && !stdout.trim().is_empty()
            && !stdout
                .lines()
                .chain(stderr.lines())
                .any(|line| line.trim_start().starts_with("Problem")))
}

/// The names asked for that dnf's plan does not install. dnf also reads a name as something a
/// package provides, and leaves out the ones it cannot upgrade.
fn missing_from_dnf_plan(names: &[String], planned: &[String]) -> Vec<String> {
    names
        .iter()
        .filter(|name| !planned.contains(name))
        .cloned()
        .collect()
}

/// How the removal refusal is phrased — the dnf-side mirror of
/// [`crate::actions::apt::removal_refusal`].
fn dnf_removal_refusal(removals: &[String]) -> String {
    format!(
        "This upgrade would REMOVE {} package(s): {}. CLeanux will not remove software behind \
         an update button, so nothing was changed. If you want this, run it yourself and watch \
         what it says: sudo dnf upgrade",
        removals.len(),
        removals.join(", ")
    )
}

/// Package names whose presence in an upgrade means the running kernel is not the one now
/// installed. There is no Fedora equivalent of apt's `/var/run/reboot-required` file, so this
/// is a **heuristic**, not an authoritative read: it is set only from names dnf itself just
/// reported upgrading, and can miss any case this list does not anticipate.
const KERNEL_PACKAGE_NAMES: &[&str] = &[
    "kernel",
    "kernel-core",
    "kernel-modules",
    "kernel-modules-core",
];

fn upgrade_touches_the_kernel(upgraded: &[String]) -> bool {
    upgraded.iter().any(|name| {
        KERNEL_PACKAGE_NAMES
            .iter()
            .any(|k| k.eq_ignore_ascii_case(name))
    })
}

/// The `upgrade [names…]` tail shared by both the `--assumeno` preview and the real run —
/// assembled once so what the tests can assert about the argv is the argv that actually runs,
/// same reasoning as apt's `upgrade_arguments`.
fn dnf_upgrade_tail(names: Option<&[String]>) -> Vec<String> {
    let mut tail = vec!["upgrade".to_string()];
    if let Some(names) = names {
        // No `--` in front: some dnf5 versions refuse it as an unknown argument. A name cannot be
        // read as an option because `validate_rpm_package_selector`, which each one has passed,
        // wants a letter or a digit first.
        tail.extend(names.iter().cloned());
    }
    tail
}

/// Upgrades packages — every one dnf is willing to move, or only those named.
///
/// # The guard, and why it is the whole design
///
/// Before anything is installed, the helper runs the **same transaction** with `--assumeno`
/// and reads dnf's own answer. `--assumeno` computes the full transaction and then declines
/// it — a non-zero exit here is the *expected*, successful-preview outcome, not a failure,
/// which inverts the "non-zero = failure" assumption every other function in this file makes.
/// What is a failure here is decided by [`dnf_preview_is_an_answer`].
///
/// If dnf says anything would be removed or erased, the whole transaction is refused. As with
/// apt, note what makes this trustworthy: the preview is not the one the app showed the user —
/// it is run here, now, from this binary, with the argv this binary is about to execute.
pub(crate) fn upgrade_dnf(names: Option<Vec<String>>) -> Response {
    // Guard 1: re-validate. Already done in Action::validate; not taken on trust.
    if let Some(names) = &names {
        if names.is_empty() {
            let reason = "no packages given to upgrade".to_string();
            crate::audit(&format!("REFUSED: {reason}"));
            return Response::Rejected { reason };
        }
        for name in names {
            if let Err(reason) = validate_rpm_package_selector(name) {
                crate::audit(&format!("REFUSED {name:?}: {reason}"));
                return Response::Rejected { reason };
            }
        }
    }

    let tail = dnf_upgrade_tail(names.as_deref());

    // Guard 2: the preview, with the same transaction tail the real run below will use.
    let mut simulation_arguments = vec!["--assumeno".to_string()];
    simulation_arguments.extend(tail.iter().cloned());

    let simulation_output = dnf_command(DNF_BINARY).args(&simulation_arguments).output();

    let simulation = match simulation_output {
        Ok(output) => {
            let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
            let stderr = String::from_utf8_lossy(&output.stderr);
            if !dnf_preview_is_an_answer(output.status.success(), &stdout, &stderr) {
                let detail = stderr.trim();
                let reason = if dnf_lock_is_held(detail) {
                    format!(
                        "another package operation is in progress, so nothing was upgraded: {detail}"
                    )
                } else if detail.is_empty() {
                    format!(
                        "dnf could not work out what to do (status {})",
                        output.status
                    )
                } else {
                    format!("dnf could not work out what to do: {detail}")
                };
                crate::audit(&format!("FAILED {reason}"));
                return Response::Failed { reason };
            }
            stdout
        }
        Err(e) => {
            let reason = format!("could not run {DNF_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    let removals = dnf_transaction_removals(&simulation);
    if !removals.is_empty() {
        let reason = dnf_removal_refusal(&removals);
        crate::audit(&format!(
            "REFUSED upgrade: dnf would remove {}",
            removals.join(", ")
        ));
        return Response::Rejected { reason };
    }

    let planned = dnf_transaction_upgrades(&simulation);
    if planned.is_empty() {
        crate::audit("NOTHING to upgrade: dnf's preview proposes nothing");
        return Response::Ok {
            result: ActionResult::DnfUpgraded {
                upgraded: Vec::new(),
                reboot_required: false,
            },
        };
    }

    let missing = missing_from_dnf_plan(names.as_deref().unwrap_or_default(), &planned);
    if !missing.is_empty() {
        let reason = format!(
            "dnf has no upgrade to install for {}: nothing was changed. Refresh the list and \
             choose again",
            missing.join(", ")
        );
        crate::audit(&format!("REFUSED upgrade: {reason}"));
        return Response::Rejected { reason };
    }

    for package in &planned {
        crate::audit(&format!("UPGRADING {package}"));
    }

    let mut real_arguments = vec!["-y".to_string()];
    real_arguments.extend(tail.iter().cloned());

    let output = dnf_command(DNF_BINARY).args(&real_arguments).output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {DNF_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if dnf_lock_is_held(detail) {
            format!("another package operation is in progress, so nothing was upgraded: {detail}")
        } else if detail.is_empty() {
            format!("dnf exited with status {}", output.status)
        } else {
            format!("dnf failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let upgraded = dnf_transaction_upgrades(&stdout);
    let reboot_required = upgrade_touches_the_kernel(&upgraded);

    crate::audit(&format!("UPGRADED {} package(s)", upgraded.len()));

    Response::Ok {
        result: ActionResult::DnfUpgraded {
            upgraded,
            reboot_required,
        },
    }
}

/// Whether it is safe to remove `resolved` on behalf of a request for `selector`: not on the
/// protected list, and the same name the caller asked for. Mirrors
/// [`crate::actions::systemd::set_system_unit_enabled`]'s resolved-name recheck for dnf's
/// selector/name split — a bare package name and its NEVRA/arch-qualified aliases
/// (`kernel.x86_64`) all resolve to one `%{NAME}`, so the denylist must be checked against
/// that resolved name, not the caller's string, or an alias silently bypasses it.
fn dnf_removal_verdict(selector: &str, resolved: &str) -> Result<(), String> {
    if is_dnf_protected(resolved) {
        return Err(format!(
            "{selector} is another name for {resolved}, which is a protected package: \
             CLeanux will not uninstall it"
        ));
    }
    if resolved != selector {
        return Err(format!(
            "{selector} is another name for {resolved}; ask for {resolved} directly so that \
             what is confirmed and what is removed are the same package"
        ));
    }
    Ok(())
}

/// The pure half of the "is this package genuinely installed" check: `rpm -q`'s stdout,
/// parsed without ever invoking a real `rpm`.
///
/// Returns the confirmed name only when stdout is exactly one non-empty line — an ambiguous
/// multi-line answer (which a plain-name query should never produce, but this is the
/// boundary between trusting rpm and trusting this parser) is treated the same as no match:
/// `None`, never a guess at the first line. Mirrors Phase 46's
/// `parse_rpm_query_file_output` in that respect.
fn rpm_q_confirms_installed(stdout: &str) -> Option<String> {
    let mut lines = stdout
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty());
    let first = lines.next()?;
    if lines.next().is_some() {
        return None;
    }
    Some(first.to_string())
}

/// Uninstalls a package that is genuinely installed today — `dnf remove <selector>`.
///
/// `dnf remove` also removes every package that depends on the one named, and `-y` answers yes
/// to that. So the transaction is previewed first with `--assumeno`, and it must be exactly the
/// list the user confirmed, with nothing protected in it. As in
/// [`crate::actions::apt::uninstall_apt_package`], a package operation that starts between the
/// preview and the removal is not covered.
pub(crate) fn uninstall_dnf_package(selector: &str, confirmed: &[String]) -> Response {
    // Validated once already in Action::validate. Re-checked here because this is the root
    // binary and the rule is that it trusts nothing, not even its own protocol crate.
    if let Err(reason) = validate_rpm_package_selector(selector) {
        crate::audit(&format!("REFUSED {selector:?}: {reason}"));
        return Response::Rejected { reason };
    }

    if is_dnf_protected(selector) {
        let reason = format!("{selector} is a protected package: CLeanux will not uninstall it");
        crate::audit(&format!("REFUSED {selector}: protected"));
        return Response::Rejected { reason };
    }

    // A fresh rpm -q, not the caller's scan: the same "re-prove the caller's view of the
    // world at the moment of acting" principle as start_time in TerminateProcess.
    let query = dnf_command(RPM_BINARY)
        .arg("-q")
        .arg("--queryformat")
        .arg("%{NAME}\n")
        .arg(selector)
        .output();

    let query = match query {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {RPM_BINARY}: {e}");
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
    let Some(resolved) = rpm_q_confirms_installed(&stdout) else {
        let reason = format!("{selector} is not currently installed: nothing to uninstall");
        crate::audit(&format!(
            "REFUSED {selector}: rpm query did not confirm a single installed package"
        ));
        return Response::Rejected { reason };
    };

    // Guard 2, second half: the name rpm resolved the selector to. This is what closes the
    // NEVRA/arch-qualified alias route (STRCMP-001) — the earlier `is_dnf_protected(selector)`
    // check above only catches a selector that is *already* the bare protected name.
    if let Err(reason) = dnf_removal_verdict(selector, &resolved) {
        crate::audit(&format!("REFUSED {selector}: {reason}"));
        return Response::Rejected { reason };
    }

    // `--assumeno` exits non-zero after printing the transaction it declined, so the status says
    // nothing here. A transaction that could not be worked out has no plan to parse.
    let preview = match dnf_command(DNF_BINARY)
        .args(dnf_removal_arguments("--assumeno", &resolved))
        .output()
    {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {DNF_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    let planned = match dnf_removal_plan(&String::from_utf8_lossy(&preview.stdout)) {
        Ok(planned) => planned,
        Err(problem) => {
            let stderr = String::from_utf8_lossy(&preview.stderr);
            let reason = format!("{problem}: nothing was removed. {}", stderr.trim());
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if let Err(reason) = check_dnf_removal_plan(&planned, confirmed) {
        crate::audit(&format!("REFUSED {selector}: {reason}"));
        return Response::Rejected { reason };
    }

    for package in &planned {
        crate::audit(&format!("UNINSTALLING {package}"));
    }

    let output = dnf_command(DNF_BINARY)
        .args(dnf_removal_arguments("-y", &resolved))
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {DNF_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if dnf_lock_is_held(detail) {
            format!("another package operation is in progress, so nothing was removed: {detail}")
        } else if detail.is_empty() {
            format!("dnf exited with status {}", output.status)
        } else {
            format!("dnf failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("UNINSTALLED {selector}"));

    Response::Ok {
        result: ActionResult::DnfPackageUninstalled {
            name: selector.to_string(),
        },
    }
}

/// The complete argv of an uninstall. `answer` is `--assumeno` for the preview and `-y` for the
/// real run, and is the only difference between the two.
///
/// dnf sweeps now-unused dependencies on every removal by default. That is switched off, so what
/// goes is the package and what cannot work without it.
///
/// No `--` before the name, for the reason given in [`dnf_upgrade_tail`]. The name is rpm's, but
/// [`dnf_removal_verdict`] lets it through only when it equals the validated selector.
fn dnf_removal_arguments<'a>(answer: &'a str, name: &'a str) -> [&'a str; 4] {
    [
        "remove",
        answer,
        "--setopt=clean_requirements_on_remove=False",
        name,
    ]
}

/// The packages a `dnf remove` preview would take away, each as `name.arch`.
///
/// Stricter than [`dnf_transaction_names`], because the answer decides what is deleted: a section
/// this does not know as a removal, a row it cannot read, or a total that disagrees with dnf's
/// own summary is an error and not a shorter list.
fn dnf_removal_plan(text: &str) -> Result<Vec<String>, String> {
    let mut lines = text.lines();
    let mut planned = Vec::new();
    let mut in_section = false;

    for line in lines.by_ref() {
        let trimmed = line.trim();
        if trimmed.starts_with("Transaction Summary") {
            break;
        }
        if trimmed.is_empty() {
            in_section = false;
            continue;
        }
        if !line.starts_with([' ', '\t']) {
            in_section = classify_dnf_header(trimmed) == DnfSection::Remove;
            if !in_section && trimmed.ends_with(':') {
                return Err(format!(
                    "dnf would do more than remove packages ({trimmed})"
                ));
            }
            continue;
        }
        if !in_section {
            continue;
        }
        let mut columns = trimmed.split_whitespace();
        match (columns.next(), columns.next(), columns.next()) {
            (Some(name), Some(arch), Some(_version)) => planned.push(format!("{name}.{arch}")),
            _ => {
                return Err(format!(
                    "dnf's plan has a line that was not understood ({trimmed})"
                ))
            }
        }
    }

    if planned.is_empty() {
        return Err("dnf could not work out what to remove".to_string());
    }

    // dnf4 writes "Remove  3 Packages", dnf5 " Removing:  3 packages".
    let total = lines.find_map(|line| {
        let mut words = line.split_whitespace();
        matches!(words.next(), Some("Remove" | "Removing:"))
            .then(|| words.next()?.parse::<usize>().ok())
            .flatten()
    });
    if total != Some(planned.len()) {
        return Err(format!(
            "dnf's plan lists {} package(s) but its summary does not agree",
            planned.len()
        ));
    }

    Ok(planned)
}

/// Whether dnf's plan may go ahead: nothing protected, and exactly the confirmed packages.
fn check_dnf_removal_plan(planned: &[String], confirmed: &[String]) -> Result<(), String> {
    let protected: Vec<&str> = planned
        .iter()
        .map(String::as_str)
        .filter(|package| {
            let name = package.rsplit_once('.').map_or(*package, |(name, _)| name);
            is_dnf_protected(name)
        })
        .collect();
    if !protected.is_empty() {
        return Err(format!(
            "this uninstall would also remove {}, which CLeanux protects: nothing was removed",
            protected.join(", ")
        ));
    }

    match crate::actions::removal::drift_from_confirmed(planned, confirmed) {
        Some(reason) => Err(reason),
        None => Ok(()),
    }
}
