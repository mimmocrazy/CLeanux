//! Reads and manages Homebrew on Linux.
//!
//! Everything here runs as the user: Homebrew lives in folders the user owns, refuses to work
//! as root, and this crate refuses before it does. Nothing goes through `cleanux-helper`.
//!
//! # Brew stays the authority
//!
//! What is old, what can be upgraded and what may be removed is always brew's own answer.
//! This crate asks, shows, and then runs brew's own command.
//!
//! # What was shown is what runs
//!
//! Brew has no way to say "do exactly this list". So each change takes the preview the user
//! saw, asks brew again, and stops if the new answer holds anything the first did not.
//!
//! Three things brew does on the side are switched off, because no preview would show them:
//! updating itself, cleaning up after an upgrade, and removing dependencies left alone by an
//! uninstall or a cleanup.

mod cleanup;
mod packages;
mod upgrade;

use cleanux_command::system_command;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};

pub use cleanup::{parse_cleanup, CleanupItem, CleanupKind, CleanupPreview, CleanupReport};
pub use packages::{parse_installed, parse_updates, BrewPackage, BrewUpdate};
pub use upgrade::{parse_upgrade_plan, UpgradePlan, VersionChange};

/// Where Homebrew installs itself on Linux when nobody says otherwise.
pub const SHARED_BREW: &str = "/home/linuxbrew/.linuxbrew/bin/brew";

/// For questions. Generous, because the first one after an update may load the whole index.
const READ_TIMEOUT: Duration = Duration::from_secs(120);

/// For fetching the index, which is a download of some tens of megabytes.
const REFRESH_TIMEOUT: Duration = Duration::from_secs(600);

/// For changes. An upgrade may download for a long time, or build from source.
const CHANGE_TIMEOUT: Duration = Duration::from_secs(2 * 60 * 60);

/// Homebrew has two sorts of package, and the same name can exist in both.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PackageKind {
    /// A command-line tool or library.
    Formula,
    /// An application or font, taken as its publisher ships it.
    Cask,
}

impl PackageKind {
    fn flag(self) -> &'static str {
        match self {
            PackageKind::Formula => "--formula",
            PackageKind::Cask => "--cask",
        }
    }
}

/// One Homebrew installation, found on this machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Brew {
    binary: PathBuf,
}

impl Brew {
    /// Looks in the shared place, then in `~/.linuxbrew`. `None` means Homebrew is not here,
    /// which is a fact to state and not an error.
    #[must_use]
    pub fn find() -> Option<Self> {
        let mut candidates = vec![PathBuf::from(SHARED_BREW)];
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(Path::new(&home).join(".linuxbrew/bin/brew"));
        }
        Self::find_in(&candidates)
    }

    /// The first of `candidates` that is an absolute path to a file.
    #[must_use]
    pub fn find_in(candidates: &[PathBuf]) -> Option<Self> {
        candidates
            .iter()
            .find(|path| path.is_absolute() && path.is_file())
            .map(|path| Self {
                binary: path.clone(),
            })
    }

    /// The full path of the `brew` command.
    #[must_use]
    pub fn binary(&self) -> &Path {
        &self.binary
    }

    /// The folder everything is installed under: two levels above `bin/brew`.
    #[must_use]
    pub fn prefix(&self) -> &Path {
        self.binary
            .parent()
            .and_then(Path::parent)
            .unwrap_or(Path::new("/"))
    }

    fn cellar(&self) -> PathBuf {
        self.prefix().join("Cellar")
    }

    /// Runs brew and returns what it printed, or why it failed.
    fn run(&self, arguments: &[&str], budget: Duration) -> Result<String, String> {
        run_brew(&self.binary, arguments, budget)
    }
}

/// Whether `name` can be handed to brew.
///
/// Either a plain name or `user/tap/name`. Every part starts with a letter or a digit, so none
/// reads as an option, and none can be a path. Names ending like a file are refused because
/// brew would load the file.
///
/// # Errors
///
/// Returns the reason when the name is refused.
pub fn check_name(name: &str) -> Result<(), String> {
    let parts: Vec<&str> = name.split('/').collect();
    let good_part = |part: &&str| {
        part.as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"+._@-".contains(&b))
    };
    let lower = name.to_ascii_lowercase();
    let like_a_file = [".rb", ".json"].iter().any(|end| lower.ends_with(end));
    if name.len() <= 200
        && matches!(parts.len(), 1 | 3)
        && parts.iter().all(good_part)
        && !like_a_file
    {
        Ok(())
    } else {
        Err(format!("not a Homebrew package name: {name:?}"))
    }
}

/// Starts brew, as the user and never as root, with an argument list and no shell.
fn run_brew(binary: &Path, arguments: &[&str], budget: Duration) -> Result<String, String> {
    // The owner of this process, read without calling into libc.
    let owner = std::fs::metadata("/proc/self")
        .map_err(|error| format!("cannot tell which user this is: {error}"))?
        .uid();
    if owner == 0 {
        return Err("Homebrew is never run as root".to_string());
    }

    let mut command = system_command(binary);
    command
        .args(arguments)
        // Brew loads a package file from the current folder if one has the right name.
        .current_dir("/")
        .stdin(Stdio::null())
        .env("LC_ALL", "C")
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .env("HOMEBREW_NO_ANALYTICS", "1")
        .env("HOMEBREW_NO_ENV_HINTS", "1")
        .env("HOMEBREW_NO_ASK", "1")
        .env("HOMEBREW_NO_COLOR", "1")
        .env("HOMEBREW_NO_EMOJI", "1")
        // Both would remove things no preview showed.
        .env("HOMEBREW_NO_INSTALL_CLEANUP", "1")
        .env("HOMEBREW_NO_AUTOREMOVE", "1")
        // Some casks call sudo. This makes it fail at once: there is nowhere to type a
        // password, and brew must not get one through this app.
        .env("SUDO_ASKPASS", "/bin/false");

    let output = cleanux_concurrency::with_timeout(budget, move || command.output())
        .ok_or_else(|| {
            format!(
                "Homebrew has not answered after {} minutes and may still be working",
                budget.as_secs() / 60
            )
        })?
        .map_err(|error| format!("cannot run {}: {error}", binary.display()))?;

    let stderr = String::from_utf8_lossy(&output.stderr);
    // Without an index and without a network, brew 7.0.22 prints an error, then an empty list,
    // and exits with 0. Taken at its word, that would read as "nothing installed".
    let complained = stderr.lines().any(|line| line.starts_with("Error:"));
    if output.status.success() && !complained {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    Err(failure(&stderr, &output.status.to_string()))
}

/// The part of brew's complaint worth showing: from the first `Error:` on, without the
/// warnings that come before it.
fn failure(stderr: &str, status: &str) -> String {
    // Brew then quotes the whole curl command, a dozen lines of it.
    if stderr
        .lines()
        .any(|line| line.starts_with("Error: Failure while executing") && line.contains("/curl "))
    {
        return "Homebrew could not download what it needs".to_string();
    }
    let from = stderr
        .lines()
        .position(|line| line.starts_with("Error:"))
        .unwrap_or(0);
    let detail = stderr.lines().skip(from).collect::<Vec<_>>().join("\n");
    let detail = detail.trim();
    if detail.is_empty() {
        format!("Homebrew stopped with {status}")
    } else {
        format!("Homebrew failed: {detail}")
    }
}

/// Bytes a file or folder takes on disk. Links are not followed, and a file with several names
/// counts once. `None` if the path is not there.
fn bytes_on_disk(path: &Path) -> Option<u64> {
    fn add(path: &Path, seen: &mut std::collections::HashSet<(u64, u64)>) -> Option<u64> {
        let meta = std::fs::symlink_metadata(path).ok()?;
        if !meta.is_dir() && meta.nlink() > 1 && !seen.insert((meta.dev(), meta.ino())) {
            return Some(0);
        }
        let mut bytes = meta.blocks() * 512;
        if meta.is_dir() {
            for entry in std::fs::read_dir(path).into_iter().flatten().flatten() {
                bytes += add(&entry.path(), seen).unwrap_or(0);
            }
        }
        Some(bytes)
    }
    add(path, &mut std::collections::HashSet::new())
}
