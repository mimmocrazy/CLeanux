//! Starting/stopping `docker.service` — a thin, fixed-unit wrapper around the systemd
//! machinery in [`crate::actions::systemd`], not a general unit toggle.

use cleanux_protocol::{ActionResult, Response, SYSTEMCTL_BINARY};

use super::systemd::read_unit_properties;

#[cfg(test)]
#[path = "../../../../tests/phase-37/helper_docker_service_guard.rs"]
mod helper_docker_service_guard;

/// The only unit [`cleanux_protocol::Action::SetDockerServiceActive`] can ever name — a
/// literal, never a value read from the request. See that variant's doc comment for why this
/// action carries no unit name field at all.
const DOCKER_SERVICE_UNIT: &str = "docker.service";

/// Starts or stops `docker.service`, right now. See `Action::SetDockerServiceActive`.
///
/// Deliberately smaller than [`crate::actions::systemd::set_system_unit_enabled`]: there is
/// no caller-supplied unit name to validate, no alias to resolve, and no
/// `PROTECTED_UNITS`/`FragmentPath` check — `DOCKER_SERVICE_UNIT` is the only string that
/// reaches `systemctl`, ever. The one thing still worth asking systemd first is whether it
/// has heard of the unit at all: `start`/`stop` on a name systemd does not recognise fails
/// with a generic systemd error, and "Docker does not appear to be installed" is a clearer
/// thing to say than repeating that.
pub(crate) fn set_docker_service_active(active: bool) -> Response {
    let properties = match read_unit_properties(DOCKER_SERVICE_UNIT) {
        Ok(properties) => properties,
        Err(reason) => {
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    if let Some(reason) = docker_not_installed_refusal(&properties) {
        crate::audit(&format!("REFUSED {DOCKER_SERVICE_UNIT}: not found"));
        return Response::Rejected { reason };
    }

    let verb = if active { "start" } else { "stop" };
    crate::audit(&format!("{} {DOCKER_SERVICE_UNIT}", verb.to_uppercase()));

    // No shell, no command string: a fixed binary, a fixed unit name, and one fixed verb.
    let output = std::process::Command::new(SYSTEMCTL_BINARY)
        .arg(verb)
        .arg(DOCKER_SERVICE_UNIT)
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {SYSTEMCTL_BINARY}: {e}");
            crate::audit(&format!("FAILED {DOCKER_SERVICE_UNIT}: {reason}"));
            return Response::Failed { reason };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        let reason = if detail.is_empty() {
            format!("systemctl {verb} exited with status {}", output.status)
        } else {
            format!("systemctl {verb} failed: {detail}")
        };
        crate::audit(&format!("FAILED {DOCKER_SERVICE_UNIT}: {reason}"));
        return Response::Failed { reason };
    }

    let outcome_verb = if active { "STARTED" } else { "STOPPED" };
    crate::audit(&format!("{outcome_verb} {DOCKER_SERVICE_UNIT}"));

    Response::Ok {
        result: ActionResult::DockerServiceActiveChanged {
            active,
            note: docker_service_note(active, &properties),
        },
    }
}

/// Why `docker.service` cannot be started or stopped at all: systemd has never heard of it.
///
/// Pure and fixture-testable on purpose, mirroring
/// [`crate::actions::systemd`]'s `describe_state_refusal` — the caller still has to fetch
/// `properties` itself (a real `systemctl show`), but deciding what a given `LoadState` means
/// never has to touch the real system to be tested.
fn docker_not_installed_refusal(
    properties: &std::collections::BTreeMap<String, String>,
) -> Option<String> {
    let load_state = properties
        .get("LoadState")
        .map(String::as_str)
        .unwrap_or_default();
    if load_state != "not-found" {
        return None;
    }
    Some(format!(
        "systemd has no {DOCKER_SERVICE_UNIT} unit — Docker does not appear to be installed on \
         this machine."
    ))
}

/// The sentence `systemctl stop` does not say: something else may bring the daemon back up
/// regardless of what was just asked for. Mirrors `systemd::enablement_note`'s `TriggeredBy`
/// check — on Ubuntu/Debian, `docker.socket` is enabled by default and starts `docker.service`
/// on first connection, so stopping the service alone does not stop that from happening again.
fn docker_service_note(
    active: bool,
    properties: &std::collections::BTreeMap<String, String>,
) -> Option<String> {
    if active {
        return None;
    }

    let triggers = properties
        .get("TriggeredBy")
        .map(|value| value.trim())
        .unwrap_or_default();

    if triggers.is_empty() {
        return None;
    }

    Some(format!(
        "{DOCKER_SERVICE_UNIT} was stopped, but {triggers} still activates it on demand — the \
         next thing that talks to the Docker socket may start it again."
    ))
}
