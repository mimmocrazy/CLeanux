//! Talking to the privileged helper through polkit.
//!
//! The app never runs a shell and never builds a command line from user data. It writes a
//! typed request to the helper's stdin and reads a typed response back; `pkexec` itself is
//! resolved by absolute path, never through `$PATH`, and is invoked with a fixed helper
//! executable path and no other arguments.
//!
//! Every privileged action goes through [`call_helper`]. The functions below differ only in
//! which [`Action`] they send and how they phrase success, which is exactly as much as they
//! should differ: the pkexec round trip is the part that must be identical everywhere, and
//! having one copy of it is what makes that true rather than merely intended.

use cleanux_command::system_command;
use std::fmt::Write as _;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Child, Stdio};

use cleanux_protocol::{Action, ActionResult, Request, Response, Signal, MAX_DELETE_PATHS};

use crate::helper_version;

/// Where `pkexec` itself lives.
///
/// Resolved by absolute path rather than by bare name: looking `pkexec` up on `$PATH` would
/// mean a local attacker with write access somewhere earlier in it could poison the lookup to
/// run something else with the authentication prompt this app is about to raise.
/// `/usr/bin/pkexec` is where polkit installs it on Debian and every distribution downstream of
/// it — the only base this app targets.
const PKEXEC_BINARY: &str = "/usr/bin/pkexec";

/// Where the packages, and the installer on an ordinary system, put the helper.
const PACKAGED_HELPER: &str = "/usr/libexec/cleanux/cleanux-helper";

/// Where the installer puts it on an image-based system, whose `/usr` is read-only. Both are
/// written in a polkit policy, and only root can write to either.
const LOCAL_HELPER: &str = "/usr/local/libexec/cleanux/cleanux-helper";

/// The helper of this machine. Asked at every use: it can be installed while the app is open.
pub fn installed_path() -> &'static str {
    choose_path(|path| std::path::Path::new(path).exists())
}

/// The packaged one wins when both are there, because the system's updates keep it current. When
/// neither is, the message that says so names the usual place.
fn choose_path(exists: impl Fn(&str) -> bool) -> &'static str {
    if !exists(PACKAGED_HELPER) && exists(LOCAL_HELPER) {
        LOCAL_HELPER
    } else {
        PACKAGED_HELPER
    }
}

/// Starts `helper_path` through `pkexec`, ready to be sent one request.
///
/// Note what is *not* here: no shell, no arguments assembled from data. pkexec itself is resolved
/// by absolute path rather than `$PATH`, and receives one fixed helper path; everything variable
/// travels on stdin as JSON the helper parses into a closed enum.
///
/// stderr is left alone on purpose. The helper writes its audit trail there, one line for the
/// action and one for the outcome, and an app opened from the menu has its stderr collected by the
/// journal. Capturing it here would be the end of that trail: `pkexec` records who ran the helper,
/// and only the helper records what for.
fn start(pkexec: &str, helper_path: &str) -> std::io::Result<Child> {
    system_command(pkexec)
        .arg(helper_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
}

/// Sends one action to the helper via `pkexec` and returns its result.
///
/// `cancelled` completes the sentence "Authentication was cancelled; nothing was …" for the
/// case the user dismisses the polkit prompt — the one failure that is not a fault and
/// should not be phrased as one.
fn call_helper(helper_path: &str, action: Action, cancelled: &str) -> Result<ActionResult, String> {
    // The helper checks this again and is the one that counts. Checking here as well means
    // nobody types a password for a request that was always going to be refused.
    action.validate()?;

    // The same reason again: a helper from another release refuses everything, so say so before
    // the password dialog rather than after it.
    helper_version::check(helper_path)?;

    let payload = serde_json::to_string(&Request::new(action)).map_err(|e| e.to_string())?;

    let mut child =
        start(PKEXEC_BINARY, helper_path).map_err(|e| format!("could not run pkexec: {e}"))?;

    // The request is written from its own thread, and this side reads stdout while that
    // happens. Writing inline would couple two pipes: a request large enough to fill the
    // kernel's stdin buffer would block here, and if the helper had meanwhile filled its own
    // stdout buffer neither side could move. Today's helper drains stdin before it answers, so
    // the deadlock is not reachable — but that is a property of the other binary's ordering,
    // and this side should not depend on it.
    let mut stdin = child.stdin.take().ok_or("could not write to the helper")?;
    let writer = std::thread::spawn(move || stdin.write_all(payload.as_bytes()));

    let output = child
        .wait_with_output()
        .map_err(|e| format!("the helper did not return: {e}"))?;

    // A write failure is remembered rather than returned: if the helper refused the request
    // halfway through reading it, the pipe breaks *and* stdout carries the refusal, and the
    // refusal is the better thing to show. The write error only speaks when nothing readable
    // came back.
    let write_error = match writer.join() {
        Ok(Ok(())) => None,
        Ok(Err(e)) => Some(format!("could not send the request: {e}")),
        Err(_) => Some("could not send the request to the helper".to_string()),
    };

    let stdout = String::from_utf8_lossy(&output.stdout);
    read_answer(&stdout, output.status.code(), write_error, cancelled)
}

/// What the helper's answer, or the lack of one, means.
fn read_answer(
    stdout: &str,
    code: Option<i32>,
    write_error: Option<String>,
    cancelled: &str,
) -> Result<ActionResult, String> {
    let response: Response = serde_json::from_str(stdout.trim()).map_err(|_| {
        // An empty stdout with a non-zero status is the normal shape of a cancelled polkit
        // prompt, which is not an error worth alarming the user about.
        // Cancellation is checked before the write error, because cancelling the prompt is
        // itself what breaks the pipe: reporting "broken pipe" for a user who pressed Cancel
        // would name the symptom instead of what happened.
        // 126 and 127 are pkexec's own: the prompt was closed, or the answer was no.
        if matches!(code, Some(126 | 127)) {
            format!("Authentication was cancelled; nothing was {cancelled}")
        } else if let Some(reason) = write_error {
            reason
        } else if stdout.trim().is_empty() {
            "The helper stopped before it could answer. Some of the work may have been done: \
             refresh this list to see what changed"
                .to_string()
        } else {
            format!("the helper replied with something unreadable: {stdout}")
        }
    })?;

    match response {
        Response::Ok { result } => Ok(result),
        Response::Rejected { reason } => {
            Err(helper_version::explain(&reason).map_or(reason, str::to_string))
        }
        Response::Failed { reason } => Err(readable(&reason)),
    }
}

/// A failure short enough to read. The package managers answer with everything they printed:
/// dnf without a network adds two progress lines for each package. The helper's own record in
/// the journal keeps the whole text.
fn readable(reason: &str) -> String {
    const MOST_LINES: usize = 5;
    const MOST_CHARACTERS: usize = 240;
    const NO_NETWORK: [&str; 4] = [
        "Could not resolve host",
        "Temporary failure resolving",
        "Could not connect to server",
        "Network is unreachable",
    ];
    let mut lines: Vec<String> = Vec::new();
    for line in reason.lines().map(str::trim_end) {
        // Of the rows below a package only those of rpm say something new: a script that failed.
        let progress = line.contains("% |")
            || (line.starts_with(">>>") && !line.starts_with(">>> [RPM]"))
            || line.starts_with("----");
        let greeting = [
            "Updating and loading repositories:",
            "Repositories loaded.",
            "Total size of inbound packages",
            "After this operation,",
        ];
        // The first line starts with who failed: that part stays.
        let (who, said) = [" failed: ", " what to do: "]
            .iter()
            .filter(|_| lines.is_empty())
            .find_map(|end| line.find(end).map(|at| line.split_at(at + end.len())))
            .unwrap_or(("", line));
        let said = if progress || greeting.iter().any(|text| said.starts_with(text)) {
            ""
        } else {
            said
        };
        let mut kept = format!("{who}{said}");
        if kept.chars().count() > MOST_CHARACTERS {
            kept = kept.chars().take(MOST_CHARACTERS).collect::<String>() + "…";
        }
        if !kept.trim().is_empty() && !lines.contains(&kept) {
            lines.push(kept);
        }
    }
    if lines.len() > MOST_LINES {
        // What went wrong comes first with apt and last with dnf and pacman.
        let last = lines.split_off(lines.len() - 2);
        lines.truncate(MOST_LINES - 3);
        lines.push("…".to_string());
        lines.extend(last);
    }
    if NO_NETWORK.iter().any(|text| reason.contains(text)) {
        lines.insert(
            0,
            "The package servers could not be reached. Check the network connection.".to_string(),
        );
    }
    lines.join("\n")
}

/// Checks the helper is installed before a prompt is raised for nothing.
fn require_helper(helper_path: &str, consequence: &str) -> Result<(), String> {
    if std::path::Path::new(helper_path).exists() {
        return Ok(());
    }
    Err(format!(
        "the privileged helper is not installed at {helper_path}, so {consequence}"
    ))
}

/// Asks the helper to terminate a process the user does not own.
///
/// Triggers a polkit authentication prompt the first time in a session.
pub fn terminate_via_helper(
    helper_path: &str,
    pid: i32,
    start_time: u64,
    signal: Signal,
) -> Result<String, String> {
    require_helper(
        helper_path,
        "processes belonging to other users cannot be terminated",
    )?;

    let action = Action::TerminateProcess {
        pid,
        signal,
        start_time,
    };
    call_helper(helper_path, action, "terminated")?;

    Ok(format!("Signal sent to process {pid}"))
}

/// Asks the helper to name the processes holding the given sockets open.
///
/// Triggers a polkit authentication prompt, and is the only action in the app that asks for
/// elevation in order to *read*: `/proc/<pid>/fd` is denied for other users, so a third of
/// the listening sockets on a typical machine cannot be attributed without it. Nothing is
/// signalled, opened or written — the helper walks `/proc` and returns names.
pub fn identify_sockets_via_helper(
    helper_path: &str,
    inodes: Vec<u64>,
) -> Result<crate::network::Identification, String> {
    require_helper(
        helper_path,
        "sockets belonging to other users cannot be identified",
    )?;

    match call_helper(
        helper_path,
        Action::IdentifySockets { inodes },
        "identified",
    )? {
        ActionResult::SocketsIdentified {
            requested,
            holders,
            truncated,
        } => Ok(crate::network::Identification {
            requested,
            holders: holders
                .into_iter()
                .map(|holder| crate::network::IdentifiedHolder {
                    inode: holder.inode,
                    pid: holder.pid,
                    comm: holder.comm,
                    start_time: holder.start_time,
                })
                .collect(),
            truncated,
        }),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Deletes `paths` in as many requests as the protocol's ceiling per request calls for.
///
/// A machine that has never emptied its package cache holds more files than one request may
/// name, and the ceiling exists to bound what the root process accepts at once, not to bound
/// what a user may clean. Only the first request raises the password prompt: polkit keeps the
/// authorization for this process.
///
/// `send` receives one batch and the word that completes "nothing was …" if the prompt is
/// cancelled. When a later batch fails, the error says how much was already deleted: those files
/// are gone, and a bare reason would read as if nothing had happened.
fn delete_in_batches(
    paths: &[PathBuf],
    mut send: impl FnMut(Vec<PathBuf>, &str) -> Result<ActionResult, String>,
) -> Result<String, String> {
    let mut deleted = 0;
    let mut freed = 0;

    for (index, batch) in paths.chunks(MAX_DELETE_PATHS).enumerate() {
        let cancelled = if index == 0 {
            "deleted"
        } else {
            "deleted after that"
        };
        let outcome = match send(batch.to_vec(), cancelled) {
            Ok(ActionResult::Deleted { count, bytes_freed }) => {
                deleted += count;
                freed += bytes_freed;
                continue;
            }
            Ok(_) => "the helper returned an unexpected result".to_string(),
            Err(reason) => reason,
        };
        return Err(if index == 0 {
            outcome
        } else {
            format!("stopped after {deleted} file(s), freeing {freed} bytes. {outcome}")
        });
    }

    Ok(format!("Deleted {deleted} file(s), freeing {freed} bytes"))
}

/// Asks the helper to delete cached package files from apt's archive directory.
///
/// Triggers a polkit authentication prompt the first time in a session: the directory is
/// root-owned, so unlike cache or Trash this cannot be deleted directly by the app.
pub fn delete_apt_archives_via_helper(
    helper_path: &str,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    require_helper(helper_path, "apt's archive cache cannot be cleared")?;

    delete_in_batches(&paths, |paths, cancelled| {
        call_helper(helper_path, Action::DeleteAptArchives { paths }, cancelled)
    })
}

/// Asks the helper to purge packages dpkg is still holding in `config-files` state.
///
/// Triggers a polkit authentication prompt: rewriting dpkg's database and running each
/// package's `postrm` script are root operations by nature. The app never runs `dpkg`
/// itself — it sends a list of validated selectors and reads back what was purged.
pub fn purge_packages_via_helper(
    helper_path: &str,
    selectors: Vec<String>,
) -> Result<String, String> {
    require_helper(helper_path, "packages cannot be purged")?;

    let result = call_helper(helper_path, Action::PurgePackages { selectors }, "purged")?;

    match result {
        ActionResult::Purged { purged } => Ok(format!(
            "Purged {}: {}",
            if purged.len() == 1 {
                "1 package".to_string()
            } else {
                format!("{} packages", purged.len())
            },
            purged.join(", ")
        )),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to remove snap revisions that are installed but no longer active.
///
/// Triggers a polkit authentication prompt. The helper does not take this list on trust: it
/// re-runs `snap list --all` and refuses the whole request unless every revision is
/// currently marked disabled, so the running version can never be removed.
///
/// `snap remove` acts on one snap per invocation, so partial success is possible and is
/// reported as such rather than rounded up to "done".
pub fn remove_snap_revisions_via_helper(
    helper_path: &str,
    revisions: Vec<String>,
) -> Result<String, String> {
    require_helper(helper_path, "snap revisions cannot be removed")?;

    let result = call_helper(
        helper_path,
        Action::RemoveSnapRevisions { revisions },
        "removed",
    )?;

    match result {
        ActionResult::SnapRevisionsRemoved { removed, failed } => {
            let mut message = format!(
                "Removed {}: {}",
                if removed.len() == 1 {
                    "1 revision".to_string()
                } else {
                    format!("{} revisions", removed.len())
                },
                removed.join(", ")
            );
            if !failed.is_empty() {
                // Said plainly, and never omitted: a partial result the user is not told
                // about is the same as a false one.
                let _ = write!(
                    message,
                    ". snap refused {}: {}",
                    if failed.len() == 1 {
                        "1 revision".to_string()
                    } else {
                        format!("{} revisions", failed.len())
                    },
                    failed.join(", ")
                );
            }
            Ok(message)
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to remove unused runtimes from the **system** Flatpak installation.
///
/// Triggers a polkit authentication prompt. The user installation never comes here: it
/// belongs to the user and is cleaned directly, unprivileged.
pub fn clean_system_flatpak_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(
        helper_path,
        "the system Flatpak installation cannot be cleaned",
    )?;

    let result = call_helper(helper_path, Action::CleanSystemFlatpak, "removed")?;

    match result {
        ActionResult::FlatpakCleaned { removed } if removed.is_empty() => {
            Ok("Nothing unused was left in the system installation".to_string())
        }
        ActionResult::FlatpakCleaned { removed } => Ok(format!(
            "Removed {}: {}",
            if removed.len() == 1 {
                "1 runtime".to_string()
            } else {
                format!("{} runtimes", removed.len())
            },
            removed.join(", ")
        )),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to enable or disable a **system** systemd unit.
///
/// Triggers a polkit authentication prompt. User units never come here: `systemctl --user`
/// needs no privilege, so the app runs it directly.
///
/// The helper's `note` is passed through rather than replaced with a tidier sentence. It is
/// the only place the user is told that nothing was started or stopped, and that a socket
/// may still activate the unit anyway — the two things about this operation most likely to
/// be misunderstood.
pub fn set_system_unit_enabled_via_helper(
    helper_path: &str,
    unit: &str,
    enabled: bool,
) -> Result<String, String> {
    require_helper(helper_path, "system units cannot be changed")?;

    let action = Action::SetSystemUnitEnabled {
        unit: unit.to_string(),
        enabled,
    };
    let cancelled = if enabled { "enabled" } else { "disabled" };

    match call_helper(helper_path, action, cancelled)? {
        ActionResult::UnitEnablementChanged {
            unit,
            enabled,
            note,
        } => {
            let verb = if enabled { "Enabled" } else { "Disabled" };
            Ok(match note {
                Some(note) => format!("{verb} {unit}. {note}"),
                None => format!("{verb} {unit}"),
            })
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to start or stop `docker.service`, right now.
///
/// See [`Action::SetDockerServiceActive`] for why this is a separate, narrower action from
/// [`set_system_unit_enabled_via_helper`] rather than the same one with a `--now` flag: it
/// carries no unit name, so there is nothing here to validate before it ever reaches the
/// helper.
pub fn set_docker_service_active_via_helper(
    helper_path: &str,
    active: bool,
) -> Result<String, String> {
    require_helper(
        helper_path,
        if active {
            "Docker cannot be started"
        } else {
            "Docker cannot be stopped"
        },
    )?;

    let action = Action::SetDockerServiceActive { active };
    let cancelled = if active { "started" } else { "stopped" };

    match call_helper(helper_path, action, cancelled)? {
        ActionResult::DockerServiceActiveChanged { active, note } => {
            let verb = if active { "Started" } else { "Stopped" };
            Ok(match note {
                Some(note) => format!("{verb} Docker. {note}"),
                None => format!("{verb} Docker"),
            })
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to refresh apt's package index.
///
/// Triggers a polkit authentication prompt. Nothing is installed: this downloads lists and
/// nothing else, which is why it is offered separately from an upgrade instead of being run
/// silently before one.
///
/// A source apt could not reach is reported rather than swallowed. `apt-get update` exits 0
/// with a warning when one repository fails, so an app that only checked the status would
/// show a refreshed index that is still stale for whichever repository was down.
pub fn refresh_apt_index_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(helper_path, "the package index cannot be refreshed")?;

    match call_helper(helper_path, Action::RefreshAptIndex, "refreshed")? {
        ActionResult::AptIndexRefreshed { sources_failed } if sources_failed.is_empty() => {
            Ok("The package index is up to date".to_string())
        }
        ActionResult::AptIndexRefreshed { sources_failed } => Ok(format!(
            "The package index was refreshed, but {} source(s) could not be reached, so what \
             you see may be out of date for them:\n{}",
            sources_failed.len(),
            sources_failed.join("\n")
        )),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to drop the kernel's reclaimable page cache.
///
/// Triggers a polkit authentication prompt. The helper runs `sync()` before writing, so the
/// figures it reports are the true reclaimable maximum at that moment, not merely whatever
/// happened to already be clean.
pub fn drop_page_cache_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(helper_path, "the page cache cannot be cleared")?;

    match call_helper(helper_path, Action::DropPageCache, "cleared")? {
        ActionResult::PageCacheDropped {
            cached_before_kilobytes,
            cached_after_kilobytes,
        } => {
            let freed_kib = cached_before_kilobytes.saturating_sub(cached_after_kilobytes);
            Ok(format!(
                "Freed {} MB of page cache ({} MB \u{2192} {} MB)",
                freed_kib / 1024,
                cached_before_kilobytes / 1024,
                cached_after_kilobytes / 1024
            ))
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to upgrade packages — all of them, or the named ones.
///
/// Triggers a polkit authentication prompt, and blocks until apt has finished: this is the
/// one operation in the app that can legitimately take minutes.
///
/// The helper decides whether it will do this at all. Before installing anything it re-runs
/// the same command with `-s` and refuses the whole transaction if apt says it would remove
/// a package, so a refusal here can arrive after the prompt was answered — that is the guard
/// working, and its sentence is passed straight through.
pub fn upgrade_packages_via_helper(
    helper_path: &str,
    names: Option<Vec<String>>,
) -> Result<String, String> {
    require_helper(helper_path, "packages cannot be upgraded")?;

    let action = match names {
        None => Action::UpgradeAllPackages,
        Some(names) => Action::UpgradePackages { names },
    };

    match call_helper(helper_path, action, "upgraded")? {
        ActionResult::AptUpgraded {
            upgraded,
            config_files_kept,
            reboot_required,
        } => {
            let mut message = if upgraded.is_empty() {
                // The honest answer on a machine whose only pending updates are phased.
                "Nothing was upgraded: apt had nothing it was willing to install".to_string()
            } else {
                format!(
                    "Upgraded {}: {}",
                    if upgraded.len() == 1 {
                        "1 package".to_string()
                    } else {
                        format!("{} packages", upgraded.len())
                    },
                    upgraded.join(", ")
                )
            };

            if !config_files_kept.is_empty() {
                // dpkg says this once, in a wall of text nobody reads. Your edited config was
                // kept; the maintainer's version is on disk beside it, and here is where.
                let _ = write!(
                    message,
                    "\n\nYour edited configuration files were kept. The new versions were \
                     written beside them and are not in use:\n{}",
                    config_files_kept.join("\n")
                );
            }

            if reboot_required {
                message.push_str(
                    "\n\nThis upgrade is not finished until you restart the machine. Nothing \
                     was restarted for you.",
                );
            }

            Ok(message)
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to refresh the named snaps.
///
/// Triggers a polkit authentication prompt. `snap refresh` takes one snap per invocation, so
/// partial success is a real outcome and is reported as one, exactly as snap revision
/// removal is.
pub fn refresh_snaps_via_helper(helper_path: &str, names: Vec<String>) -> Result<String, String> {
    require_helper(helper_path, "snaps cannot be refreshed")?;

    match call_helper(helper_path, Action::RefreshSnaps { names }, "refreshed")? {
        ActionResult::SnapsRefreshed { refreshed, failed } => {
            let mut message = if refreshed.is_empty() {
                "No snap was refreshed".to_string()
            } else {
                format!(
                    "Refreshed {}: {}",
                    if refreshed.len() == 1 {
                        "1 snap".to_string()
                    } else {
                        format!("{} snaps", refreshed.len())
                    },
                    refreshed.join(", ")
                )
            };

            if !failed.is_empty() {
                let _ = write!(
                    message,
                    ". snap refused {}: {}",
                    if failed.len() == 1 {
                        "1 snap".to_string()
                    } else {
                        format!("{} snaps", failed.len())
                    },
                    failed.join(", ")
                );
            }

            Ok(message)
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

fn uninstalled_message(name: &str, others: usize) -> String {
    match others {
        0 => format!("Uninstalled {name}"),
        1 => format!("Uninstalled {name} and 1 other package"),
        _ => format!("Uninstalled {name} and {others} other packages"),
    }
}

/// Asks the helper to uninstall one apt package outright.
///
/// Triggers a polkit authentication prompt. The helper does not take this on trust: it
/// re-derives the package's current `Essential`/`Priority`/`Status` from a fresh
/// `dpkg-query` and refuses if it is essential, required/important, or not currently
/// installed — the same hard exclusion the scan itself already applies. Configuration files
/// are deliberately left behind; the existing Configs tab is the tool for that, as a
/// separate, explicit step.
pub fn uninstall_apt_package_via_helper(
    helper_path: &str,
    selector: String,
    confirmed_removals: Vec<String>,
) -> Result<String, String> {
    require_helper(helper_path, "the package cannot be uninstalled")?;

    // The helper goes ahead only if its own plan is this exact list, so the count is a fact.
    let others = confirmed_removals.len().saturating_sub(1);
    let result = call_helper(
        helper_path,
        Action::UninstallAptPackage {
            selector,
            confirmed_removals,
        },
        "uninstalled",
    )?;

    match result {
        ActionResult::AptPackageUninstalled { name } => Ok(uninstalled_message(&name, others)),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to remove a snap outright, along with its data.
///
/// Triggers a polkit authentication prompt. The helper re-confirms the name appears in a
/// fresh `snap list` before acting; it does not re-verify the snap is an ordinary "app" type
/// (rather than a base/kernel/gadget/os/`snapd` snap) itself, since snapd already refuses to
/// remove those outside its own dedicated admin flows — the backstop for the case the app's
/// own `type == "app"` filter was bypassed or its scan went stale.
pub fn remove_snap_via_helper(helper_path: &str, name: String) -> Result<String, String> {
    require_helper(helper_path, "the snap cannot be removed")?;

    let result = call_helper(helper_path, Action::RemoveSnap { name }, "removed")?;

    match result {
        ActionResult::SnapUninstalled { name } => Ok(format!("Uninstalled {name}")),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to uninstall one application from the **system** Flatpak installation.
///
/// Triggers a polkit authentication prompt. The user installation never comes here: it
/// belongs to the user and is uninstalled directly, unprivileged. The helper re-confirms the
/// app id appears in a fresh listing of the system installation before acting.
pub fn uninstall_system_flatpak_via_helper(
    helper_path: &str,
    app_id: String,
) -> Result<String, String> {
    require_helper(
        helper_path,
        "the application cannot be uninstalled from the system installation",
    )?;

    let result = call_helper(
        helper_path,
        Action::UninstallSystemFlatpak { app_id },
        "uninstalled",
    )?;

    match result {
        ActionResult::SystemFlatpakUninstalled { app_id } => Ok(format!("Uninstalled {app_id}")),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to update the **system** Flatpak installation.
///
/// Triggers a polkit authentication prompt. The user installation never comes here: it
/// belongs to the user and is updated directly, unprivileged.
pub fn update_system_flatpak_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(
        helper_path,
        "the system Flatpak installation cannot be updated",
    )?;

    match call_helper(helper_path, Action::UpdateSystemFlatpak, "updated")? {
        ActionResult::SystemFlatpakUpdated { refs } if refs.is_empty() => {
            Ok("The system Flatpak installation was already up to date".to_string())
        }
        ActionResult::SystemFlatpakUpdated { refs } => Ok(format!(
            "Updated {}: {}",
            if refs.len() == 1 {
                "1 app".to_string()
            } else {
                format!("{} apps", refs.len())
            },
            refs.join(", ")
        )),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to refresh dnf's repository metadata (`dnf makecache`).
///
/// Triggers a polkit authentication prompt.
pub fn refresh_dnf_index_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(helper_path, "dnf's repository metadata cannot be refreshed")?;

    match call_helper(helper_path, Action::RefreshDnfIndex, "refreshed")? {
        ActionResult::DnfIndexRefreshed { repos_failed } if repos_failed.is_empty() => {
            Ok("dnf's repository metadata was refreshed".to_string())
        }
        ActionResult::DnfIndexRefreshed { repos_failed } => Ok(format!(
            "dnf's repository metadata was refreshed, but {} could not be reached: {}",
            if repos_failed.len() == 1 {
                "1 repository".to_string()
            } else {
                format!("{} repositories", repos_failed.len())
            },
            repos_failed.join(", ")
        )),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Formats a [`ActionResult::DnfUpgraded`] result into the message shown to the user.
///
/// Shared by [`upgrade_dnf_all_via_helper`] and [`upgrade_dnf_selected_via_helper`]: both
/// dispatch a different [`Action`] but the response has one shape, and there is nothing
/// upgrade-target-specific left to say once dnf has answered.
fn format_dnf_upgraded(upgraded: Vec<String>, reboot_required: bool) -> String {
    let mut message = if upgraded.is_empty() {
        "Nothing was upgraded: dnf had nothing it was willing to install".to_string()
    } else {
        format!(
            "Upgraded {}: {}",
            if upgraded.len() == 1 {
                "1 package".to_string()
            } else {
                format!("{} packages", upgraded.len())
            },
            upgraded.join(", ")
        )
    };
    if reboot_required {
        message.push_str(
            "\n\nThis upgrade is not finished until you restart the machine. Nothing was restarted for you.",
        );
    }
    message
}

/// Asks the helper to upgrade every upgradable dnf package.
///
/// Triggers a polkit authentication prompt. The helper re-runs its own `--assumeno`
/// simulation immediately before acting; nothing computed here is trusted for that guard.
pub fn upgrade_dnf_all_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(helper_path, "packages cannot be upgraded")?;

    match call_helper(helper_path, Action::UpgradeAllDnfPackages, "upgraded")? {
        ActionResult::DnfUpgraded {
            upgraded,
            reboot_required,
        } => Ok(format_dnf_upgraded(upgraded, reboot_required)),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to upgrade specific dnf packages by name.
///
/// Triggers a polkit authentication prompt.
pub fn upgrade_dnf_selected_via_helper(
    helper_path: &str,
    names: Vec<String>,
) -> Result<String, String> {
    require_helper(helper_path, "packages cannot be upgraded")?;

    match call_helper(
        helper_path,
        Action::UpgradeDnfPackages { names },
        "upgraded",
    )? {
        ActionResult::DnfUpgraded {
            upgraded,
            reboot_required,
        } => Ok(format_dnf_upgraded(upgraded, reboot_required)),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to uninstall one rpm package.
///
/// Triggers a polkit authentication prompt.
pub fn uninstall_dnf_package_via_helper(
    helper_path: &str,
    selector: String,
    confirmed_removals: Vec<String>,
) -> Result<String, String> {
    require_helper(helper_path, "the package cannot be uninstalled")?;

    // The helper goes ahead only if its own plan is this exact list, so the count is a fact.
    let others = confirmed_removals.len().saturating_sub(1);
    let result = call_helper(
        helper_path,
        Action::UninstallDnfPackage {
            selector,
            confirmed_removals,
        },
        "uninstalled",
    )?;

    match result {
        ActionResult::DnfPackageUninstalled { name } => Ok(uninstalled_message(&name, others)),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to delete dnf's rpm package cache.
///
/// Triggers a polkit authentication prompt. `paths` must be exactly what a prior scan
/// showed the user — the helper re-confines every path to `DNF_CACHE_ROOT` regardless.
pub fn delete_dnf_cache_via_helper(
    helper_path: &str,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    require_helper(helper_path, "dnf's package cache cannot be cleared")?;

    delete_in_batches(&paths, |paths, cancelled| {
        call_helper(helper_path, Action::DeleteDnfCache { paths }, cancelled)
    })
}

/// Asks the helper to sync pacman's repository databases (`pacman -Sy`).
///
/// Triggers a polkit authentication prompt. Unlike [`refresh_dnf_index_via_helper`], there is
/// no per-repository failure list to fold in: `ActionResult::PacmanIndexRefreshed` carries no
/// fields, since a failed sync surfaces as an outright [`Action`] failure instead — see that
/// variant's own doc comment in `cleanux-protocol` for why.
pub fn refresh_pacman_index_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(
        helper_path,
        "pacman's repository databases cannot be refreshed",
    )?;

    match call_helper(helper_path, Action::RefreshPacmanIndex, "refreshed")? {
        ActionResult::PacmanIndexRefreshed => {
            Ok("pacman's repository databases were refreshed".to_string())
        }
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Formats an [`ActionResult::PacmanUpgraded`] result into the message shown to the user.
fn format_pacman_upgraded(upgraded: Vec<String>, reboot_required: bool) -> String {
    let mut message = if upgraded.is_empty() {
        "Nothing was upgraded: pacman had nothing it was willing to install".to_string()
    } else {
        format!(
            "Upgraded {}: {}",
            if upgraded.len() == 1 {
                "1 package".to_string()
            } else {
                format!("{} packages", upgraded.len())
            },
            upgraded.join(", ")
        )
    };
    if reboot_required {
        message.push_str(
            "\n\nThis upgrade is not finished until you restart the machine. Nothing was restarted for you.",
        );
    }
    message
}

/// Asks the helper to upgrade every upgradable pacman package (`pacman -Su`).
///
/// Triggers a polkit authentication prompt. The helper re-runs its own `--print` preview
/// immediately before acting; nothing computed here is trusted for that guard. No
/// `upgrade_pacman_selected_via_helper` exists — pacman has no
/// `UpgradePacmanPackages { names }` action, since upgrading a subset of packages against a
/// freshly-synced database is Arch's own documented "partial upgrade" hazard.
pub fn upgrade_pacman_all_via_helper(helper_path: &str) -> Result<String, String> {
    require_helper(helper_path, "packages cannot be upgraded")?;

    match call_helper(helper_path, Action::UpgradeAllPacmanPackages, "upgraded")? {
        ActionResult::PacmanUpgraded {
            upgraded,
            reboot_required,
        } => Ok(format_pacman_upgraded(upgraded, reboot_required)),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to uninstall one pacman package.
///
/// Triggers a polkit authentication prompt.
pub fn uninstall_pacman_package_via_helper(
    helper_path: &str,
    selector: String,
) -> Result<String, String> {
    require_helper(helper_path, "the package cannot be uninstalled")?;

    let result = call_helper(
        helper_path,
        Action::UninstallPacmanPackage { selector },
        "uninstalled",
    )?;
    match result {
        ActionResult::PacmanPackageUninstalled { name } => Ok(format!("Uninstalled {name}")),
        _ => Err("the helper returned an unexpected result".to_string()),
    }
}

/// Asks the helper to delete pacman's package cache.
///
/// Triggers a polkit authentication prompt. `paths` must be exactly what a prior scan
/// showed the user — the helper re-confines every path to `PACMAN_CACHE_ROOT` regardless.
pub fn delete_pacman_cache_via_helper(
    helper_path: &str,
    paths: Vec<PathBuf>,
) -> Result<String, String> {
    require_helper(helper_path, "pacman's package cache cannot be cleared")?;

    delete_in_batches(&paths, |paths, cancelled| {
        call_helper(helper_path, Action::DeletePacmanCache { paths }, cancelled)
    })
}

#[cfg(test)]
#[path = "../../tests/phase-62/helper_batches.rs"]
mod helper_batches;

#[cfg(test)]
#[path = "../../tests/phase-65/helper_version.rs"]
mod helper_version_tests;

#[cfg(test)]
#[path = "../../tests/phase-76/helper_path.rs"]
mod helper_path;

#[cfg(test)]
#[path = "../../tests/phase-67/helper_audit.rs"]
mod helper_audit;

#[cfg(test)]
#[path = "../../tests/phase-67/helper_answers.rs"]
mod helper_answers;
