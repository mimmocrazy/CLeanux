//! What the daemon is running, as something a person can read.
//!
//! `GET /containers/json?all=1` answers with a flat array, which is not how anybody thinks
//! about their containers: a `docker compose up` produces five of them that are one thing. The
//! `com.docker.compose.project` label is how Compose itself records that relationship, so it is
//! what the grouping here uses — read from the container's own metadata rather than guessed at
//! from name prefixes, which break the moment somebody sets `container_name`.

use serde::{Deserialize, Serialize};

use crate::DockerError;

/// The lifecycle state, as the daemon reports it.
///
/// The unknown case is kept rather than folded into "other": a state this build has not heard
/// of is still worth showing by name, and a future daemon adding one must not make a container
/// disappear from the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContainerState {
    Created,
    Running,
    Paused,
    Restarting,
    Removing,
    Exited,
    Dead,
    Unknown(String),
}

impl ContainerState {
    fn parse(raw: &str) -> Self {
        match raw.to_ascii_lowercase().as_str() {
            "created" => ContainerState::Created,
            "running" => ContainerState::Running,
            "paused" => ContainerState::Paused,
            "restarting" => ContainerState::Restarting,
            "removing" => ContainerState::Removing,
            "exited" => ContainerState::Exited,
            "dead" => ContainerState::Dead,
            other => ContainerState::Unknown(other.to_string()),
        }
    }

    /// Whether this container can produce a live stats sample.
    ///
    /// Everything else shows dashes: a stopped container has no CPU usage, and `0%` would be a
    /// statement about a measurement that was never taken.
    #[must_use]
    pub fn is_measurable(&self) -> bool {
        matches!(self, ContainerState::Running | ContainerState::Restarting)
    }

    /// Whether a bare `docker rm` (no `-f`, no `-v`) would succeed on this container right now.
    ///
    /// Only `Created`, `Exited` and `Dead` qualify. `Running`, `Restarting` and `Paused` are all
    /// still "running" as far as removal is concerned — a paused container is not stopped, it is
    /// frozen — and `Removing` is already mid-removal. `Unknown` is refused too: this build has
    /// no way to reason about a state it does not recognise, and offering deletion on a guess is
    /// exactly the kind of invented confidence this app does not deal in.
    #[must_use]
    pub fn is_deletable(&self) -> bool {
        matches!(
            self,
            ContainerState::Created | ContainerState::Exited | ContainerState::Dead
        )
    }
}

/// One published port.
///
/// `host_port` is [`Option`] because a port can be exposed by the image without being published
/// to the host — the common case for a database inside a compose network. Those two situations
/// look identical in a list that prints only the container port, and only one of them means
/// "reachable from your browser".
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PortBinding {
    pub container_port: u16,
    pub host_ip: Option<String>,
    pub host_port: Option<u16>,
    pub protocol: String,
}

impl PortBinding {
    /// How the binding reads in the UI: `0.0.0.0:8080` when it is published, nothing when it
    /// is not.
    #[must_use]
    pub fn host_label(&self) -> Option<String> {
        let port = self.host_port?;
        let ip = self.host_ip.as_deref().unwrap_or("0.0.0.0");
        // An IPv6 host address needs brackets or the colon count is ambiguous.
        if ip.contains(':') {
            Some(format!("[{ip}]:{port}"))
        } else {
            Some(format!("{ip}:{port}"))
        }
    }
}

/// A container, reduced to what the tab actually shows.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Container {
    pub id: String,
    /// The first name, with the leading `/` the API adds stripped off.
    pub name: String,
    pub image: String,
    pub state: ContainerState,
    /// The daemon's own human summary: "Up 2 hours", "Exited (137) 3 days ago". The exit code
    /// in that string is often the only clue about why something stopped, so it is passed
    /// through verbatim rather than re-derived.
    pub status: String,
    pub ports: Vec<PortBinding>,
    /// `com.docker.compose.project`, when the container was started by Compose.
    pub project: Option<String>,
    /// `com.docker.compose.service`, likewise.
    pub service: Option<String>,
    pub created_epoch: i64,
}

impl Container {
    /// The 12-character form everybody recognises from `docker ps`.
    #[must_use]
    pub fn short_id(&self) -> String {
        self.id.chars().take(12).collect()
    }
}

/// Containers that belong together, and the ones that belong to nothing.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Stack {
    /// `None` for containers started outside Compose. They are a group in the UI, not an
    /// afterthought appended to somebody else's stack.
    pub project: Option<String>,
    pub containers: Vec<Container>,
}

impl Stack {
    /// How many of the group are running — the figure the collapsed header shows.
    #[must_use]
    pub fn running(&self) -> usize {
        self.containers
            .iter()
            .filter(|container| container.state == ContainerState::Running)
            .count()
    }
}

/// Parses the array `GET /containers/json?all=1` returns.
///
/// A single unreadable element is dropped rather than failing the whole listing: one container
/// with a field this parser did not expect must not empty the tab. Anything dropped is counted
/// so the caller can say so.
///
/// # Errors
///
/// Returns [`DockerError::Parse`] if `json` is not valid JSON or is not an array.
pub fn parse_containers(json: &[u8]) -> Result<(Vec<Container>, usize), DockerError> {
    let value: serde_json::Value = serde_json::from_slice(json)
        .map_err(|error| DockerError::Parse(format!("container list: {error}")))?;
    let array = value
        .as_array()
        .ok_or_else(|| DockerError::Parse("container list is not an array".into()))?;

    let mut containers = Vec::with_capacity(array.len());
    let mut skipped = 0usize;
    for element in array {
        match parse_container(element) {
            Some(container) => containers.push(container),
            None => skipped += 1,
        }
    }

    // Newest first, which is what every other Docker tool does and what a developer who just
    // started something expects to find at the top.
    containers.sort_by(|a, b| {
        b.created_epoch
            .cmp(&a.created_epoch)
            .then(a.name.cmp(&b.name))
    });
    Ok((containers, skipped))
}

fn parse_container(value: &serde_json::Value) -> Option<Container> {
    let id = value.get("Id")?.as_str()?.to_string();
    if id.is_empty() {
        return None;
    }

    let name = value
        .get("Names")
        .and_then(|names| names.as_array())
        .and_then(|names| names.first())
        .and_then(|name| name.as_str())
        .map(|name| name.trim_start_matches('/').to_string())
        .filter(|name| !name.is_empty())
        // A container with no name is legal; showing the short id beats showing nothing.
        .unwrap_or_else(|| id.chars().take(12).collect());

    let labels = value.get("Labels").and_then(|labels| labels.as_object());
    let label = |key: &str| {
        labels
            .and_then(|labels| labels.get(key))
            .and_then(|value| value.as_str())
            .map(str::to_string)
            .filter(|value| !value.is_empty())
    };

    Some(Container {
        id,
        name,
        image: value
            .get("Image")
            .and_then(|image| image.as_str())
            .unwrap_or("<unknown>")
            .to_string(),
        state: value
            .get("State")
            .and_then(|state| state.as_str())
            .map_or_else(
                || ContainerState::Unknown(String::new()),
                ContainerState::parse,
            ),
        status: value
            .get("Status")
            .and_then(|status| status.as_str())
            .unwrap_or_default()
            .to_string(),
        ports: parse_ports(value.get("Ports")),
        project: label("com.docker.compose.project"),
        service: label("com.docker.compose.service"),
        created_epoch: value
            .get("Created")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0),
    })
}

fn parse_ports(value: Option<&serde_json::Value>) -> Vec<PortBinding> {
    let Some(array) = value.and_then(|value| value.as_array()) else {
        return Vec::new();
    };

    let mut ports: Vec<PortBinding> = array
        .iter()
        .filter_map(|entry| {
            let container_port = u16::try_from(entry.get("PrivatePort")?.as_u64()?).ok()?;
            Some(PortBinding {
                container_port,
                host_ip: entry
                    .get("IP")
                    .and_then(|ip| ip.as_str())
                    .map(str::to_string)
                    .filter(|ip| !ip.is_empty()),
                host_port: entry
                    .get("PublicPort")
                    .and_then(serde_json::Value::as_u64)
                    .and_then(|port| u16::try_from(port).ok()),
                protocol: entry
                    .get("Type")
                    .and_then(|kind| kind.as_str())
                    .unwrap_or("tcp")
                    .to_string(),
            })
        })
        .collect();

    // The daemon lists the same published port once per host address family. Sorting published
    // bindings first means the row shows the one the user can actually open.
    ports.sort_by(|a, b| {
        b.host_port
            .is_some()
            .cmp(&a.host_port.is_some())
            .then(a.container_port.cmp(&b.container_port))
            .then(a.protocol.cmp(&b.protocol))
    });
    ports.dedup_by(|a, b| {
        a.container_port == b.container_port
            && a.protocol == b.protocol
            && a.host_port == b.host_port
    });
    ports
}

/// Groups containers by their Compose project, keeping stacks in name order and the
/// project-less ones together at the end.
#[must_use]
pub fn group_into_stacks(containers: Vec<Container>) -> Vec<Stack> {
    let mut stacks: Vec<Stack> = Vec::new();

    for container in containers {
        let project = container.project.clone();
        match stacks.iter_mut().find(|stack| stack.project == project) {
            Some(stack) => stack.containers.push(container),
            None => stacks.push(Stack {
                project,
                containers: vec![container],
            }),
        }
    }

    stacks.sort_by(|a, b| match (&a.project, &b.project) {
        (Some(left), Some(right)) => left.cmp(right),
        // Standalone containers last: a named stack is the thing somebody is working on.
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });

    for stack in &mut stacks {
        stack
            .containers
            .sort_by(|a, b| match (&a.service, &b.service) {
                (Some(left), Some(right)) => left.cmp(right),
                _ => a.name.cmp(&b.name),
            });
    }

    stacks
}
