//! The local Docker engine, read and controlled over its own socket.
//!
//! Everything here goes through `/var/run/docker.sock` (or the rootless socket under
//! `$XDG_RUNTIME_DIR`) in HTTP this crate writes itself. **No shell is involved anywhere**: not
//! `sh -c`, not `docker`, not a command string. The engine has an API, and a desktop app that
//! shells out to a CLI to parse its human-readable output is one release note away from being
//! wrong.
//!
//! ## The thing to understand before reading further
//!
//! Access to the Docker socket is equivalent to root on this machine. Anyone who can talk to it
//! can start a container that bind-mounts `/` and writes to it. That is a property of Docker,
//! not of this app — but it means this crate never asks polkit for anything, and it means the
//! UI has to *say* what the `docker` group is, rather than presenting these operations as
//! ordinary unprivileged ones. When the socket answers `EACCES` we show the `usermod` line as
//! text to copy; running it would be granting root-equivalent access from a button, which is
//! the user's decision to make deliberately.
//!
//! ## Layout
//!
//! - [`http`] — enough HTTP/1.1 for a local socket, with the parsers as pure functions
//! - [`client`] — the endpoints this app uses, and the identifier validation in front of them
//! - [`containers`] — the listing, grouped by Compose project
//! - [`usage`] — `GET /system/df`, and what of it is genuinely reclaimable
//! - [`logs`] — the multiplexed log stream, and the TTY case that has no framing
//! - [`stats`] — CPU and memory, including every reason a figure may be absent
//! - [`environment`] — `Config.Env`, with the values whose names look like secrets withheld
//!
//! Nothing in this crate is linked into `cleanux-helper`. It is unsafe-free and runs entirely
//! with the access the user already has.

pub mod client;
pub mod containers;
pub mod environment;
pub mod http;
pub mod logs;
pub mod stats;
pub mod usage;

pub use client::{DockerClient, Ping};
pub use containers::{Container, ContainerState, PortBinding, Stack};
pub use environment::{EnvVar, EnvironmentReport};
pub use http::{Flow, HttpError};
pub use logs::{LogChunk, LogStream};
pub use stats::{StatsSample, Unmeasured};
pub use usage::{BuildCache, DanglingVolume, Reclaimable, UnusedImage};

/// Anything that can go wrong between asking the daemon something and having an answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DockerError {
    /// The transport failed, or the daemon is not reachable at all.
    Http(HttpError),
    /// The daemon answered, and the answer is not shaped the way this crate expects.
    Parse(String),
    /// The daemon answered with a failure status; the string is its own explanation.
    Daemon { status: u16, message: String },
    /// An identifier that would have gone into a request path did not survive validation.
    /// Refused here, before a socket is opened.
    InvalidId(String),
}

impl std::fmt::Display for DockerError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DockerError::Http(error) => write!(f, "{error}"),
            DockerError::Parse(message) => write!(f, "{message}"),
            DockerError::Daemon { status, message } => {
                write!(f, "the daemon refused (HTTP {status}): {message}")
            }
            DockerError::InvalidId(id) => write!(f, "not a valid Docker identifier: {id:?}"),
        }
    }
}

impl std::error::Error for DockerError {}

impl From<HttpError> for DockerError {
    fn from(error: HttpError) -> Self {
        DockerError::Http(error)
    }
}

impl DockerError {
    /// Whether this is the "you are not in the `docker` group" case, which the UI answers with
    /// instructions rather than with an error message.
    #[must_use]
    pub fn is_permission_denied(&self) -> bool {
        matches!(self, DockerError::Http(HttpError::PermissionDenied(_)))
    }

    /// Whether Docker simply is not installed or running here — an ordinary state for a
    /// desktop, and not a failure to report as one.
    #[must_use]
    pub fn is_unavailable(&self) -> bool {
        matches!(
            self,
            DockerError::Http(HttpError::SocketMissing(_) | HttpError::Refused(_))
        )
    }
}
