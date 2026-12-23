//! dpkg residual-config purge, snap revision/whole-snap removal, and system Flatpak actions.

use cleanux_protocol::{
    validate_flatpak_app_id, validate_package_selector, validate_snap_name, validate_snap_selector,
    ActionResult, Response, DPKG_BINARY, DPKG_STATUS_PATH, FLATPAK_BINARY, SNAP_BINARY,
};

use super::apt::{lock_is_held, package_command};

#[cfg(test)]
#[path = "../../../../tests/phase-4/helper_parsers.rs"]
mod helper_parsers;

#[cfg(test)]
#[path = "../../../../tests/phase-67/helper_flatpak.rs"]
mod helper_flatpak;

/// Purges packages dpkg still holds in `deinstall ok config-files` state.
///
/// # Why this calls dpkg instead of doing it directly
///
/// Purging means running the package's own `postrm` script and rewriting dpkg's database.
/// Reimplementing that here would be far more dangerous than invoking the tool that owns the
/// job. The project's rule is not "never run a program", it is "never run a *caller-supplied*
/// program": [`DPKG_BINARY`] is a fixed absolute path, the argv array is built here, and no
/// shell is involved at any point, so there is nothing for a caller to inject into.
///
/// # The guard that matters
///
/// Every selector is re-checked against dpkg's status database *by this binary* before dpkg
/// is invoked at all. A package that is installed, half-installed, or simply absent is
/// refused. This is the same principle as the `start_time` check in
/// [`crate::actions::processes::terminate`]: the app's view of the system was true when it
/// scanned, and might not be true now. The worst thing this action could do is purge a
/// package the user still uses, and that is exactly what this check makes impossible — even
/// if the app is buggy, and even if the database changed between the scan and the
/// confirmation.
pub(crate) fn purge_packages(selectors: Vec<String>) -> Response {
    // Validated once already in Action::validate. Re-checked here because this is the root
    // binary and the rule is that it trusts nothing, not even its own protocol crate.
    for selector in &selectors {
        if let Err(reason) = validate_package_selector(selector) {
            crate::audit(&format!("REFUSED {selector:?}: {reason}"));
            return Response::Rejected { reason };
        }
    }

    let residual = match read_residual_selectors() {
        Ok(set) => set,
        Err(reason) => return Response::Failed { reason },
    };

    for selector in &selectors {
        if !residual.iter().any(|known| known == selector) {
            let reason = format!(
                "{selector} is not a package awaiting purge: only packages dpkg lists as 'deinstall ok config-files' may be purged"
            );
            crate::audit(&format!("REFUSED {selector}: not in config-files state"));
            return Response::Rejected { reason };
        }
        crate::audit(&format!("PURGING {selector}"));
    }

    // No shell, no command string: a fixed binary and an argv array whose every element was
    // proved above to be a valid package selector. Routed through the same hardened
    // `package_command` every apt-get call uses, rather than a bare `Command::new`, so this
    // dpkg invocation gets the same cleared environment and noninteractive frontend.
    let output = match package_command(DPKG_BINARY)
        .arg("--purge")
        .args(&selectors)
        .output()
    {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {DPKG_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        // dpkg's own diagnosis is relayed rather than replaced by a generic failure: a held
        // lock and a failing postrm script need very different responses from the user.
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if lock_is_held(detail) {
            format!("another package operation is in progress, so nothing was purged: {detail}")
        } else if detail.is_empty() {
            format!("dpkg exited with status {}", output.status)
        } else {
            format!("dpkg failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("PURGED {} package(s)", selectors.len()));

    Response::Ok {
        result: ActionResult::Purged { purged: selectors },
    }
}

/// Every `name:architecture` dpkg currently lists as removed-but-not-purged.
///
/// Deliberately reimplemented in a few lines rather than depending on `cleanux-dpkg`, for
/// the same reason [`crate::actions::processes::read_start_time`] does not depend on the
/// process crate: everything linked into this binary runs as root, so the privileged
/// helper stays as small as it can be.
fn read_residual_selectors() -> Result<Vec<String>, String> {
    let text = std::fs::read_to_string(DPKG_STATUS_PATH)
        .map_err(|e| format!("cannot read {DPKG_STATUS_PATH}: {e}"))?;

    let mut selectors = Vec::new();
    let mut name: Option<&str> = None;
    let mut architecture: Option<&str> = None;
    let mut is_residual = false;

    for line in text.lines() {
        if line.trim().is_empty() {
            if is_residual {
                if let (Some(name), Some(architecture)) = (name, architecture) {
                    selectors.push(format!("{name}:{architecture}"));
                }
            }
            name = None;
            architecture = None;
            is_residual = false;
            continue;
        }

        // Continuation lines start with whitespace and can never be one of these fields.
        if line.starts_with(' ') || line.starts_with('\t') {
            continue;
        }

        if let Some(value) = line.strip_prefix("Package: ") {
            name = Some(value.trim());
        } else if let Some(value) = line.strip_prefix("Architecture: ") {
            architecture = Some(value.trim());
        } else if let Some(value) = line.strip_prefix("Status: ") {
            is_residual = value.trim() == "deinstall ok config-files";
        }
    }

    // A final stanza with no trailing blank line still counts.
    if is_residual {
        if let (Some(name), Some(architecture)) = (name, architecture) {
            selectors.push(format!("{name}:{architecture}"));
        }
    }

    Ok(selectors)
}

/// Refreshes the named snaps.
///
/// `snap refresh` takes one snap per invocation, so this loops and partial success is a real
/// outcome, reported as two lists exactly as Phase 4's revision removal does.
pub(crate) fn refresh_snaps(names: Vec<String>) -> Response {
    if names.is_empty() {
        let reason = "no snaps given to refresh".to_string();
        crate::audit(&format!("REFUSED: {reason}"));
        return Response::Rejected { reason };
    }

    // Re-validated here, as everywhere: the protocol crate's check is not taken on trust.
    for name in &names {
        if let Err(reason) = validate_snap_name(name) {
            crate::audit(&format!("REFUSED {name:?}: {reason}"));
            return Response::Rejected { reason };
        }
    }

    let mut refreshed = Vec::new();
    let mut failed = Vec::new();

    for name in &names {
        crate::audit(&format!("REFRESHING snap {name}"));

        // Name only: no channel, no revision, no --classic. A refresh moves a snap forward on
        // the channel it already tracks, and this argv cannot express anything else.
        match package_command(SNAP_BINARY)
            .arg("refresh")
            .arg(name)
            .output()
        {
            Ok(output) if output.status.success() => {
                crate::audit(&format!("REFRESHED snap {name}"));
                refreshed.push(name.clone());
            }
            Ok(output) => {
                let stderr = String::from_utf8_lossy(&output.stderr);
                crate::audit(&format!("FAILED snap {name}: {}", stderr.trim()));
                failed.push(name.clone());
            }
            Err(e) => {
                crate::audit(&format!("FAILED snap {name}: {e}"));
                failed.push(name.clone());
            }
        }
    }

    Response::Ok {
        result: ActionResult::SnapsRefreshed { refreshed, failed },
    }
}

/// Updates the system Flatpak installation.
pub(crate) fn update_system_flatpak() -> Response {
    crate::audit("UPDATING system flatpak installation");

    let output = package_command(FLATPAK_BINARY)
        .args(["update", "--system", "--noninteractive", "--assumeyes"])
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {FLATPAK_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.is_empty() {
            format!("flatpak exited with status {}", output.status)
        } else {
            format!("flatpak failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let refs = parse_flatpak_step_refs(&stdout, "Updating");
    for reference in &refs {
        crate::audit(&format!("UPDATED flatpak {reference}"));
    }
    crate::audit(&format!("UPDATED {} flatpak ref(s)", refs.len()));

    Response::Ok {
        result: ActionResult::SystemFlatpakUpdated { refs },
    }
}

/// Removes snap revisions that snapd holds on disk but no longer runs.
///
/// # The guard that matters
///
/// Identical in shape to [`purge_packages`], and for the same reason: the app's scan was
/// true when it ran, and this binary does not take its word for it. Before anything is
/// removed, the helper runs `snap list --all` **itself** and builds the set of revisions
/// snapd currently marks `disabled`. If any requested revision is not in that set, the
/// **whole** request is refused — not the offending entry alone, because a request that
/// disagrees with reality about one revision has not earned trust about the others.
///
/// The consequence worth stating: an **active** revision cannot be removed through this
/// action by any route, however the request was constructed.
///
/// # Why this loops
///
/// `snap remove` takes one snap per invocation, so unlike `dpkg --purge` there is no single
/// atomic call. Partial success is therefore a real outcome and is reported as one, with
/// `removed` and `failed` as separate lists and an audit line for each.
pub(crate) fn remove_snap_revisions(revisions: Vec<String>) -> Response {
    // Validated once in Action::validate. Re-checked here because this is the root binary
    // and it trusts nothing, not even its own protocol crate.
    for selector in &revisions {
        if let Err(reason) = validate_snap_selector(selector) {
            crate::audit(&format!("REFUSED {selector:?}: {reason}"));
            return Response::Rejected { reason };
        }
    }

    let disabled = match read_disabled_snap_selectors() {
        Ok(set) => set,
        Err(reason) => {
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    for selector in &revisions {
        if !disabled.iter().any(|known| known == selector) {
            let reason = format!(
                "{selector} is not a disabled snap revision: only revisions snap lists as \
                 'disabled' may be removed, so the revision currently in use is never touched"
            );
            crate::audit(&format!("REFUSED {selector}: not a disabled revision"));
            return Response::Rejected { reason };
        }
    }

    let mut removed = Vec::new();
    let mut failed = Vec::new();

    for selector in &revisions {
        // Proved above to split, and to have both halves within snapd's charset.
        let Some((name, revision)) = selector.split_once(':') else {
            continue;
        };

        crate::audit(&format!("REMOVING {selector}"));

        // No shell, no command string: a fixed binary and an argv array. `--revision` is
        // what keeps this to the one old revision — without it, snap would remove the snap
        // itself along with the user's data.
        let output = std::process::Command::new(SNAP_BINARY)
            .arg("remove")
            .arg(name)
            .arg("--revision")
            .arg(revision)
            .output();

        match output {
            Ok(output) if output.status.success() => {
                crate::audit(&format!("REMOVED {selector}"));
                removed.push(selector.clone());
            }
            Ok(output) => {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let detail = stderr.trim();
                crate::audit(&format!("FAILED {selector}: {detail}"));
                failed.push(selector.clone());
            }
            Err(e) => {
                crate::audit(&format!(
                    "FAILED {selector}: could not run {SNAP_BINARY}: {e}"
                ));
                failed.push(selector.clone());
            }
        }
    }

    // Not being able to run snap at all is a failure, not a cleanup that removed nothing.
    if removed.is_empty() && !failed.is_empty() {
        return Response::Failed {
            reason: format!(
                "no revisions could be removed; snap refused all {} of them",
                failed.len()
            ),
        };
    }

    crate::audit(&format!(
        "REMOVED {} revision(s), {} failed",
        removed.len(),
        failed.len()
    ));

    Response::Ok {
        result: ActionResult::SnapRevisionsRemoved { removed, failed },
    }
}

/// Every `name:revision` snap currently lists as `disabled`.
///
/// Reimplemented here in a few lines rather than depending on `cleanux-snap`, for the same
/// reason [`read_residual_selectors`] does not depend on `cleanux-dpkg`: everything linked
/// into this binary runs as root, so it stays as small as it can be.
///
/// It reads the CLI's table rather than snapd's REST API on purpose. The API is the right
/// tool for the unprivileged scan, but here the guard should agree with the thing that will
/// actually perform the removal, and that is `snap`.
///
/// # Parsing the Notes column
///
/// Notes is **comma-separated** — real values on a normal machine include `disabled`,
/// `disabled,classic`, `base`, `snapd` and `-`. The check therefore splits on `,` and
/// matches the `disabled` token exactly. A substring match would be wrong in both
/// directions: it would accept a note that merely contains the word, and the intent here is
/// that only an exact token counts.
fn read_disabled_snap_selectors() -> Result<Vec<String>, String> {
    let output = std::process::Command::new(SNAP_BINARY)
        .arg("list")
        .arg("--all")
        .arg("--color=never")
        .arg("--unicode=never")
        .output()
        .map_err(|e| format!("cannot run {SNAP_BINARY}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("snap list failed: {}", stderr.trim()));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_disabled_snap_selectors(&text))
}

/// The pure half of [`read_disabled_snap_selectors`], so the guard's parsing is testable
/// without a snapd on the machine running the tests.
fn parse_disabled_snap_selectors(text: &str) -> Vec<String> {
    let mut selectors = Vec::new();

    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        // Name, Version, Rev, Tracking, Publisher, Notes — but Publisher is empty for a
        // sideloaded snap, so the row is addressed from both ends rather than by index.
        if fields.len() < 5 {
            continue;
        }
        if fields[0] == "Name" {
            continue;
        }

        let name = fields[0];
        let revision = fields[2];
        let notes = fields[fields.len() - 1];

        if !notes.split(',').any(|note| note == "disabled") {
            continue;
        }

        selectors.push(format!("{name}:{revision}"));
    }

    selectors
}

/// Removes a snap outright, along with its data — `snap remove <name>`.
///
/// Unlike [`remove_snap_revisions`], there is no `--revision` here: the whole point of this
/// action is to take the snap and every revision snapd kept for it. The guard is the same
/// shape regardless — a fresh `snap list --all` is read immediately before acting, and a name
/// not currently listed is refused rather than handed to `snap remove` to fail on its own.
pub(crate) fn remove_snap(name: String) -> Response {
    // Validated once in Action::validate. Re-checked here because this is the root binary
    // and it trusts nothing, not even its own protocol crate.
    if let Err(reason) = validate_snap_name(&name) {
        crate::audit(&format!("REFUSED {name:?}: {reason}"));
        return Response::Rejected { reason };
    }

    let installed = match read_installed_snap_names() {
        Ok(set) => set,
        Err(reason) => {
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !installed.contains(&name) {
        let reason = format!("{name} is not an installed snap: nothing to remove");
        crate::audit(&format!("REFUSED {name}: not installed"));
        return Response::Rejected { reason };
    }

    crate::audit(&format!("REMOVING snap {name}"));

    // No shell, no command string: a fixed binary and a name proved above to match snapd's
    // charset and to be currently installed.
    let output = std::process::Command::new(SNAP_BINARY)
        .arg("remove")
        .arg(&name)
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {SNAP_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.is_empty() {
            format!("snap remove exited with status {}", output.status)
        } else {
            format!("snap remove failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("REMOVED snap {name}"));

    Response::Ok {
        result: ActionResult::SnapUninstalled { name },
    }
}

/// Every snap name `snap list --all` currently knows about, active revision or not.
///
/// Reimplemented here rather than depending on `cleanux-snap`, for the same reason
/// [`read_disabled_snap_selectors`] is: everything linked into this binary runs as root, so
/// it stays as small as it can be. `--all` is deliberate: removing a snap by name removes
/// every revision snapd kept for it, so the guard has to agree the name exists at all, not
/// merely that its currently-active revision does.
fn read_installed_snap_names() -> Result<std::collections::BTreeSet<String>, String> {
    let output = std::process::Command::new(SNAP_BINARY)
        .arg("list")
        .arg("--all")
        .arg("--color=never")
        .arg("--unicode=never")
        .output()
        .map_err(|e| format!("cannot run {SNAP_BINARY}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("snap list failed: {}", stderr.trim()));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_installed_snap_names(&text))
}

/// The pure half of [`read_installed_snap_names`], so the guard's parsing is testable
/// without a snapd on the machine running the tests.
pub(crate) fn parse_installed_snap_names(text: &str) -> std::collections::BTreeSet<String> {
    let mut names = std::collections::BTreeSet::new();

    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        // Name, Version, Rev, Tracking, Publisher, Notes — but Publisher is empty for a
        // sideloaded snap, so this only ever indexes from the front, unlike the Notes read
        // in parse_disabled_snap_selectors.
        if fields.len() < 5 || fields[0] == "Name" {
            continue;
        }
        names.insert(fields[0].to_string());
    }

    names
}

/// Removes Flatpak runtimes in the system installation that no application still needs.
///
/// # Why this action takes no arguments, and what replaces them
///
/// There is no caller input here, so unlike every other action there is nothing to
/// validate — which also means the usual guard ("prove the caller's claim against reality")
/// has nothing to attach to. What is removed is whatever flatpak decides is unused at the
/// moment it runs.
///
/// Accountability comes from the sequence instead: the helper enumerates the unused set and
/// writes every ref to the audit trail **before** removing anything, and refuses to proceed
/// at all if that enumeration fails. Without this the journal would only ever record
/// "cleaned", which is not a record of anything. It also means a divergence between what
/// the user previewed and what was removed is visible afterwards rather than invisible.
pub(crate) fn clean_system_flatpak() -> Response {
    let refs = match enumerate_unused_system_flatpaks() {
        Ok(refs) => refs,
        Err(reason) => {
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if refs.is_empty() {
        crate::audit("NOTHING unused in the system flatpak installation");
        return Response::Ok {
            result: ActionResult::FlatpakCleaned {
                removed: Vec::new(),
            },
        };
    }

    for reference in &refs {
        crate::audit(&format!("REMOVING flatpak {reference}"));
    }

    let output = package_command(FLATPAK_BINARY)
        .args([
            "uninstall",
            "--unused",
            "--system",
            "--noninteractive",
            "-y",
        ])
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {FLATPAK_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    // What went, in flatpak's words. The list above is what was going to. Flatpak names each one
    // as it starts on it, so after a failure the last may still be there.
    let removed = parse_flatpak_step_refs(&String::from_utf8_lossy(&output.stdout), "Uninstalling");

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let mut reason = if detail.is_empty() {
            format!("flatpak exited with status {}", output.status)
        } else {
            format!("flatpak failed: {detail}")
        };
        if !removed.is_empty() {
            reason.push_str(&format!(
                "\nBefore that it had started to remove: {}",
                removed.join(", ")
            ));
        }
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    for reference in &removed {
        crate::audit(&format!("REMOVED flatpak {reference}"));
    }
    crate::audit(&format!("REMOVED {} flatpak ref(s)", removed.len()));

    Response::Ok {
        result: ActionResult::FlatpakCleaned { removed },
    }
}

/// Asks flatpak which system refs are unused, without removing them.
///
/// Runs `flatpak uninstall --unused --system` with stdin closed: flatpak prints the
/// transaction table it is about to perform, then finds no answer at its confirmation
/// prompt and aborts, changing nothing.
fn enumerate_unused_system_flatpaks() -> Result<Vec<String>, String> {
    let output = package_command(FLATPAK_BINARY)
        .args(["uninstall", "--unused", "--system"])
        .stdin(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("cannot run {FLATPAK_BINARY}: {e}"))?;

    // Only stdout is parsed, so a diagnostic on stderr can never be mistaken for a ref.
    read_unused_flatpaks(
        output.status.success(),
        &String::from_utf8_lossy(&output.stdout),
        &String::from_utf8_lossy(&output.stderr),
    )
}

/// The refs in flatpak's answer. With something to remove the status is non-zero, because the
/// prompt was declined by EOF; without, it is zero. A non-zero status and no table is a failure.
fn read_unused_flatpaks(success: bool, stdout: &str, stderr: &str) -> Result<Vec<String>, String> {
    let refs = parse_flatpak_transaction_refs(stdout);
    if refs.is_empty() && !success {
        return Err(format!(
            "flatpak could not say what is unused: nothing was removed. {}",
            stderr.trim()
        ));
    }
    Ok(refs)
}

/// Extracts the ref column from a flatpak transaction table.
///
/// The rows flatpak prints look like ` 1. [-] org.freedesktop.Sdk  25.08  r` in a terminal; read
/// through a pipe, as here, the `[-]` is blank and the final `r`, removal, is required. Only a row
/// that begins with an index and carries a plausible reverse-DNS id counts, so a header,
/// a blank line or the confirmation prompt itself cannot become a phantom ref in the audit
/// trail. Kept minimal and local for the same reason as the other parsers here.
fn parse_flatpak_transaction_refs(text: &str) -> Vec<String> {
    let mut refs = Vec::new();

    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        let Some(index) = fields.first().and_then(|f| f.strip_suffix('.')) else {
            continue;
        };
        if index.is_empty() || !index.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let columns = match fields.get(1) {
            Some(marker) if marker.starts_with('[') => &fields[2..],
            _ if fields.last() == Some(&"r") => &fields[1..],
            _ => continue,
        };

        // Reverse-DNS, and nothing that could be a word of prose.
        let Some(id) = columns
            .first()
            .filter(|id| validate_flatpak_app_id(id).is_ok())
        else {
            continue;
        };

        if columns.len() >= 3 {
            refs.push(format!("{id}/{}", columns[1]));
        } else {
            refs.push((*id).to_string());
        }
    }

    refs
}

/// Extracts what `flatpak … --noninteractive` says it did. It prints no table, only a line for
/// each step, beginning with `verb`: `Updating app/org.example.App/x86_64/stable`.
fn parse_flatpak_step_refs(text: &str, verb: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| line.trim().strip_prefix(verb)?.strip_prefix(' '))
        .filter_map(|reference| {
            let parts: Vec<&str> = reference.split('/').collect();
            match parts[..] {
                ["app" | "runtime", id, _, branch] if validate_flatpak_app_id(id).is_ok() => {
                    Some(format!("{id}/{branch}"))
                }
                _ => None,
            }
        })
        .collect()
}

/// Uninstalls one application from the **system** Flatpak installation —
/// `flatpak uninstall --system <app_id>`.
///
/// The guard is the same shape as [`remove_snap`]'s: a fresh listing of the system
/// installation is read immediately before acting, and an id not currently installed there
/// is refused rather than handed to `flatpak` to fail on its own.
pub(crate) fn uninstall_system_flatpak(app_id: String) -> Response {
    // Validated once in Action::validate. Re-checked here because this is the root binary
    // and it trusts nothing, not even its own protocol crate.
    if let Err(reason) = validate_flatpak_app_id(&app_id) {
        crate::audit(&format!("REFUSED {app_id:?}: {reason}"));
        return Response::Rejected { reason };
    }

    let installed = match read_installed_system_flatpak_ids() {
        Ok(set) => set,
        Err(reason) => {
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !installed.contains(&app_id) {
        let reason = format!(
            "{app_id} is not installed in the system Flatpak installation: nothing to \
             uninstall"
        );
        crate::audit(&format!("REFUSED {app_id}: not installed"));
        return Response::Rejected { reason };
    }

    crate::audit(&format!("UNINSTALLING flatpak {app_id}"));

    let output = package_command(FLATPAK_BINARY)
        .args(["uninstall", "--system", "--noninteractive", "-y"])
        .arg(&app_id)
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {FLATPAK_BINARY}: {e}");
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.is_empty() {
            format!("flatpak exited with status {}", output.status)
        } else {
            format!("flatpak failed: {detail}")
        };
        crate::audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("UNINSTALLED flatpak {app_id}"));

    Response::Ok {
        result: ActionResult::SystemFlatpakUninstalled { app_id },
    }
}

/// Every application id `flatpak list --app --system` currently knows about.
///
/// Reimplemented here rather than depending on `cleanux-flatpak`, for the same reason
/// [`read_installed_snap_names`] is, and consistent with [`clean_system_flatpak`] and
/// [`update_system_flatpak`] just above, which already drive `flatpak` directly rather than
/// through the crate the unprivileged app's own scan uses.
fn read_installed_system_flatpak_ids() -> Result<std::collections::BTreeSet<String>, String> {
    let output = package_command(FLATPAK_BINARY)
        .args(["list", "--app", "--system", "--columns=application"])
        .output()
        .map_err(|e| format!("cannot run {FLATPAK_BINARY}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("flatpak list failed: {}", stderr.trim()));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_installed_flatpak_ids(&text))
}

/// The pure half of [`read_installed_system_flatpak_ids`], so the guard's parsing is
/// testable without a flatpak installation on the machine running the tests. One id per
/// line, `--columns=application` on its own having no header row to skip.
pub(crate) fn parse_installed_flatpak_ids(text: &str) -> std::collections::BTreeSet<String> {
    text.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
        .collect()
}
