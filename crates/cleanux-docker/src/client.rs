//! The endpoints this app uses, and the validation that stands in front of them.
//!
//! Every method here builds a path, and every path that carries an identifier passes through
//! [`validate_ref`] first. That is not defence against Docker — it is defence against this
//! codebase: an id reaches the request line as text, and text that has not been checked can
//! carry a `?`, a space, or a `../` that turns "delete this volume" into a different request
//! altogether. The check happens before a socket is opened, so a bad identifier costs nothing
//! and touches nothing.
//!
//! The socket path is a field rather than a constant, which is what lets the whole surface be
//! tested against a fake daemon on a temporary socket, with no Docker installed.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::containers::{parse_containers, Container};
use crate::environment::{parse_environment, reveal, EnvironmentReport};
use crate::http::{self, Flow, HttpError, JsonFrames, Response, MAX_BODY_BYTES};
use crate::logs::{LogChunk, LogFrames};
use crate::stats::{parse_host_memory, StatsSample};
use crate::usage::{parse_system_df, Reclaimable};
use crate::DockerError;

/// The socket Docker has used since forever.
pub const SYSTEM_SOCKET: &str = "/var/run/docker.sock";

/// The oldest API this crate knows the shape of.
///
/// 1.41 is Docker 20.10, which is what Ubuntu 22.04 shipped. Below that, `online_cpus` and the
/// cgroup v2 memory fields are not reliably present, and a stats percentage computed from
/// fields that are not there would be a guess.
pub const MINIMUM_API_VERSION: (u32, u32) = (1, 41);

/// The most a single log or stats frame may occupy.
const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;

/// What `GET /_ping` establishes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Ping {
    /// The API version the daemon reports, as `major.minor`.
    pub api_version: Option<String>,
    /// `false` when the daemon is older than [`MINIMUM_API_VERSION`]. The tab then says so
    /// rather than showing figures it cannot compute correctly.
    pub supported: bool,
}

/// A connection to one daemon.
///
/// Holds a path, not a socket: every request opens its own connection, because a local UNIX
/// socket makes that free and connection reuse is a class of state bugs this crate does not
/// need to have.
#[derive(Debug, Clone)]
pub struct DockerClient {
    socket: PathBuf,
}

impl DockerClient {
    pub fn new(socket: impl Into<PathBuf>) -> Self {
        Self {
            socket: socket.into(),
        }
    }

    /// The first socket that exists, out of the ones Docker can be reached on.
    ///
    /// Rootless Docker puts its socket under `$XDG_RUNTIME_DIR`, and a developer running
    /// rootless has no `/var/run/docker.sock` at all — so a viewer that only knows the system
    /// path tells them Docker is not installed while their containers are running.
    pub fn discover() -> Option<Self> {
        candidate_sockets()
            .into_iter()
            .find(|path| path.exists())
            .map(Self::new)
    }

    #[must_use]
    pub fn socket_path(&self) -> &Path {
        &self.socket
    }

    /// Asks the daemon whether it is there, and how old it is.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::Http`] if the socket cannot be reached, or [`DockerError::Daemon`]
    /// if the daemon answers with a failure status.
    pub fn ping(&self) -> Result<Ping, DockerError> {
        let response = self.get("/_ping")?;
        let api_version = response.header("api-version").map(str::to_string);
        let supported = api_version
            .as_deref()
            .and_then(parse_api_version)
            .is_none_or(|version| version >= MINIMUM_API_VERSION);
        Ok(Ping {
            api_version,
            supported,
        })
    }

    /// Every container, stopped ones included, and how many entries could not be read.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::Http`] or [`DockerError::Daemon`] under the same conditions as
    /// [`ping`](Self::ping), or [`DockerError::Parse`] if the daemon's reply cannot be read.
    pub fn containers(&self) -> Result<(Vec<Container>, usize), DockerError> {
        let response = self.get("/containers/json?all=1")?;
        parse_containers(&response.body)
    }

    /// Total host memory, used only to recognise a memory limit that is not really a limit.
    #[must_use]
    pub fn host_memory(&self) -> Option<u64> {
        self.get("/info")
            .ok()
            .and_then(|response| parse_host_memory(&response.body))
    }

    /// What the daemon is holding on disk that nothing is using.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::Http`] or [`DockerError::Daemon`] under the same conditions as
    /// [`ping`](Self::ping), or [`DockerError::Parse`] if the daemon's reply cannot be read.
    pub fn reclaimable(&self) -> Result<Reclaimable, DockerError> {
        let response = self.get("/system/df")?;
        parse_system_df(&response.body)
    }

    /// Starts a stopped container.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// if the socket cannot be reached, or [`DockerError::Daemon`] if the daemon refuses the
    /// request.
    pub fn start_container(&self, id: &str) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        self.lifecycle(&format!("/containers/{id}/start"))
    }

    /// Stops a container, giving it ten seconds to exit on its own first.
    ///
    /// The timeout is the daemon's, not ours: it sends SIGTERM, waits, then SIGKILL. Passing it
    /// explicitly means the behaviour does not change under us when a daemon default does.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// if the socket cannot be reached, or [`DockerError::Daemon`] if the daemon refuses the
    /// request.
    pub fn stop_container(&self, id: &str) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        self.lifecycle(&format!("/containers/{id}/stop?t=10"))
    }

    /// Restarts a container, the same way [`stop_container`](Self::stop_container) then
    /// [`start_container`](Self::start_container) would.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// if the socket cannot be reached, or [`DockerError::Daemon`] if the daemon refuses the
    /// request.
    pub fn restart_container(&self, id: &str) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        self.lifecycle(&format!("/containers/{id}/restart?t=10"))
    }

    /// A container's environment, with the values whose names look like secrets withheld.
    ///
    /// The masking happens in [`crate::environment`], not here, and the report this returns has
    /// no field capable of carrying a withheld value — so there is no call anywhere in this
    /// crate that hands back a container's whole environment in the clear.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// or [`DockerError::Daemon`] if the container cannot be inspected, or
    /// [`DockerError::Parse`] if the daemon's reply cannot be read.
    pub fn container_environment(&self, id: &str) -> Result<EnvironmentReport, DockerError> {
        parse_environment(&self.inspect(id)?)
    }

    /// The value of a single environment variable, for a reveal the user asked for by name.
    ///
    /// `Ok(None)` means the daemon no longer has that variable — the container was recreated
    /// between the listing and the click. The caller says so rather than showing an empty box,
    /// which would read as "the value is blank".
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// or [`DockerError::Daemon`] if the container cannot be inspected, or
    /// [`DockerError::Parse`] if the daemon's reply cannot be read.
    pub fn reveal_environment(&self, id: &str, key: &str) -> Result<Option<String>, DockerError> {
        reveal(&self.inspect(id)?, key)
    }

    fn inspect(&self, id: &str) -> Result<Vec<u8>, DockerError> {
        let id = validate_ref(id)?;
        Ok(self.get(&format!("/containers/{id}/json"))?.body)
    }

    /// Deletes one volume by name.
    ///
    /// By name, and never `POST /volumes/prune`: a prune removes whatever is dangling at the
    /// moment it runs, which is not necessarily what the user was shown. Removing exactly the
    /// names that were on screen cannot delete something that appeared in between.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `name` fails [`validate_ref`],
    /// [`DockerError::Http`] if the socket cannot be reached, or [`DockerError::Daemon`] if the
    /// daemon refuses the request.
    pub fn remove_volume(&self, name: &str) -> Result<(), DockerError> {
        let name = validate_ref(name)?;
        let response = self.request("DELETE", &format!("/volumes/{name}"), None)?;
        Self::expect_success(response)
    }

    /// Deletes one image by id. `force` is never set: an image something still references must
    /// fail loudly rather than take a container with it.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// if the socket cannot be reached, or [`DockerError::Daemon`] if the daemon refuses the
    /// request.
    pub fn remove_image(&self, id: &str) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        let response = self.request("DELETE", &format!("/images/{id}?force=false"), None)?;
        Self::expect_success(response)
    }

    /// Deletes one container by id. Neither `force` nor `v` (its volumes) is ever set: a
    /// container that is not actually stopped must fail loudly rather than be torn down under
    /// it, the same discipline [`Self::remove_image`] applies to a still-referenced image — and
    /// a volume the container wrote to is a separate, explicit decision the volumes section of
    /// this tab already offers, never one this call makes on its behalf.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], [`DockerError::Http`]
    /// if the socket cannot be reached, or [`DockerError::Daemon`] if the daemon refuses the
    /// request — which is what a still-running container produces, by design.
    pub fn remove_container(&self, id: &str) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        let response = self.request("DELETE", &format!("/containers/{id}"), None)?;
        Self::expect_success(response)
    }

    /// Prunes the builder cache and reports what the daemon says it freed.
    ///
    /// The one operation in this phase that cannot be done item by item: the API has
    /// `POST /build/prune` and no per-record delete, and no dry-run either. The UI says so at
    /// the point of confirmation instead of implying a precision that does not exist.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::Http`] if the socket cannot be reached, [`DockerError::Daemon`] if
    /// the daemon refuses the request, or [`DockerError::Parse`] if its reply is not the JSON
    /// this expects.
    pub fn prune_build_cache(&self) -> Result<u64, DockerError> {
        let response = self.request("POST", "/build/prune", Some(b"{}"))?;
        let response = Self::checked(response)?;
        let value: serde_json::Value = serde_json::from_slice(&response.body)
            .map_err(|error| DockerError::Parse(format!("build prune: {error}")))?;
        Ok(value
            .get("SpaceReclaimed")
            .and_then(serde_json::Value::as_i64)
            .and_then(|space| u64::try_from(space).ok())
            .unwrap_or(0))
    }

    /// Follows a container's output until the callback says to stop.
    ///
    /// `tail` bounds the history fetched before the live tail begins: a container that has been
    /// running for a month can have gigabytes of logs, and "show me everything" is never what
    /// somebody opening a drawer meant.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], or
    /// [`DockerError::Http`] if the stream cannot be opened or fails while running.
    pub fn follow_logs(
        &self,
        id: &str,
        tail: u32,
        on_chunk: &mut dyn FnMut(LogChunk) -> Flow,
    ) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        let path =
            format!("/containers/{id}/logs?follow=1&stdout=1&stderr=1&timestamps=0&tail={tail}");

        let mut frames = LogFrames::new(MAX_FRAME_BYTES);
        let mut flow = Flow::Continue;
        http::stream(&self.socket, "GET", &path, MAX_FRAME_BYTES, &mut |bytes| {
            for chunk in frames.push(bytes) {
                if on_chunk(chunk) == Flow::Stop {
                    flow = Flow::Stop;
                    return Flow::Stop;
                }
            }
            flow
        })?;
        Ok(())
    }

    /// Follows a container's CPU and memory until the callback says to stop.
    ///
    /// The samples are parsed here rather than handed on raw, so that the "no baseline yet"
    /// case is decided in one place — the first sample of every stream produces a reading with
    /// no CPU figure, and every consumer must render that as a dash rather than as zero.
    ///
    /// # Errors
    ///
    /// Returns [`DockerError::InvalidId`] if `id` fails [`validate_ref`], or
    /// [`DockerError::Http`] if the stream cannot be opened, fails while running, or a frame
    /// cannot be decoded. A single sample that fails to parse does not stop the stream and is
    /// not reported as an error.
    pub fn follow_stats(
        &self,
        id: &str,
        host_memory_bytes: Option<u64>,
        on_sample: &mut dyn FnMut(StatsSample) -> Flow,
    ) -> Result<(), DockerError> {
        let id = validate_ref(id)?;
        let path = format!("/containers/{id}/stats?stream=1");

        let mut frames = JsonFrames::new(MAX_FRAME_BYTES);
        let mut parse_error: Option<DockerError> = None;
        let mut flow = Flow::Continue;

        http::stream(&self.socket, "GET", &path, MAX_FRAME_BYTES, &mut |bytes| {
            let documents = match frames.push(bytes) {
                Ok(documents) => documents,
                Err(error) => {
                    parse_error = Some(DockerError::Http(error));
                    return Flow::Stop;
                }
            };
            for document in documents {
                // One unreadable sample is not a reason to tear down a stream that is
                // otherwise producing figures once a second.
                if let Ok(sample) = crate::stats::parse_stats(&document, host_memory_bytes) {
                    if on_sample(sample) == Flow::Stop {
                        flow = Flow::Stop;
                        return Flow::Stop;
                    }
                }
            }
            flow
        })?;

        match parse_error {
            Some(error) => Err(error),
            None => Ok(()),
        }
    }

    fn lifecycle(&self, path: &str) -> Result<(), DockerError> {
        let response = self.request("POST", path, None)?;
        // 304 is "already in that state". Reporting it as a failure would mean a race between
        // two clicks looks like something went wrong, when the container is exactly where the
        // user wanted it.
        if response.status == 304 {
            return Ok(());
        }
        Self::expect_success(response)
    }

    fn expect_success(response: Response) -> Result<(), DockerError> {
        Self::checked(response).map(|_| ())
    }

    fn checked(response: Response) -> Result<Response, DockerError> {
        if response.is_success() {
            Ok(response)
        } else {
            Err(DockerError::Daemon {
                status: response.status,
                message: response.error_message(),
            })
        }
    }

    fn get(&self, path: &str) -> Result<Response, DockerError> {
        let response = self.request("GET", path, None)?;
        Self::checked(response)
    }

    fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<&[u8]>,
    ) -> Result<Response, HttpError> {
        http::request(&self.socket, method, path, body, MAX_BODY_BYTES)
    }
}

/// Where Docker's socket can be, in the order they are tried.
///
/// `DOCKER_HOST` comes first because a user who set it meant it. Only `unix://` is honoured: a
/// TCP daemon is a different security question — it is a remote machine, often unauthenticated
/// — and this phase is about the one in front of you.
#[must_use]
pub fn candidate_sockets() -> Vec<PathBuf> {
    let mut candidates = Vec::new();

    if let Ok(host) = std::env::var("DOCKER_HOST") {
        if let Some(path) = host.strip_prefix("unix://") {
            if !path.is_empty() {
                candidates.push(PathBuf::from(path));
            }
        }
    }

    candidates.push(PathBuf::from(SYSTEM_SOCKET));

    if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
        if !runtime_dir.is_empty() {
            candidates.push(PathBuf::from(runtime_dir).join("docker.sock"));
        }
    }

    candidates.dedup();
    candidates
}

/// Parses `1.43` out of the version header.
#[must_use]
pub fn parse_api_version(text: &str) -> Option<(u32, u32)> {
    let (major, minor) = text.trim().split_once('.')?;
    Some((major.parse().ok()?, minor.parse().ok()?))
}

/// The only shapes allowed to reach a request path.
///
/// Container ids, image ids (`sha256:…`) and volume names all fit one charset: alphanumerics,
/// and `_ . - :` after the first character. Everything that would change the meaning of a
/// request line — `/`, `?`, `#`, `%`, whitespace, control bytes — is absent from it, so a
/// validated identifier cannot escape the segment it was interpolated into. `..` is refused
/// outright even though it contains only allowed characters.
///
/// # Errors
///
/// Returns [`DockerError::InvalidId`] if `id` is empty, longer than 128 characters, does not
/// start with an ASCII alphanumeric character, contains a character outside
/// `[A-Za-z0-9_.:-]`, or contains `..`.
pub fn validate_ref(id: &str) -> Result<&str, DockerError> {
    let invalid = || DockerError::InvalidId(id.to_string());

    if id.is_empty() || id.len() > 128 {
        return Err(invalid());
    }
    if !id
        .chars()
        .next()
        .is_some_and(|first| first.is_ascii_alphanumeric())
    {
        return Err(invalid());
    }
    if !id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-' | ':'))
    {
        return Err(invalid());
    }
    if id.contains("..") {
        return Err(invalid());
    }
    Ok(id)
}
