//! The Docker tab's backend: commands, live streams, and the guards in front of deletion.
//!
//! Most of this is unprivileged. Access to the Docker socket is root-equivalent already —
//! anyone who can talk to it can start a container that mounts the host filesystem — so asking
//! polkit for anything on top of *that* would be theatre. What the tab does instead is *say*
//! what the `docker` group is, and refuse to grant it from a button.
//!
//! Starting or stopping `docker.service` itself (Phase 37) is a different, narrower kind of
//! privileged action, and does go through `cleanux-helper`: it is bounded, typed, reversible
//! with the same button, and audited — the shape `Action::SetSystemUnitEnabled` already
//! established as safe to gate behind `pkexec`, not the permanent root-equivalent grant the
//! paragraph above is about. See [`cleanux_protocol::Action::SetDockerServiceActive`] and
//! [`set_docker_service_active`].
//!
//! Two rules shape the destructive side, and both are enforced here rather than in the UI:
//!
//! 1. **Only what the last scan showed can be deleted.** Every id is looked up in the stored
//!    scan before a request is built, so a preview the user never saw cannot be acted on and a
//!    volume that appeared after the preview cannot be swept up by a stale click.
//! 2. **Item by item, never a prune.** `POST /volumes/prune` acts on whatever is dangling when
//!    it runs; deleting by name cannot remove something that was not on screen. The build cache
//!    is the sole exception the API forces, and it is labelled as such at the point of
//!    confirmation.

use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use cleanux_docker::containers::group_into_stacks;
use cleanux_docker::{
    Container, DockerClient, DockerError, EnvironmentReport, Flow, Reclaimable, Stack, StatsSample,
};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::blocking::try_blocking;
use crate::helper;

/// The most containers that may be streamed at once.
///
/// Every open stream is a cgroup read the daemon performs once a second. Following forty
/// containers because a list happened to be long is work nobody asked for, so the UI follows
/// what is on screen and this is the ceiling.
const MAX_LIVE_STREAMS: usize = 20;

/// How much history a log drawer fetches before the live tail starts.
const LOG_TAIL: u32 = 500;

/// Why the tab cannot show anything, in the caller's words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Availability {
    /// A daemon answered.
    Ready,
    /// No socket anywhere. The ordinary state of a machine without Docker, and not an error.
    NotInstalled,
    /// The socket is there and the kernel said no. One line fixes it, and the UI shows that
    /// line rather than running it.
    PermissionDenied,
    /// Installed, not running.
    NotRunning,
    /// Something else went wrong; the message is the daemon's or the kernel's.
    Error,
}

/// What the tab knows before it shows anything.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockerStatus {
    pub availability: Availability,
    pub socket: Option<String>,
    pub api_version: Option<String>,
    /// `false` when the daemon predates the fields the stats arithmetic needs.
    pub supported: bool,
    /// A sentence for the user, present whenever `availability` is not `Ready`.
    pub message: Option<String>,
    /// The command that would grant access — shown as text to copy, never run from here.
    pub fix_command: Option<String>,
}

/// The container listing, with what could not be read counted.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ContainerListing {
    pub stacks: Vec<Stack>,
    /// Entries the parser could not read. Shown, so a shorter list is never silently shorter.
    pub unreadable: usize,
}

/// A live sample, addressed to one container.
#[derive(Debug, Clone, Serialize)]
pub struct StatsEvent {
    pub id: String,
    #[serde(flatten)]
    pub sample: StatsSample,
}

/// A piece of container output, addressed to one container.
#[derive(Debug, Clone, Serialize)]
pub struct LogEvent {
    pub id: String,
    pub stream: cleanux_docker::LogStream,
    pub text: String,
}

/// A stream that has ended, and why — including the case where the daemon ended it for us.
#[derive(Debug, Clone, Serialize)]
pub struct StreamEnded {
    pub id: String,
    pub kind: &'static str,
    pub error: Option<String>,
}

/// What the tab remembers between commands.
#[derive(Default)]
pub struct DockerState {
    /// The scan the user is looking at. Deletion is checked against this, so a click can only
    /// ever remove something that was on screen when it was made.
    last_scan: Mutex<Option<Reclaimable>>,
    /// The stack preview the user is looking at. A stack action is checked against this, for
    /// the same reason `last_scan` guards deletion: the confirmation dialog is a promise about
    /// a specific, named set of containers, not about "whatever is in this stack right now".
    last_stack_preview: Mutex<Option<StackPreview>>,
    /// Stop flags for the live streams, keyed by `kind:id`.
    streams: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// The host's RAM, so a memory limit that is really just the machine can be labelled.
    host_memory: Mutex<Option<u64>>,
}

/// A stack preview, kept server-side so the confirm step can act on exactly what was shown.
///
/// Not sent back by the frontend: the same discipline as `last_scan` for volumes and images —
/// the caller names a project and a verb, and the server is the one holding what "that stack"
/// meant at preview time.
struct StackPreview {
    verb: &'static str,
    members: StackMembers,
}

impl DockerState {
    pub fn new() -> Self {
        Self::default()
    }
}

/// The client for whichever socket exists, or the reason there is none.
fn client() -> Result<DockerClient, DockerError> {
    match DockerClient::discover() {
        Some(client) => Ok(client),
        // Nothing to connect to. Reported through the same type as a real failure so the caller
        // has one path to handle, with `is_unavailable()` telling the two apart.
        None => Err(DockerError::Http(cleanux_docker::HttpError::SocketMissing(
            cleanux_docker::client::SYSTEM_SOCKET.to_string(),
        ))),
    }
}

/// `docker.service`'s `LoadState`, read without any privilege.
///
/// Reading a unit's properties needs no root — only *changing* one does — so this is a plain,
/// unprivileged `systemctl show`, unrelated to the polkit round trip
/// [`set_docker_service_active`] makes. It exists so [`explain`] can tell "Docker is not
/// installed" (systemd has never heard of `docker.service`) apart from "Docker is installed,
/// the daemon just is not running" (the unit exists; there is simply no socket file right now)
/// — both currently reach here as the same [`cleanux_docker::HttpError::SocketMissing`], and
/// only systemd knows which one it actually is.
///
/// `None` on any failure — no `systemctl` on this machine, or anything else that could not be
/// read — and the caller falls back to the pre-Phase-37 behaviour: [`Availability::NotInstalled`].
fn docker_service_load_state() -> Option<String> {
    let output = std::process::Command::new(cleanux_protocol::SYSTEMCTL_BINARY)
        .args([
            "show",
            "-p",
            "LoadState",
            "--no-pager",
            "--",
            "docker.service",
        ])
        .env("LC_ALL", "C")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8_lossy(&output.stdout)
        .trim()
        .strip_prefix("LoadState=")
        .map(str::to_string)
}

/// The sentence for a daemon systemd knows about but is not, right now, running.
const NOT_RUNNING_MESSAGE: &str = "Docker is installed but its daemon is not running.";

/// Tells "not installed" apart from "installed, just not running" for a `SocketMissing` error,
/// given `docker.service`'s `LoadState` — or the absence of an answer for one.
///
/// Pure and fixture-testable on purpose, mirroring `cleanux-helper`'s
/// `docker_not_installed_refusal`: the caller still has to read the real `LoadState` itself
/// ([`docker_service_load_state`], a live `systemctl show`), but deciding what a given answer
/// means never has to touch the real system to be tested. `None` — no systemd on this machine,
/// or the read failed for any reason — keeps the pre-Phase-37 answer rather than guessing that
/// a unit exists.
fn socket_missing_availability(load_state: Option<String>) -> (Availability, String) {
    match load_state.as_deref() {
        Some("not-found") | None => (
            Availability::NotInstalled,
            "No Docker socket on this machine.".to_string(),
        ),
        Some(_) => (Availability::NotRunning, NOT_RUNNING_MESSAGE.to_string()),
    }
}

/// Turns any failure into the sentence the user sees.
///
/// Thin wrapper around [`explain_with_load_state`]: this is the only caller that reads
/// `docker.service`'s real `LoadState` (via [`docker_service_load_state`]) rather than being
/// handed one — see that function's doc comment for why the split exists.
fn explain(error: &DockerError) -> DockerStatus {
    explain_with_load_state(error, docker_service_load_state)
}

/// The pure core of [`explain`]: given the error and a *way to ask* for `docker.service`'s
/// `LoadState`, decides what the tab shows.
///
/// `load_state` is a closure rather than an already-read `Option<String>` so the branches that
/// never need it — permission-denied, a daemon that answered but refused the ping — don't pay
/// for a `systemctl show` they have no use for; only the `SocketMissing` branch calls it. Taking
/// it as a parameter at all (instead of calling [`docker_service_load_state`] directly, the way
/// [`explain`] does) is what lets a test supply a fixed answer instead of depending on whatever
/// `docker.service` happens to be on the machine running the suite — see
/// `tests/phase-9/docker_guards.rs`'s `a_missing_socket_is_not_presented_as_a_failure`.
fn explain_with_load_state(
    error: &DockerError,
    load_state: impl FnOnce() -> Option<String>,
) -> DockerStatus {
    let (availability, message, fix) = if error.is_permission_denied() {
        (
            Availability::PermissionDenied,
            "Your user cannot open the Docker socket. Adding yourself to the `docker` group \
             grants access — note that this is equivalent to root on this machine, because a \
             container can mount the whole filesystem. Run it yourself if you want that:"
                .to_string(),
            Some("sudo usermod -aG docker $USER".to_string()),
        )
    } else if matches!(
        error,
        DockerError::Http(cleanux_docker::HttpError::SocketMissing(_))
    ) {
        // Both "not installed at all" and "installed, docker.socket just is not active" reach
        // the HTTP layer as the same SocketMissing — there is no socket file to connect to
        // either way. LoadState is the cheapest way to tell them apart.
        let (availability, message) = socket_missing_availability(load_state());
        (availability, message, None)
    } else if error.is_unavailable() {
        (
            Availability::NotRunning,
            NOT_RUNNING_MESSAGE.to_string(),
            None,
        )
    } else {
        (Availability::Error, error.to_string(), None)
    };

    DockerStatus {
        availability,
        socket: None,
        api_version: None,
        supported: true,
        message: Some(message),
        fix_command: fix,
    }
}

/// Whether a daemon is there, and what to say if not.
///
/// Async because it opens the Docker socket and waits for a `/_ping`. A daemon that is starting
/// up, or a socket that is present but unattended, answers slowly or not at all — and this is the
/// first call the tab makes. The `Result` wrapper is what Tauri requires of an async command
/// holding a borrowed argument; the error arm is unreachable in practice, since every failure
/// this command knows about is already a [`DockerStatus`].
#[tauri::command]
pub async fn docker_status(state: State<'_, Arc<DockerState>>) -> Result<DockerStatus, String> {
    let state = Arc::clone(&state);

    try_blocking(move || Ok(status(&state))).await
}

const HELPER_PATH: &str = "/usr/libexec/cleanux/cleanux-helper";

/// Starts or stops `docker.service`, through the privileged helper.
///
/// This is not the docker-group flow this file's own header comment describes, and is not
/// meant to read as a quiet exception to it: granting `docker` group membership is permanent,
/// root-equivalent access this app has never automated and still does not. Starting or
/// stopping the systemd unit itself is a different, narrower thing — bounded, reversible with
/// the same button, and audited by the helper like every other privileged action — so it is
/// gated by the ordinary polkit prompt rather than refused. See
/// [`cleanux_protocol::Action::SetDockerServiceActive`] for the full reasoning.
///
/// Triggers a polkit authentication prompt. Async because that prompt, and then `systemctl`
/// itself, both take real time to answer.
#[tauri::command]
pub async fn set_docker_service_active(active: bool) -> Result<String, String> {
    try_blocking(move || helper::set_docker_service_active_via_helper(HELPER_PATH, active)).await
}

/// The body of [`docker_status`], with the state as a parameter so it can run on a blocking
/// thread.
fn status(state: &DockerState) -> DockerStatus {
    let client = match client() {
        Ok(client) => client,
        Err(error) => return explain(&error),
    };
    let socket = client.socket_path().display().to_string();

    match client.ping() {
        Ok(ping) => {
            // Cached once: it is used only to recognise a memory limit that is really the size
            // of the machine, and it does not change while the app is open.
            if let Ok(mut host_memory) = state.host_memory.lock() {
                if host_memory.is_none() {
                    *host_memory = client.host_memory();
                }
            }
            DockerStatus {
                availability: Availability::Ready,
                socket: Some(socket),
                api_version: ping.api_version.clone(),
                supported: ping.supported,
                message: (!ping.supported).then(|| {
                    format!(
                        "This daemon speaks API {}, older than the {}.{} this tab needs to \
                         report CPU and memory correctly. Containers are listed; live figures \
                         are not shown.",
                        ping.api_version.as_deref().unwrap_or("?"),
                        cleanux_docker::client::MINIMUM_API_VERSION.0,
                        cleanux_docker::client::MINIMUM_API_VERSION.1
                    )
                }),
                fix_command: None,
            }
        }
        Err(error) => {
            let mut status = explain(&error);
            status.socket = Some(socket);
            status
        }
    }
}

/// Every container the daemon knows about, grouped into Compose stacks.
///
/// Async because it is a request to the daemon socket.
#[tauri::command]
pub async fn list_containers() -> Result<ContainerListing, String> {
    try_blocking(|| {
        let client = client().map_err(|error| error.to_string())?;
        let (containers, unreadable) = client.containers().map_err(|error| error.to_string())?;
        Ok(ContainerListing {
            stacks: group_into_stacks(containers),
            unreadable,
        })
    })
    .await
}

/// Async because the daemon starts the container before it answers.
#[tauri::command]
pub async fn start_container(id: String) -> Result<String, String> {
    try_blocking(move || {
        lifecycle(
            &id,
            "started",
            cleanux_docker::DockerClient::start_container,
        )
    })
    .await
}

/// Async because the daemon waits out the container's stop timeout before it answers — ten
/// seconds by default, and longer for anything that ignores SIGTERM.
#[tauri::command]
pub async fn stop_container(id: String) -> Result<String, String> {
    try_blocking(move || lifecycle(&id, "stopped", cleanux_docker::DockerClient::stop_container))
        .await
}

/// Async for both reasons above: a restart is a stop followed by a start.
#[tauri::command]
pub async fn restart_container(id: String) -> Result<String, String> {
    try_blocking(move || {
        lifecycle(
            &id,
            "restarted",
            cleanux_docker::DockerClient::restart_container,
        )
    })
    .await
}

fn lifecycle(
    id: &str,
    past_tense: &str,
    action: impl Fn(&DockerClient, &str) -> Result<(), DockerError>,
) -> Result<String, String> {
    let client = client().map_err(|error| error.to_string())?;
    action(&client, id).map_err(|error| error.to_string())?;
    Ok(format!("Container {} {past_tense}.", short(id)))
}

/// Deletes one container, on its own rather than through [`lifecycle`]: a removal has no
/// "already in that state" case the way a start or stop does, and its message names something
/// that no longer exists rather than something still there to describe.
///
/// The UI only offers this button for a container it has shown as `created`, `exited` or
/// `dead` — [`cleanux_docker::ContainerState::is_deletable`] is the same rule the row's Delete
/// button checks before it is even clickable, so a still-running container reaching here would
/// mean the frontend disagreed with its own gating, and the daemon's 409 is what surfaces that.
/// Async because it deletes: one request that removes the container's writable layer.
#[tauri::command]
pub async fn remove_container(id: String) -> Result<String, String> {
    try_blocking(move || {
        let client = client().map_err(|error| error.to_string())?;
        client
            .remove_container(&id)
            .map_err(|error| error.to_string())?;
        Ok(format!("Container {} removed.", short(&id)))
    })
    .await
}

/// What a stack-wide action would touch, resolved fresh from the daemon.
///
/// The UI asks for this before it shows a confirmation, so the dialog lists containers by name
/// rather than saying "the whole stack" and leaving the user to remember what is in it. The
/// confirm step acts on exactly this set — see [`StackPreview`] — so a container that joins the
/// project after this preview was taken is never touched without being shown first, and one
/// that disappears before confirm is reported as failed rather than quietly dropped.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StackMembers {
    pub project: Option<String>,
    /// Names in the order they will be acted on.
    pub names: Vec<String>,
    /// How many of them the action would actually change; the rest are already in that state.
    pub affected: usize,
}

/// The containers of one stack, newest first, as the listing orders them.
///
/// `project` is `Option` because "not part of a stack" is a real group in this UI, and its
/// members are exactly the containers Compose never labelled.
fn members(client: &DockerClient, project: Option<&str>) -> Result<Vec<Container>, String> {
    let (containers, _) = client.containers().map_err(|error| error.to_string())?;
    let matching: Vec<Container> = containers
        .into_iter()
        .filter(|container| container.project.as_deref() == project)
        .collect();

    if matching.is_empty() {
        return Err(match project {
            Some(project) => format!(
                "no containers are in the stack {project:?} any more — refresh to see what is \
                 actually running"
            ),
            None => "no containers outside a stack any more — refresh to see what is actually \
                     running"
                .to_string(),
        });
    }
    Ok(matching)
}

/// Whether an action would change this container, so the preview can count honestly.
fn would_change(container: &Container, action: &str) -> bool {
    let running = matches!(
        container.state,
        cleanux_docker::ContainerState::Running | cleanux_docker::ContainerState::Restarting
    );
    match action {
        "start" => !running,
        "stop" => running,
        // A restart acts on a running container and starts a stopped one, so it changes both.
        _ => true,
    }
}

/// Lists what a stack action would touch, without touching anything, and remembers it for the
/// confirm step.
///
/// Storing the preview server-side — rather than trusting whatever `stack_action` is sent — is
/// the same guard `remove_docker_items` uses for volumes and images: what the user approved is
/// this exact list of names, and the confirm step is not free to act on a different one just
/// because the daemon's idea of "this stack" changed in the meantime.
/// Async because resolving the members means listing every container on the daemon.
#[tauri::command]
pub async fn preview_stack_action(
    state: State<'_, Arc<DockerState>>,
    project: Option<String>,
    action: String,
) -> Result<StackMembers, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let (verb, _) = stack_verbs(&action)?;
        let client = client().map_err(|error| error.to_string())?;
        let containers = members(&client, project.as_deref())?;

        let result = StackMembers {
            project,
            affected: containers
                .iter()
                .filter(|container| would_change(container, verb))
                .count(),
            names: containers
                .into_iter()
                .map(|container| container.name)
                .collect(),
        };

        if let Ok(mut last) = state.last_stack_preview.lock() {
            *last = Some(StackPreview {
                verb,
                members: result.clone(),
            });
        }
        Ok(result)
    })
    .await
}

/// Starts, stops or restarts every container that was in the preview for this stack — and only
/// those. Never a container that joined the project afterwards.
///
/// Each container is a separate request — the API has no stack concept, because a stack is a
/// Compose label rather than a daemon object. One failing does not stop the rest: leaving half a
/// stack in an unknown state because the third container refused would be worse than finishing
/// and saying exactly which one failed. A container that was previewed but is gone by the time
/// this runs is reported the same way — as a named failure, never silently left out of the
/// count, so a partial run always shows up as partial.
/// Async because it is one request per container, each of them a start or a stop the daemon
/// completes before answering. A five-container stack of services that ignore SIGTERM is a
/// minute of waiting.
#[tauri::command]
pub async fn stack_action(
    state: State<'_, Arc<DockerState>>,
    project: Option<String>,
    action: String,
) -> Result<String, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let (verb, past) = stack_verbs(&action)?;

        let preview = state
            .last_stack_preview
            .lock()
            .ok()
            .and_then(|mut guard| guard.take())
            .ok_or_else(|| {
                "the preview for this stack is gone — preview again before confirming".to_string()
            })?;

        if preview.verb != verb || preview.members.project != project {
            return Err(
                "this confirmation no longer matches the preview it came from — preview again"
                    .to_string(),
            );
        }

        let client = client().map_err(|error| error.to_string())?;
        let (current, _) = client.containers().map_err(|error| error.to_string())?;
        let (found, mut failed) = resolve_preview(&preview.members.names, &current);

        let mut changed = 0usize;
        let mut skipped = 0usize;

        for container in found {
            if !would_change(container, verb) {
                skipped += 1;
                continue;
            }
            let result = match verb {
                "start" => client.start_container(&container.id),
                "stop" => client.stop_container(&container.id),
                _ => client.restart_container(&container.id),
            };
            match result {
                Ok(()) => changed += 1,
                Err(error) => failed.push(format!("{}: {error}", container.name)),
            }
        }

        stack_outcome(project.as_deref(), past, changed, skipped, &failed)
    })
    .await
}

/// Splits a preview's names into the containers that still exist — to be acted on — and a
/// failure message for each one that does not.
///
/// A name that was previewed but is gone by confirm time is not silently left out of the count:
/// it becomes a named failure here, the same way a container that refuses the action does, so
/// `stack_outcome` turns the whole result into an `Err` rather than reporting success over a
/// stack it only partly touched.
fn resolve_preview<'a>(
    names: &[String],
    current: &'a [Container],
) -> (Vec<&'a Container>, Vec<String>) {
    let mut found = Vec::new();
    let mut failed = Vec::new();
    for name in names {
        match current.iter().find(|container| &container.name == name) {
            Some(container) => found.push(container),
            None => failed.push(format!(
                "{name}: no longer exists — it was removed since the preview"
            )),
        }
    }
    (found, failed)
}

/// The action word and its past tense, or a refusal for anything else.
///
/// A closed set here rather than a string passed through to the daemon: the frontend sends this
/// value, and the backend does not take its word for what a stack action is.
fn stack_verbs(action: &str) -> Result<(&'static str, &'static str), String> {
    match action {
        "start" => Ok(("start", "started")),
        "stop" => Ok(("stop", "stopped")),
        "restart" => Ok(("restart", "restarted")),
        other => Err(format!("not a stack action: {other:?}")),
    }
}

/// What actually happened to a stack, said in full.
///
/// Separate from the loop that did it so the wording is testable without a daemon — and because
/// the rule it encodes is the important part: anything that failed turns the whole result into an
/// `Err`, carrying what *did* succeed inside it. A green notice over a stack where two of five
/// containers refused is the false reassurance this project exists not to give.
fn stack_outcome(
    project: Option<&str>,
    past: &str,
    changed: usize,
    skipped: usize,
    failed: &[String],
) -> Result<String, String> {
    let label = match project {
        Some(project) => format!("Stack {project}"),
        None => "Containers outside a stack".to_string(),
    };

    if changed == 0 && failed.is_empty() {
        return Ok(format!(
            "{label}: nothing to do — all {skipped} container(s) were already {past}."
        ));
    }

    let mut message = format!("{label}: {changed} container(s) {past}");
    if skipped > 0 {
        let _ = write!(message, ", {skipped} already {past}");
    }
    message.push('.');

    if !failed.is_empty() {
        return Err(format!(
            "{message} {} failed: {}",
            failed.len(),
            failed.join("; ")
        ));
    }
    Ok(message)
}

/// A container's environment, with values whose names look like secrets withheld.
/// Async because it inspects the container over the daemon socket.
#[tauri::command]
pub async fn container_environment(id: String) -> Result<EnvironmentReport, String> {
    try_blocking(move || {
        let client = client().map_err(|error| error.to_string())?;
        client
            .container_environment(&id)
            .map_err(|error| error.to_string())
    })
    .await
}

/// One environment value, fetched only when the user explicitly asks to see it.
///
/// A second round trip rather than sending everything masked and unmasking in the webview: a
/// value that never crosses the boundary cannot be read out of a screenshot, a devtools panel,
/// or a frontend bug.
/// Async for the same reason as [`container_environment`]: a second inspect call.
#[tauri::command]
pub async fn reveal_container_environment(id: String, key: String) -> Result<String, String> {
    try_blocking(move || {
        let client = client().map_err(|error| error.to_string())?;
        client
            .reveal_environment(&id, &key)
            .map_err(|error| error.to_string())?
            .ok_or_else(|| {
                format!(
                    "{key} is no longer set on this container — it was probably recreated since \
                     the list was read"
                )
            })
    })
    .await
}

/// Async because `/system/df` makes the daemon walk every image layer and volume on disk — the
/// slowest read in this tab, and seconds on a machine with a large image cache.
#[tauri::command]
pub async fn scan_docker_cleanup(
    state: State<'_, Arc<DockerState>>,
) -> Result<Reclaimable, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let client = client().map_err(|error| error.to_string())?;
        let reclaimable = client.reclaimable().map_err(|error| error.to_string())?;

        if let Ok(mut last) = state.last_scan.lock() {
            *last = Some(reclaimable.clone());
        }
        Ok(reclaimable)
    })
    .await
}

/// Reads and clears `last_scan`, before any slow daemon work begins.
///
/// Taking (not cloning) is the point: a scan is single-use once a removal has read it, the
/// same atomic take-and-clear-at-read-time pattern `disk::DiskState::take_validated_targets`
/// and `cleanup::CleanupState::take_validated` already use. Cloning and clearing only after
/// the slow daemon work finished (the older shape this replaced) left the slot populated for
/// the whole operation, so a second concurrent removal could start, see the same still-present
/// scan, and validate its own request against data the first removal was already acting on.
/// With the scan taken up front, a concurrent removal that arrives while one is in flight sees
/// `None` and refuses everything, the same as if the scan had simply expired — rather than
/// silently reusing it.
fn take_scans(state: &DockerState) -> Option<Reclaimable> {
    state
        .last_scan
        .lock()
        .ok()
        .and_then(|mut guard| guard.take())
}

/// Removes exactly the volumes and images that were ticked.
///
/// Every id is checked against the stored scan first (`last_scan`). That is what makes the
/// confirmation dialog binding: what the user approved is a list of names (with sizes beside
/// them, where a size exists) and anything not in that list — because it was never shown, or
/// because the scan is gone — is refused rather than removed on the strength of a request the
/// UI happened to send.
/// Async because it deletes: one request per item, each of which unlinks real data from the
/// daemon's storage.
#[tauri::command]
pub async fn remove_docker_items(
    state: State<'_, Arc<DockerState>>,
    volumes: Vec<String>,
    images: Vec<String>,
) -> Result<String, String> {
    if volumes.is_empty() && images.is_empty() {
        return Err("nothing was selected".into());
    }

    let state = Arc::clone(&state);

    try_blocking(move || {
        let scan = take_scans(&state);

        let client = client().map_err(|error| error.to_string())?;
        let mut outcome = Outcome::default();

        if let Some(scan) = scan.as_ref() {
            for name in &volumes {
                match measured_volume(scan, name) {
                    Some(size) => match client.remove_volume(name) {
                        Ok(()) => outcome.record_removed(size),
                        Err(error) => outcome.record_failure(name, &error.to_string()),
                    },
                    None => outcome.record_refusal(name),
                }
            }

            for id in &images {
                match measured_image(scan, id) {
                    Some(size) => match client.remove_image(id) {
                        Ok(()) => outcome.record_removed(Some(size)),
                        Err(error) => outcome.record_failure(&short(id), &error.to_string()),
                    },
                    None => outcome.record_refusal(&short(id)),
                }
            }
        } else {
            for name in volumes.iter().chain(images.iter()) {
                outcome.record_refusal(name);
            }
        }

        // The scan was already taken (cleared) up front by `take_scans` — the daemon now
        // looks different from it regardless of how this removal turned out, and nothing else
        // could have reused it in the meantime.
        outcome.into_result()
    })
    .await
}

/// Prunes the builder cache.
///
/// Separate from [`remove_docker_items`] on purpose: it is the one operation in this tab that
/// cannot name what it will delete, because the API has no per-record removal and no dry-run.
/// Keeping it in its own command keeps that difference visible in the code, as it is in the UI.
/// Async because the daemon deletes the whole builder cache before it answers.
#[tauri::command]
pub async fn prune_docker_build_cache(
    state: State<'_, Arc<DockerState>>,
) -> Result<String, String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        // Taken (not cloned), same atomic take-and-clear-at-read-time reasoning as
        // `take_scans`: the cached scan no longer describes what pruning is about to do to the
        // daemon, so it is spent the moment this operation reads it, not only once the (slow)
        // prune call returns.
        let _ = state
            .last_scan
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());

        let client = client().map_err(|error| error.to_string())?;
        let freed = client
            .prune_build_cache()
            .map_err(|error| error.to_string())?;

        Ok(format!("Build cache pruned, freeing {freed} bytes."))
    })
    .await
}

/// Follows one container's output, emitting `docker://log` until it is stopped.
/// Async because it connects to the daemon socket before the follower thread is started. The
/// follow itself has always run on its own thread; what used to happen on the GTK thread was the
/// connect in front of it.
#[tauri::command]
pub async fn follow_container_logs(
    app: AppHandle,
    state: State<'_, Arc<DockerState>>,
    id: String,
) -> Result<(), String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let stop = register_stream(&state, "logs", &id)?;
        let client = client().map_err(|error| error.to_string())?;

        std::thread::spawn(move || {
            let result = client.follow_logs(&id, LOG_TAIL, &mut |chunk| {
                if stop.load(Ordering::Relaxed) {
                    return Flow::Stop;
                }
                let event = LogEvent {
                    id: id.clone(),
                    stream: chunk.stream,
                    text: chunk.text,
                };
                // A webview that has gone away is not an error worth reporting; it is the reason
                // the stream should end.
                match app.emit("docker://log", event) {
                    Ok(()) => Flow::Continue,
                    Err(_) => Flow::Stop,
                }
            });
            announce_end(&app, "logs", &id, result);
        });

        Ok(())
    })
    .await
}

/// Follows one container's CPU and memory, emitting `docker://stats` until it is stopped.
/// Async for the same reason as [`follow_container_logs`]: the connect happens here, the
/// sampling happens on its own thread.
#[tauri::command]
pub async fn follow_container_stats(
    app: AppHandle,
    state: State<'_, Arc<DockerState>>,
    id: String,
) -> Result<(), String> {
    let state = Arc::clone(&state);

    try_blocking(move || {
        let stop = register_stream(&state, "stats", &id)?;
        let client = client().map_err(|error| error.to_string())?;
        let host_memory = state.host_memory.lock().ok().and_then(|memory| *memory);

        std::thread::spawn(move || {
            let result = client.follow_stats(&id, host_memory, &mut |sample| {
                if stop.load(Ordering::Relaxed) {
                    return Flow::Stop;
                }
                let event = StatsEvent {
                    id: id.clone(),
                    sample,
                };
                match app.emit("docker://stats", event) {
                    Ok(()) => Flow::Continue,
                    Err(_) => Flow::Stop,
                }
            });
            announce_end(&app, "stats", &id, result);
        });

        Ok(())
    })
    .await
}

/// Stops one stream, or every stream of a kind when no id is given.
///
/// Leaving the tab stops all of them: a stream nobody is looking at is work the daemon does for
/// nothing, and a stats stream left running would keep sampling cgroups for as long as the app
/// is open.
/// **Deliberately not async** (see `tests/phase-20/no_blocking_commands.rs`): a mutex and an
/// atomic store over a registry that [`MAX_LIVE_STREAMS`] keeps bounded. Nothing is waited for —
/// the follower threads notice the flag on their own next iteration — and this is what runs when
/// the user leaves the tab, so it must not be able to be queued behind anything.
#[tauri::command]
pub fn stop_container_stream(
    state: State<'_, Arc<DockerState>>,
    kind: String,
    id: Option<String>,
) -> Result<(), String> {
    let mut streams = state
        .streams
        .lock()
        .map_err(|_| "the stream registry is unavailable".to_string())?;

    if let Some(id) = id {
        if let Some(stop) = streams.remove(&stream_key(&kind, &id)) {
            stop.store(true, Ordering::Relaxed);
        }
    } else {
        let prefix = format!("{kind}:");
        streams.retain(|key, stop| {
            if key.starts_with(&prefix) {
                stop.store(true, Ordering::Relaxed);
                false
            } else {
                true
            }
        });
    }
    Ok(())
}

fn stream_key(kind: &str, id: &str) -> String {
    format!("{kind}:{id}")
}

/// Records a new stream, refusing once the ceiling is reached.
fn register_stream(state: &DockerState, kind: &str, id: &str) -> Result<Arc<AtomicBool>, String> {
    let mut streams = state
        .streams
        .lock()
        .map_err(|_| "the stream registry is unavailable".to_string())?;

    let key = stream_key(kind, id);
    // Following the same container twice would double every event the UI receives.
    if let Some(existing) = streams.remove(&key) {
        existing.store(true, Ordering::Relaxed);
    }
    if streams.len() >= MAX_LIVE_STREAMS {
        return Err(format!(
            "already following {MAX_LIVE_STREAMS} containers — close one before opening another"
        ));
    }

    let stop = Arc::new(AtomicBool::new(false));
    streams.insert(key, Arc::clone(&stop));
    Ok(stop)
}

/// Tells the UI a stream ended, and whether that was a failure.
///
/// A stream that stops silently is indistinguishable from a container that has gone quiet, and
/// the two mean very different things to somebody watching a log for an error.
fn announce_end(app: &AppHandle, kind: &'static str, id: &str, result: Result<(), DockerError>) {
    let _ = app.emit(
        "docker://stream-ended",
        StreamEnded {
            id: id.to_string(),
            kind,
            error: result.err().map(|error| error.to_string()),
        },
    );
}

/// The size the scan recorded for a volume, or `None` if the scan never showed it.
///
/// Genuinely three states, not a mistaken double-wrap: the outer `None` is "not in the last
/// scan" and must refuse the removal, while the inner `None` is "in the scan, size unknown"
/// and still permits it — [`Outcome::record_removed`] tells those two apart the same way.
#[allow(clippy::option_option)]
fn measured_volume(scan: &Reclaimable, name: &str) -> Option<Option<u64>> {
    scan.volumes
        .iter()
        .find(|volume| volume.name == name)
        .map(|volume| volume.size_bytes)
}

/// What deleting an image would actually free, or `None` if the scan never showed it.
fn measured_image(scan: &Reclaimable, id: &str) -> Option<u64> {
    scan.images
        .iter()
        .find(|image| image.id == id)
        .map(|image| image.exclusive_bytes)
}

fn short(id: &str) -> String {
    id.strip_prefix("sha256:")
        .unwrap_or(id)
        .chars()
        .take(12)
        .collect()
}

/// Accumulates what happened, so a partial success is reported as one.
#[derive(Default)]
struct Outcome {
    removed: usize,
    freed: u64,
    unknown_sizes: usize,
    refused: Vec<String>,
    failed: Vec<String>,
}

impl Outcome {
    fn record_removed(&mut self, size: Option<u64>) {
        self.removed += 1;
        match size {
            Some(size) => self.freed = self.freed.saturating_add(size),
            None => self.unknown_sizes += 1,
        }
    }

    fn record_refusal(&mut self, name: &str) {
        self.refused.push(name.to_string());
    }

    fn record_failure(&mut self, name: &str, reason: &str) {
        self.failed.push(format!("{name}: {reason}"));
    }

    /// A sentence that never claims more than happened.
    fn into_result(self) -> Result<String, String> {
        if self.removed == 0 {
            if !self.failed.is_empty() {
                return Err(format!("nothing was removed — {}", self.failed.join("; ")));
            }
            return Err(
                "nothing was removed: none of those items were in the last scan. Scan again \
                 so the sizes on screen are the ones being deleted."
                    .to_string(),
            );
        }

        let mut message = format!(
            "Removed {} item(s), freeing {} bytes",
            self.removed, self.freed
        );
        if self.unknown_sizes > 0 {
            let _ = write!(
                message,
                ", plus {} whose size the daemon never reported",
                self.unknown_sizes
            );
        }
        message.push('.');
        if !self.refused.is_empty() {
            let _ = write!(
                message,
                " {} item(s) were refused because they were not in the last scan.",
                self.refused.len()
            );
        }
        if !self.failed.is_empty() {
            let _ = write!(
                message,
                " {} failed: {}",
                self.failed.len(),
                self.failed.join("; ")
            );
        }
        Ok(message)
    }
}

#[cfg(test)]
#[path = "../../tests/phase-9/docker_guards.rs"]
mod docker_guards;

#[cfg(test)]
#[path = "../../tests/phase-24j/scan_lock_consistency.rs"]
mod scan_lock_consistency;

#[cfg(test)]
#[path = "../../tests/phase-37/docker_service_availability.rs"]
mod docker_service_availability;
