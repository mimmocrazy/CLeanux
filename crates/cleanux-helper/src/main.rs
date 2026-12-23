//! The CLeanux privileged helper.
//!
//! Runs as root, invoked via `pkexec` by the unprivileged app. Reads **one** JSON request
//! from stdin, validates it, performs the matching action and writes a JSON response to
//! stdout. Then exits.
//!
//! # Non-negotiable rules
//!
//! 1. No shell. No `sh -c`, no command strings: actions are variants of a closed enum
//!    ([`cleanux_protocol::Action`]).
//! 2. No trust in the caller: every argument is validated here, even when the app already
//!    validated it on its side.
//! 3. Every invocation leaves an audit trail on stderr (collected by journald when the
//!    helper is launched through pkexec).
//! 4. Invalid input is rejected **before** anything is touched.

use std::io::{Read, Write};
use std::process::ExitCode;

use cleanux_protocol::{parse_request, Action, ActionResult, Request, Response, MAX_REQUEST_BYTES};

mod actions;

fn main() -> ExitCode {
    let response = run();

    // The response always goes to stdout, rejections included: the app must be able to
    // tell a structured refusal apart from a crashed helper.
    match serde_json::to_string(&response) {
        // Nobody left to read it is no reason to panic: the work is already done.
        Ok(json) => drop(writeln!(std::io::stdout(), "{json}")),
        Err(e) => {
            audit(&format!("could not serialise the response: {e}"));
            return ExitCode::from(cleanux_protocol::EXIT_FAILED as u8);
        }
    }

    ExitCode::from(response.exit_code() as u8)
}

fn run() -> Response {
    // `pkexec --keep-cwd` leaves the folder to the caller, and dnf reads a name that is also a
    // file there as a package to install. In `/` only root can put one.
    if let Err(e) = std::env::set_current_dir("/") {
        let reason = format!("could not leave the caller's folder: {e}");
        audit(&format!("FAILED {reason}"));
        return Response::Failed { reason };
    }

    let raw = match read_stdin_limited() {
        Ok(raw) => raw,
        Err(reason) => {
            audit(&format!("REJECTED stdin read: {reason}"));
            return Response::Rejected { reason };
        }
    };

    let request: Request = match parse_request(&raw) {
        Ok(request) => request,
        Err(reason) => {
            // We do not log the raw payload: it could be huge or carry untrusted data.
            // The reason for the refusal is enough for the audit trail.
            audit(&format!("REJECTED invalid request: {reason}"));
            return Response::Rejected { reason };
        }
    };

    audit(&format!("RUNNING action '{}'", request.action.name()));

    let response = execute(request.action);

    match &response {
        Response::Ok { .. } => audit("OUTCOME ok"),
        Response::Failed { reason } => audit(&format!("OUTCOME failed: {reason}")),
        Response::Rejected { reason } => audit(&format!("OUTCOME rejected: {reason}")),
    }

    response
}

/// Runs an already-validated action.
///
/// The `match` is exhaustive over the enum: adding a variant to
/// [`cleanux_protocol::Action`] without handling it here is a compile error, not a
/// security hole discovered at runtime. Each arm is a one-line dispatch into the
/// `actions::*` module that owns that domain — see `docs/phases/phase-43.md` for why the
/// helper is split this way.
fn execute(action: Action) -> Response {
    match action {
        Action::Ping { echo } => Response::Ok {
            result: ActionResult::Pong { echo },
        },

        Action::TerminateProcess {
            pid,
            signal,
            start_time,
        } => actions::processes::terminate(pid, signal, start_time),

        Action::DeleteAptArchives { paths } => actions::filesystem::delete_apt_archives(paths),

        Action::PurgePackages { selectors } => actions::packages::purge_packages(selectors),

        Action::UninstallAptPackage {
            selector,
            confirmed_removals,
        } => actions::apt::uninstall_apt_package(&selector, &confirmed_removals),

        Action::RemoveSnapRevisions { revisions } => {
            actions::packages::remove_snap_revisions(revisions)
        }

        Action::RemoveSnap { name } => actions::packages::remove_snap(name),

        Action::CleanSystemFlatpak => actions::packages::clean_system_flatpak(),

        Action::UninstallSystemFlatpak { app_id } => {
            actions::packages::uninstall_system_flatpak(app_id)
        }

        Action::SetSystemUnitEnabled { unit, enabled } => {
            actions::systemd::set_system_unit_enabled(&unit, enabled)
        }

        Action::SetDockerServiceActive { active } => {
            actions::docker::set_docker_service_active(active)
        }

        Action::RefreshAptIndex => actions::apt::refresh_apt_index(),

        Action::UpgradeAllPackages => actions::apt::upgrade_apt(None),

        Action::UpgradePackages { names } => actions::apt::upgrade_apt(Some(names)),

        Action::RefreshSnaps { names } => actions::packages::refresh_snaps(names),

        Action::UpdateSystemFlatpak => actions::packages::update_system_flatpak(),

        Action::IdentifySockets { inodes } => actions::network::identify_sockets(inodes),

        Action::DropPageCache => actions::filesystem::drop_page_cache(),

        Action::UninstallDnfPackage {
            selector,
            confirmed_removals,
        } => actions::dnf::uninstall_dnf_package(&selector, &confirmed_removals),

        Action::RefreshDnfIndex => actions::dnf::refresh_dnf_index(),

        Action::UpgradeAllDnfPackages => actions::dnf::upgrade_dnf(None),

        Action::UpgradeDnfPackages { names } => actions::dnf::upgrade_dnf(Some(names)),

        Action::DeleteDnfCache { paths } => actions::filesystem::delete_dnf_cache(paths),

        Action::UninstallPacmanPackage { selector } => {
            actions::pacman::uninstall_pacman_package(selector)
        }

        Action::RefreshPacmanIndex => actions::pacman::refresh_pacman_index(),

        Action::UpgradeAllPacmanPackages => actions::pacman::upgrade_pacman(),

        Action::DeletePacmanCache { paths } => actions::filesystem::delete_pacman_cache(paths),
    }
}

/// Reads stdin, stopping at [`MAX_REQUEST_BYTES`].
///
/// The helper runs as root: reading stdin without a bound would expose it to a caller who
/// holds the pipe open to exhaust its memory.
fn read_stdin_limited() -> Result<String, String> {
    let mut buffer = Vec::new();

    // One byte past the limit: if we reach it we know the input was oversized, instead of
    // silently truncating and then parsing mutilated JSON.
    std::io::stdin()
        .take((MAX_REQUEST_BYTES + 1) as u64)
        .read_to_end(&mut buffer)
        .map_err(|e| format!("failed to read stdin: {e}"))?;

    if buffer.len() > MAX_REQUEST_BYTES {
        return Err(format!("request too large: over {MAX_REQUEST_BYTES} bytes"));
    }

    String::from_utf8(buffer).map_err(|_| "request is not valid UTF-8".to_string())
}

/// Writes one audit line to stderr.
///
/// Under `pkexec` stderr lands in the journal, so every privileged action stays traceable.
/// We record who asked for what: `PKEXEC_UID` is set by pkexec and identifies the real
/// user behind the request, while the effective uid is 0.
pub(crate) fn audit(message: &str) {
    let caller_uid = std::env::var("PKEXEC_UID").unwrap_or_else(|_| "n/a".to_string());
    // SAFETY: getuid has no preconditions and cannot fail.
    let effective_uid = unsafe { libc::getuid() };
    let pid = std::process::id();

    // Not `eprintln!`, which panics when stderr is gone: a caller that closes it, or crashes,
    // must not stop an operation halfway through its list.
    let _ = writeln!(
        std::io::stderr(),
        "cleanux-helper[{pid}]: caller_uid={caller_uid} effective_uid={effective_uid} {message}"
    );
}
