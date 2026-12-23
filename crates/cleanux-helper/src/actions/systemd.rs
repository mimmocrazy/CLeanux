//! Enabling/disabling a systemd unit, and the unit-property machinery `docker.rs`'s
//! start/stop action reuses rather than re-implementing its own `systemctl show` call.

use cleanux_protocol::{
    is_protected_unit, protected_unit_refusal, validate_unit_name, ActionResult, Response,
    SYSTEMCTL_BINARY, UNIT_FILE_ROOTS,
};

#[cfg(test)]
#[path = "../../../../tests/phase-5/helper_unit_guard.rs"]
mod helper_unit_guard;

pub(crate) fn set_system_unit_enabled(unit: &str, enabled: bool) -> Response {
    // Guard 1.
    if let Err(reason) = validate_unit_name(unit) {
        crate::audit(&format!("REFUSED {unit:?}: {reason}"));
        return Response::Rejected { reason };
    }

    // Guard 2, first half: the name as asked for.
    if is_protected_unit(unit) {
        let reason = protected_unit_refusal(unit);
        crate::audit(&format!("REFUSED {unit}: protected unit"));
        return Response::Rejected { reason };
    }

    let properties = match read_unit_properties(unit) {
        Ok(properties) => properties,
        Err(reason) => {
            crate::audit(&format!("FAILED {reason}"));
            return Response::Failed { reason };
        }
    };

    let resolved = properties.get("Id").cloned().unwrap_or_default();
    if resolved.is_empty() {
        let reason = format!("systemd does not know a unit called {unit}");
        crate::audit(&format!("REFUSED {unit}: unknown unit"));
        return Response::Rejected { reason };
    }

    // Guard 2, second half: the name systemd resolved it to. This is what closes the alias
    // route, and it is the single most important line in this function.
    if is_protected_unit(&resolved) {
        let reason = format!(
            "{unit} is another name for {resolved}, which is protected. {}",
            protected_unit_refusal(&resolved)
        );
        crate::audit(&format!(
            "REFUSED {unit}: resolves to protected unit {resolved}"
        ));
        return Response::Rejected { reason };
    }

    // An alias that resolves somewhere unprotected is still not what the user reviewed.
    if resolved != unit {
        let reason = format!(
            "{unit} is another name for {resolved}; ask for {resolved} directly so that what \
             is confirmed and what is changed are the same unit"
        );
        crate::audit(&format!("REFUSED {unit}: is an alias for {resolved}"));
        return Response::Rejected { reason };
    }

    // Guard 3.
    let state = properties.get("UnitFileState").cloned().unwrap_or_default();
    let acceptable = if enabled { "disabled" } else { "enabled" };
    if state != acceptable {
        let reason = describe_state_refusal(unit, &state, enabled);
        crate::audit(&format!("REFUSED {unit}: state is {state:?}"));
        return Response::Rejected { reason };
    }

    // Guard 4.
    let fragment = properties.get("FragmentPath").cloned().unwrap_or_default();
    if !fragment_is_a_unit_file(&fragment) {
        let reason =
            format!("{unit} is backed by {fragment:?}, which is not in a systemd unit directory");
        crate::audit(&format!("REFUSED {unit}: fragment path {fragment:?}"));
        return Response::Rejected { reason };
    }

    let verb = if enabled { "enable" } else { "disable" };
    crate::audit(&format!("{} {unit}", verb.to_uppercase()));

    // No shell, no command string: a fixed binary and an argv array. Note what is absent —
    // `--now`, which would start or stop the unit as well as changing its enablement.
    let output = std::process::Command::new(SYSTEMCTL_BINARY)
        .arg(verb)
        .arg(unit)
        .output();

    let output = match output {
        Ok(output) => output,
        Err(e) => {
            let reason = format!("could not run {SYSTEMCTL_BINARY}: {e}");
            crate::audit(&format!("FAILED {unit}: {reason}"));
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
        crate::audit(&format!("FAILED {unit}: {reason}"));
        return Response::Failed { reason };
    }

    crate::audit(&format!("{}D {unit}", verb.to_uppercase()));

    Response::Ok {
        result: ActionResult::UnitEnablementChanged {
            unit: unit.to_string(),
            enabled,
            note: enablement_note(unit, enabled, &properties),
        },
    }
}

/// Whether a `FragmentPath` names a file in a directory systemd loads units from.
///
/// Each entry in [`UNIT_FILE_ROOTS`] ends in `/`, so a prefix match cannot be satisfied by a
/// sibling directory whose name merely begins the same way. `..` is refused outright rather
/// than normalised: a path that climbs out of a unit directory is not one systemd handed us,
/// and there is no legitimate reason to accept it.
fn fragment_is_a_unit_file(fragment: &str) -> bool {
    if fragment.is_empty() || fragment.contains("..") {
        return false;
    }
    UNIT_FILE_ROOTS
        .iter()
        .any(|root| fragment.starts_with(root))
}

/// Why a unit in this state cannot be changed, said in terms of what the state means.
///
/// systemd's vocabulary is not obvious, and "the operation failed" teaches the user nothing.
fn describe_state_refusal(unit: &str, state: &str, enabled: bool) -> String {
    let wanted = if enabled { "enable" } else { "disable" };

    match state {
        "static" => format!(
            "{unit} cannot be {wanted}d: it is a static unit, with no [Install] section. It \
             does not start on its own — something else pulls it in."
        ),
        "masked" | "masked-runtime" => format!(
            "{unit} is masked, which is a stronger block than disabled: systemd refuses to \
             start it by any route. Unmask it with 'sudo systemctl unmask {unit}' first."
        ),
        "generated" => format!(
            "{unit} was produced by a generator at boot rather than written to disk, so \
             there is no unit file to {wanted}."
        ),
        "alias" => format!("{unit} is an alias for another unit; change that one instead."),
        "indirect" => format!(
            "{unit} is enabled indirectly through one of its alternatives, so {wanted} here \
             would not do what it looks like."
        ),
        "enabled" | "enabled-runtime" => {
            format!("{unit} is already enabled.")
        }
        "disabled" => format!("{unit} is already disabled."),
        "" => format!("systemd reports no enablement state for {unit}."),
        other => format!("{unit} is in state {other:?}, which CLeanux will not change."),
    }
}

/// The sentence `systemctl` does not say, and the user needs.
///
/// Two facts, both of which routinely surprise people: the unit is still running, and
/// something else may start it again regardless of what was just changed.
fn enablement_note(
    unit: &str,
    enabled: bool,
    properties: &std::collections::BTreeMap<String, String>,
) -> Option<String> {
    if enabled {
        return Some(format!(
            "{unit} is enabled and will start at the next boot. Nothing was started now."
        ));
    }

    let triggers = properties
        .get("TriggeredBy")
        .map(|value| value.trim())
        .unwrap_or_default();

    if !triggers.is_empty() {
        return Some(format!(
            "{unit} will not start at boot, but {triggers} still activates it on demand, so \
             it can still run. Nothing was stopped now."
        ));
    }

    Some(format!(
        "{unit} will not start at the next boot. It was not stopped, so it keeps running \
         until then."
    ))
}

/// Asks systemd about one unit, in the helper rather than trusting the caller's account.
///
/// Reads the properties the guards need in a single call. Kept local for the same reason
/// [`crate::actions::packages::read_disabled_snap_selectors`] is: everything linked into this
/// binary runs as root. `pub(crate)` because [`crate::actions::docker::set_docker_service_active`]
/// reuses this for its own fixed unit rather than re-issuing its own `systemctl show`.
pub(crate) fn read_unit_properties(
    unit: &str,
) -> Result<std::collections::BTreeMap<String, String>, String> {
    let output = std::process::Command::new(SYSTEMCTL_BINARY)
        .arg("show")
        .arg("-p")
        .arg("Id,UnitFileState,FragmentPath,LoadState,TriggeredBy")
        .arg("--no-pager")
        .arg("--")
        .arg(unit)
        .output()
        .map_err(|e| format!("cannot run {SYSTEMCTL_BINARY}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("systemctl show failed: {}", stderr.trim()));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    Ok(parse_unit_properties(&text))
}

/// The pure half of [`read_unit_properties`], so the guards' parsing is testable without
/// systemd deciding the outcome.
///
/// `systemctl show` writes `Key=Value` per line, with an empty value where there is none. A
/// line with no `=` is skipped rather than guessed at, and a repeated key keeps the first
/// occurrence — a second `Id=` line in the output would otherwise be a way to have the guard
/// check one unit and the removal act on another.
fn parse_unit_properties(text: &str) -> std::collections::BTreeMap<String, String> {
    let mut properties = std::collections::BTreeMap::new();

    for line in text.lines() {
        let line = line.trim_end_matches('\r');
        if let Some((key, value)) = line.split_once('=') {
            properties
                .entry(key.to_string())
                .or_insert_with(|| value.to_string());
        }
    }

    properties
}
