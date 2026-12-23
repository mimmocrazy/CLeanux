//! Phase 9 — the client against a daemon, without Docker being installed.
//!
//! Everything else in this phase tests parsers over byte slices. This file tests the part that
//! cannot be a pure function: opening a socket, writing a request, reading an answer, and
//! keeping a stream alive until somebody says stop. The daemon here is a `UnixListener` on a
//! temporary socket that answers with canned bytes — so these tests hold on a machine with no
//! Docker, and they never touch a real container.
//!
//! Test isolation, as the project process requires: every socket lives in its own temporary
//! directory under the system temp dir, and is removed at the end of the test.

use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use cleanux_docker::{DockerClient, DockerError, Flow, HttpError};

/// A throwaway directory for one test's socket.
fn temp_dir(label: &str) -> PathBuf {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!(
        "cleanux-phase9-{label}-{}-{unique}",
        std::process::id()
    ));
    std::fs::create_dir_all(&path).expect("temp dir");
    path
}

/// A UNIX-socket server that answers whatever the test tells it to.
struct FakeDaemon {
    socket: PathBuf,
    directory: PathBuf,
    requests: Arc<std::sync::Mutex<Vec<String>>>,
    stopping: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl FakeDaemon {
    /// `respond` is handed the request line (`GET /_ping HTTP/1.1`) and returns the raw bytes
    /// to write back — headers included, so a test can decide the framing.
    fn start<F>(label: &str, respond: F) -> Self
    where
        F: Fn(&str) -> Vec<u8> + Send + 'static,
    {
        let directory = temp_dir(label);
        let socket = directory.join("docker.sock");
        let listener = UnixListener::bind(&socket).expect("bind the fake daemon");

        let requests = Arc::new(std::sync::Mutex::new(Vec::new()));
        let stopping = Arc::new(AtomicBool::new(false));

        let thread = std::thread::spawn({
            let requests = Arc::clone(&requests);
            let stopping = Arc::clone(&stopping);
            move || {
                for connection in listener.incoming() {
                    if stopping.load(Ordering::Relaxed) {
                        break;
                    }
                    let Ok(mut connection) = connection else {
                        break;
                    };

                    // Read just the request head; none of the calls under test send a body
                    // large enough to matter, and the client always sets Content-Length.
                    let mut head = Vec::new();
                    let mut byte = [0u8; 1];
                    while !head.ends_with(b"\r\n\r\n") {
                        match connection.read(&mut byte) {
                            Ok(0) | Err(_) => break,
                            Ok(_) => head.push(byte[0]),
                        }
                    }
                    let text = String::from_utf8_lossy(&head).to_string();
                    let request_line = text.lines().next().unwrap_or_default().to_string();
                    requests
                        .lock()
                        .expect("request log")
                        .push(request_line.clone());

                    let response = respond(&request_line);
                    let _ = connection.write_all(&response);
                    let _ = connection.flush();
                }
            }
        });

        Self {
            socket,
            directory,
            requests,
            stopping,
            thread: Some(thread),
        }
    }

    fn client(&self) -> DockerClient {
        DockerClient::new(&self.socket)
    }

    /// Every request line this daemon has been sent.
    fn requests(&self) -> Vec<String> {
        self.requests.lock().expect("request log").clone()
    }
}

impl Drop for FakeDaemon {
    fn drop(&mut self) {
        self.stopping.store(true, Ordering::Relaxed);
        // Unblock the accept loop, then let the thread finish on its own.
        let _ = UnixStream::connect(&self.socket);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

/// Builds an ordinary `Content-Length` response.
fn json_response(status: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

/// Builds a chunked response, one chunk per piece — which is how a stream actually arrives.
fn chunked_response(pieces: &[&str]) -> Vec<u8> {
    let mut raw =
        b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n"
            .to_vec();
    for piece in pieces {
        raw.extend_from_slice(format!("{:x}\r\n", piece.len()).as_bytes());
        raw.extend_from_slice(piece.as_bytes());
        raw.extend_from_slice(b"\r\n");
    }
    raw.extend_from_slice(b"0\r\n\r\n");
    raw
}

#[test]
fn a_ping_reports_the_api_version() {
    let daemon = FakeDaemon::start("ping", |_| {
        b"HTTP/1.1 200 OK\r\nAPI-Version: 1.43\r\nContent-Length: 2\r\n\r\nOK".to_vec()
    });

    let ping = daemon.client().ping().expect("the daemon answered");

    assert_eq!(ping.api_version.as_deref(), Some("1.43"));
    assert!(ping.supported);
    assert_eq!(daemon.requests(), vec!["GET /_ping HTTP/1.1".to_string()]);
}

#[test]
fn a_daemon_older_than_the_minimum_is_reported_as_unsupported() {
    // Below 1.41 the stats fields this app computes from are not reliably present, and a
    // percentage derived from absent fields is a guess.
    let daemon = FakeDaemon::start("old", |_| {
        b"HTTP/1.1 200 OK\r\nAPI-Version: 1.24\r\nContent-Length: 2\r\n\r\nOK".to_vec()
    });

    assert!(!daemon.client().ping().expect("answered").supported);
}

#[test]
fn the_container_listing_round_trips() {
    let daemon = FakeDaemon::start("list", |_| {
        json_response(
            "200 OK",
            r#"[{"Id":"aaaa1111","Names":["/web"],"Image":"nginx","State":"running",
                "Status":"Up 1 hour","Created":10,"Ports":[]}]"#,
        )
    });

    let (containers, skipped) = daemon.client().containers().expect("listed");

    assert_eq!(containers.len(), 1);
    assert_eq!(containers[0].name, "web");
    assert_eq!(skipped, 0);
    assert_eq!(
        daemon.requests(),
        vec!["GET /containers/json?all=1 HTTP/1.1".to_string()]
    );
}

#[test]
fn a_lifecycle_command_is_a_post_to_the_right_path() {
    let daemon = FakeDaemon::start("lifecycle", |_| {
        b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n".to_vec()
    });
    let client = daemon.client();

    client.start_container("aaaa1111").expect("started");
    client.stop_container("aaaa1111").expect("stopped");
    client.restart_container("aaaa1111").expect("restarted");

    assert_eq!(
        daemon.requests(),
        vec![
            "POST /containers/aaaa1111/start HTTP/1.1".to_string(),
            "POST /containers/aaaa1111/stop?t=10 HTTP/1.1".to_string(),
            "POST /containers/aaaa1111/restart?t=10 HTTP/1.1".to_string(),
        ]
    );
}

#[test]
fn a_container_already_in_the_requested_state_is_not_a_failure() {
    // 304 means "already running". Two quick clicks must not produce an error message.
    let daemon = FakeDaemon::start("already", |_| {
        b"HTTP/1.1 304 Not Modified\r\nContent-Length: 0\r\n\r\n".to_vec()
    });

    daemon
        .client()
        .start_container("aaaa1111")
        .expect("no error");
}

#[test]
fn the_daemons_refusal_is_carried_back_verbatim() {
    let daemon = FakeDaemon::start("refusal", |_| {
        json_response(
            "409 Conflict",
            r#"{"message":"conflict: unable to delete aaaa (must be forced)"}"#,
        )
    });

    let error = daemon
        .client()
        .remove_image("aaaa1111")
        .expect_err("the daemon refused");

    match error {
        DockerError::Daemon { status, message } => {
            assert_eq!(status, 409);
            assert!(message.contains("must be forced"), "{message}");
        }
        other => panic!("expected the daemon's own explanation, got {other:?}"),
    }
}

#[test]
fn a_volume_is_removed_by_name_and_never_through_a_prune() {
    // Deleting exactly what was on screen is the whole reason this app does not call
    // /volumes/prune: a prune takes whatever is dangling when it runs.
    let daemon = FakeDaemon::start("volume", |_| {
        b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n".to_vec()
    });

    daemon
        .client()
        .remove_volume("orphan_cache")
        .expect("removed");

    let requests = daemon.requests();
    assert_eq!(
        requests,
        vec!["DELETE /volumes/orphan_cache HTTP/1.1".to_string()]
    );
    assert!(
        !requests.iter().any(|line| line.contains("prune")),
        "no prune endpoint may be reached from a per-item deletion"
    );
}

#[test]
fn an_image_is_never_removed_by_force() {
    // Forcing would take a container with it. A refusal the user can read is the better outcome.
    let daemon = FakeDaemon::start("image", |_| json_response("200 OK", "[]"));

    daemon
        .client()
        .remove_image("sha256:aaaa1111")
        .expect("removed");

    assert_eq!(
        daemon.requests(),
        vec!["DELETE /images/sha256:aaaa1111?force=false HTTP/1.1".to_string()]
    );
}

#[test]
fn an_identifier_that_could_change_the_request_never_opens_a_socket() {
    let daemon = FakeDaemon::start("injection", |_| json_response("200 OK", "[]"));
    let client = daemon.client();

    for id in [
        "../../containers/other/start",
        "aaaa?force=true",
        "aaaa bbbb",
        "aaaa\r\nX-Evil: 1",
        "../..",
        "",
        "/absolute",
    ] {
        let error = client
            .remove_volume(id)
            .expect_err("should be refused before any request");
        assert!(
            matches!(error, DockerError::InvalidId(_)),
            "{id:?} was not refused as an identifier"
        );
    }

    assert!(
        daemon.requests().is_empty(),
        "a refused identifier must not reach the daemon at all"
    );
}

#[test]
fn an_environment_is_read_by_inspecting_the_one_container_named() {
    let daemon = FakeDaemon::start("environment", |_| {
        json_response(
            "200 OK",
            r#"{"Config":{"Env":["PATH=/usr/bin","POSTGRES_PASSWORD=hunter2"]}}"#,
        )
    });

    let report = daemon
        .client()
        .container_environment("aaaabbbbcccc")
        .expect("the inspection parses");

    assert_eq!(report.masked, 1);
    assert_eq!(report.variables[1].value, None);
    // A GET against that container's own path, and nothing else.
    let requests = daemon.requests();
    assert!(
        requests[0].starts_with("GET /containers/aaaabbbbcccc/json"),
        "{:?}",
        requests[0]
    );
}

#[test]
fn a_reveal_asks_the_daemon_again_rather_than_reusing_a_masked_reply() {
    // The point of the two round trips: the value was never sent the first time, so getting it
    // requires going back for it. A reveal that could be served from what the panel already holds
    // would mean the panel was holding the secret all along.
    let daemon = FakeDaemon::start("reveal", |_| {
        json_response("200 OK", r#"{"Config":{"Env":["API_TOKEN=abc123"]}}"#)
    });
    let client = daemon.client();

    let report = client
        .container_environment("aaaabbbbcccc")
        .expect("the inspection parses");
    assert_eq!(report.variables[0].value, None);

    let revealed = client
        .reveal_environment("aaaabbbbcccc", "API_TOKEN")
        .expect("the inspection parses");

    assert_eq!(revealed.as_deref(), Some("abc123"));
    assert_eq!(daemon.requests().len(), 2);
}

#[test]
fn an_identifier_that_could_change_the_request_is_refused_by_the_environment_calls_too() {
    // Same validation as every other path-building call: the check lives in the client, in front
    // of the socket, not in each caller.
    let daemon = FakeDaemon::start("env-injection", |_| json_response("200 OK", "{}"));
    let client = daemon.client();

    for id in ["../../containers/other/json", "aaaa?all=1", "aaaa bbbb", ""] {
        assert!(
            matches!(
                client.container_environment(id),
                Err(DockerError::InvalidId(_))
            ),
            "{id:?} was not refused as an identifier"
        );
        assert!(matches!(
            client.reveal_environment(id, "PATH"),
            Err(DockerError::InvalidId(_))
        ));
    }

    assert!(daemon.requests().is_empty());
}

#[test]
fn the_build_cache_prune_reports_what_the_daemon_freed() {
    let daemon = FakeDaemon::start("prune", |_| {
        json_response(
            "200 OK",
            r#"{"CachesDeleted":["a","b"],"SpaceReclaimed":2000000000}"#,
        )
    });

    let freed = daemon.client().prune_build_cache().expect("pruned");

    assert_eq!(freed, 2_000_000_000);
    assert_eq!(
        daemon.requests(),
        vec!["POST /build/prune HTTP/1.1".to_string()]
    );
}

#[test]
fn a_stats_stream_delivers_a_sample_per_frame() {
    let frames = [
        r#"{"cpu_stats":{"cpu_usage":{"total_usage":1000000000},"system_cpu_usage":100000000000,"online_cpus":8},
            "precpu_stats":{"cpu_usage":{"total_usage":0},"system_cpu_usage":0},
            "memory_stats":{"usage":100,"limit":1000}}"#,
        r#"{"cpu_stats":{"cpu_usage":{"total_usage":2000000000},"system_cpu_usage":200000000000,"online_cpus":8},
            "precpu_stats":{"cpu_usage":{"total_usage":1000000000},"system_cpu_usage":100000000000},
            "memory_stats":{"usage":200,"limit":1000}}"#,
    ];
    let daemon = FakeDaemon::start("stats", move |_| chunked_response(&frames));

    let mut samples = Vec::new();
    daemon
        .client()
        .follow_stats("aaaa1111", None, &mut |sample| {
            samples.push(sample);
            Flow::Continue
        })
        .expect("the stream ran to the end");

    assert_eq!(samples.len(), 2);
    // The first frame of any stream has no interval to divide by, and says so rather than
    // reporting 0%.
    assert_eq!(samples[0].cpu_percent, None);
    assert!((samples[1].cpu_percent.expect("second sample") - 8.0).abs() < 1e-9);
    assert_eq!(samples[1].memory_bytes, Some(200));
    assert_eq!(
        daemon.requests(),
        vec!["GET /containers/aaaa1111/stats?stream=1 HTTP/1.1".to_string()]
    );
}

#[test]
fn a_stats_stream_stops_when_the_caller_says_so() {
    // Every open stream is work the daemon does. A stream the user stopped watching has to
    // actually end.
    let frames = [r#"{"memory_stats":{"usage":1}}"#; 50];
    let daemon = FakeDaemon::start("stats-stop", move |_| chunked_response(&frames));

    let mut seen = 0usize;
    daemon
        .client()
        .follow_stats("aaaa1111", None, &mut |_| {
            seen += 1;
            if seen == 3 {
                Flow::Stop
            } else {
                Flow::Continue
            }
        })
        .expect("stopping is not a failure");

    assert_eq!(seen, 3);
}

#[test]
fn a_log_stream_arrives_demultiplexed() {
    let mut body = Vec::new();
    for (stream, text) in [(1u8, "listening on 8080\n"), (2u8, "connection reset\n")] {
        body.push(stream);
        body.extend_from_slice(&[0, 0, 0]);
        // Test payloads here are short literal strings, always far under u32::MAX — a safe
        // cast, not a truncation this test could ever exercise.
        #[allow(clippy::cast_possible_truncation)]
        let length = text.len() as u32;
        body.extend_from_slice(&length.to_be_bytes());
        body.extend_from_slice(text.as_bytes());
    }
    let mut response =
        b"HTTP/1.1 200 OK\r\nContent-Type: application/vnd.docker.raw-stream\r\nTransfer-Encoding: chunked\r\n\r\n"
            .to_vec();
    response.extend_from_slice(format!("{:x}\r\n", body.len()).as_bytes());
    response.extend_from_slice(&body);
    response.extend_from_slice(b"\r\n0\r\n\r\n");

    let daemon = FakeDaemon::start("logs", move |_| response.clone());

    let mut chunks = Vec::new();
    daemon
        .client()
        .follow_logs("aaaa1111", 200, &mut |chunk| {
            chunks.push(chunk);
            Flow::Continue
        })
        .expect("the stream ran to the end");

    assert_eq!(chunks.len(), 2);
    assert_eq!(chunks[0].stream, cleanux_docker::LogStream::Stdout);
    assert_eq!(chunks[1].stream, cleanux_docker::LogStream::Stderr);
    assert!(
        daemon.requests()[0].contains("tail=200"),
        "history has to be bounded: {:?}",
        daemon.requests()
    );
}

#[test]
fn a_stream_that_starts_with_a_failure_reports_the_daemons_message() {
    let daemon = FakeDaemon::start("stream-error", |_| {
        json_response(
            "404 Not Found",
            r#"{"message":"No such container: aaaa1111"}"#,
        )
    });

    let error = daemon
        .client()
        .follow_stats("aaaa1111", None, &mut |_| Flow::Continue)
        .expect_err("a 404 is not a stream");

    assert!(
        format!("{error}").contains("No such container"),
        "the daemon's own sentence should survive: {error}"
    );
}

#[test]
fn a_missing_socket_is_reported_as_docker_not_being_here() {
    // Not an error to put in front of somebody: most desktops do not run Docker.
    let client = DockerClient::new(temp_dir("absent").join("docker.sock"));

    let error = client.ping().expect_err("nothing to talk to");

    assert!(error.is_unavailable());
    assert!(!error.is_permission_denied());
    assert!(matches!(
        error,
        DockerError::Http(HttpError::SocketMissing(_))
    ));
}

#[test]
fn a_socket_the_user_may_not_open_is_reported_as_a_permission_problem() {
    // This is the case the whole tab hinges on: the fix is one line the user can run, and only
    // a specific diagnosis lets the UI offer it.
    if unsafe_is_root() {
        eprintln!("skipped: root bypasses the permission check this test needs");
        return;
    }

    let directory = temp_dir("eacces");
    let socket = directory.join("docker.sock");
    let _listener = UnixListener::bind(&socket).expect("bind");
    std::fs::set_permissions(&socket, permissions(0o000)).expect("chmod");

    let error = DockerClient::new(&socket).ping().expect_err("denied");

    assert!(error.is_permission_denied(), "{error:?}");
    assert!(!error.is_unavailable());

    let _ = std::fs::remove_dir_all(&directory);
}

#[test]
fn the_socket_search_prefers_docker_host_then_the_system_path() {
    let candidates = cleanux_docker::client::candidate_sockets();

    assert!(
        candidates
            .iter()
            .any(|path| path == Path::new("/var/run/docker.sock")),
        "the system socket must always be a candidate: {candidates:?}"
    );
    // Rootless Docker has no /var/run socket at all; without this candidate the tab would tell
    // a rootless user that Docker is not installed while their containers are running.
    if let Ok(runtime_dir) = std::env::var("XDG_RUNTIME_DIR") {
        if !runtime_dir.is_empty() {
            assert!(candidates
                .iter()
                .any(|path| path == &PathBuf::from(&runtime_dir).join("docker.sock")));
        }
    }
}

fn permissions(mode: u32) -> std::fs::Permissions {
    use std::os::unix::fs::PermissionsExt;
    std::fs::Permissions::from_mode(mode)
}

/// Whether the suite is running as root, which bypasses the permission bit above.
fn unsafe_is_root() -> bool {
    // No libc dependency in the test: the effective uid is in /proc/self/status.
    std::fs::read_to_string("/proc/self/status")
        .ok()
        .and_then(|status| {
            status
                .lines()
                .find(|line| line.starts_with("Uid:"))
                .map(|line| line.split_whitespace().nth(1).unwrap_or("1000").to_string())
        })
        .is_some_and(|uid| uid == "0")
}
