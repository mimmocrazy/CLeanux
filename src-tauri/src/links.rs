//! The two addresses Settings can open, in the user's own browser (phase 75B).
//!
//! The window names one of them and never sends an address: what can be opened is this list, so
//! nothing shown in the app, a file name or a log line, can become a page to visit.

use std::process::Stdio;
use std::time::Duration;

use cleanux_command::system_command;
use cleanux_concurrency::with_timeout;
use serde::Deserialize;

/// By full path, like every other program CLeanux runs.
const XDG_OPEN_BINARY: &str = "/usr/bin/xdg-open";

/// `xdg-open` answers at once, except on the desktops where it becomes the browser itself and
/// stays until that is closed. Still running after this long, it has found one.
const XDG_OPEN_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Link {
    Website,
    Repository,
}

impl Link {
    #[must_use]
    pub const fn url(self) -> &'static str {
        match self {
            Self::Website => "https://cleanux.pages.dev",
            Self::Repository => "https://github.com/mimmocrazy/CLeanux",
        }
    }
}

/// Opens one of the two addresses. `false` when no program could: the window then shows the
/// address, to be copied.
#[tauri::command]
pub async fn open_link(link: Link) -> bool {
    crate::blocking::blocking_or(false, move || open(link.url())).await
}

fn open(url: &'static str) -> bool {
    let mut command = system_command(XDG_OPEN_BINARY);
    command
        .arg(url)
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    match with_timeout(XDG_OPEN_TIMEOUT, move || command.status()) {
        Some(Ok(status)) => status.success(),
        Some(Err(_)) => false,
        None => true,
    }
}
