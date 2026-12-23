//! Phase 24E — deleting one container, and only by the identifier the UI actually showed.
//!
//! A trimmed copy of `tests/phase-9/fake_daemon.rs`'s harness: each `[[test]]` target in this
//! workspace is its own compiled binary, so there is no crate the two files can share a struct
//! through without inventing one just for this. Test isolation is the same either way — every
//! socket lives under its own temporary directory and is removed when the test ends.

use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use cleanux_docker::{DockerClient, DockerError};

fn temp_dir(label: &str) -> PathBuf {
    static COUNTER: AtomicUsize = AtomicUsize::new(0);
    let unique = COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = std::env::temp_dir().join(format!(
        "cleanux-phase24e-{label}-{}-{unique}",
        std::process::id()
    ));
    std::fs::create_dir_all(&path).expect("temp dir");
    path
}

struct FakeDaemon {
    socket: PathBuf,
    directory: PathBuf,
    requests: Arc<std::sync::Mutex<Vec<String>>>,
    stopping: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl FakeDaemon {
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

    fn requests(&self) -> Vec<String> {
        self.requests.lock().expect("request log").clone()
    }
}

impl Drop for FakeDaemon {
    fn drop(&mut self) {
        self.stopping.store(true, Ordering::Relaxed);
        let _ = UnixStream::connect(&self.socket);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}

fn json_response(status: &str, body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .into_bytes()
}

#[test]
fn a_container_is_removed_by_id_alone_never_forced() {
    let daemon = FakeDaemon::start("remove", |_| {
        b"HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n".to_vec()
    });

    daemon
        .client()
        .remove_container("aaaa1111")
        .expect("removed");

    let requests = daemon.requests();
    assert_eq!(
        requests,
        vec!["DELETE /containers/aaaa1111 HTTP/1.1".to_string()]
    );
    assert!(
        !requests.iter().any(|line| line.contains("force")),
        "force must never be set: a container that is not actually stopped should fail loudly"
    );
    assert!(
        !requests.iter().any(|line| line.contains("v=")),
        "volumes are a separate, explicit decision — deleting a container must never take one \
         with it silently"
    );
    assert!(
        !requests.iter().any(|line| line.contains("prune")),
        "no prune endpoint may be reached from a per-item deletion"
    );
}

#[test]
fn an_identifier_that_could_change_the_request_never_opens_a_socket() {
    let daemon = FakeDaemon::start("injection", |_| json_response("200 OK", "{}"));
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
            .remove_container(id)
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
fn the_daemons_refusal_is_carried_back_verbatim() {
    // What a still-running container actually produces: a 409 the UI can show, not a forced
    // removal that took it down anyway.
    let daemon = FakeDaemon::start("refusal", |_| {
        json_response(
            "409 Conflict",
            r#"{"message":"You cannot remove a running container aaaa1111. Stop the container before attempting removal or force remove"}"#,
        )
    });

    let error = daemon
        .client()
        .remove_container("aaaa1111")
        .expect_err("the daemon refused");

    match error {
        DockerError::Daemon { status, message } => {
            assert_eq!(status, 409);
            assert!(message.contains("Stop the container"), "{message}");
        }
        other => panic!("expected the daemon's own explanation, got {other:?}"),
    }
}
