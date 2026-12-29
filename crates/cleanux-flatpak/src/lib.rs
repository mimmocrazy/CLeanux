//! Finds Flatpak runtimes that no installed application still depends on.
//!
//! Flatpak applications ship against shared runtimes — `org.freedesktop.Platform`,
//! `org.kde.Platform`, `org.freedesktop.Sdk` and their extensions. When the last
//! application using one is removed, or an application moves to a newer branch, the old
//! runtime stays installed. Each is between a few hundred megabytes and about two
//! gigabytes, and nothing in a desktop session ever mentions them.
//!
//! # Flatpak stays the authority on "unused"
//!
//! It is tempting to compute the unused set here: list the runtimes, list what each
//! application declares, subtract. That is wrong, and measurably so — `flatpak list
//! --app-runtime=REF` does not account for **extension** refs such as
//! `org.freedesktop.Platform.GL.default` or `.codecs-extra`, which are pulled in as
//! related refs rather than declared dependencies. Recomputing the set ourselves would
//! label those extensions as orphans and offer to delete something still in use.
//!
//! So the unused set always comes from flatpak itself. This crate runs flatpak's own
//! command and reads what it says.
//!
//! # Two installations, two privilege levels
//!
//! `--user` lives in `~/.local/share/flatpak` and belongs to the user, so this crate
//! cleans it directly with no polkit prompt and no involvement from `cleanux-helper`.
//! `--system` lives in `/var/lib/flatpak` and is root-owned, so it goes through the
//! helper's [`CleanSystemFlatpak`](../cleanux_protocol/enum.Action.html) action.

use cleanux_command::system_command;
use std::path::Path;

use cleanux_concurrency::fan_out;

use serde::Serialize;

/// The `flatpak` binary, invoked by absolute path so a poisoned `PATH` cannot redirect it.
pub const FLATPAK_BINARY: &str = "/usr/bin/flatpak";

/// Which of flatpak's two installations a ref lives in.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Installation {
    /// `~/.local/share/flatpak` — the user's own, cleaned without elevation.
    User,
    /// `/var/lib/flatpak` — root-owned, cleaned through the privileged helper.
    System,
}

impl Installation {
    /// The flatpak flag selecting this installation.
    #[must_use]
    pub fn flag(&self) -> &'static str {
        match self {
            Installation::User => "--user",
            Installation::System => "--system",
        }
    }

    /// A word for the UI.
    #[must_use]
    pub fn label(&self) -> &'static str {
        match self {
            Installation::User => "user",
            Installation::System => "system",
        }
    }
}

/// A runtime flatpak reports as no longer needed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct UnusedRef {
    /// The application ID, e.g. `org.freedesktop.Platform.GL.default`.
    pub id: String,
    /// The branch, e.g. `25.08`. Empty if flatpak did not print one.
    pub branch: String,
    /// Which installation it is in.
    pub installation: Installation,
    /// Bytes on disk, when a size lookup found this ref. `None` rather than a guess: an
    /// invented number in a screen whose whole job is to be trusted is worse than a blank.
    pub size_bytes: Option<u64>,
}

impl UnusedRef {
    /// `id/branch` — how flatpak names a ref in prose, and what the UI shows.
    #[must_use]
    pub fn display_ref(&self) -> String {
        if self.branch.is_empty() {
            self.id.clone()
        } else {
            format!("{}/{}", self.id, self.branch)
        }
    }
}

/// Everything the unused scan found, across both installations.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct FlatpakReport {
    pub user: Vec<UnusedRef>,
    pub system: Vec<UnusedRef>,
}

/// Extracts refs from whatever flatpak printed when asked what is unused.
///
/// Two shapes are accepted, because flatpak's output depends on which command produced it:
///
/// 1. A **transaction table**, which is what `flatpak uninstall --unused` prints before its
///    confirmation prompt:
///
///    ```text
///            ID                                   Branch     Op
///     1. [-] org.freedesktop.Platform.GL.default  25.08      r
///    ```
///
///    Read through a pipe, as here, it has no header, tabs between the columns, and the
///    `[-]` column blank until flatpak starts working on the row.
///
/// 2. A **plain ref list**, tab-separated, as `flatpak list --columns=ref` produces:
///    `org.freedesktop.Sdk/x86_64/25.08`.
///
/// Anything else — a prompt line, a blank line, a header, a "Nothing unused" message — is
/// skipped rather than turned into a phantom ref. Unparseable output therefore yields an
/// empty list, which the caller must distinguish from a failed command by the exit status,
/// never by the emptiness.
#[must_use]
pub fn parse_unused_refs(output: &str, installation: Installation) -> Vec<UnusedRef> {
    let mut refs = Vec::new();

    for line in output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        if let Some(found) = parse_transaction_row(trimmed, installation) {
            refs.push(found);
            continue;
        }
        if let Some(found) = parse_ref_string(trimmed, installation) {
            refs.push(found);
        }
    }

    refs
}

/// One numbered row of a flatpak transaction table, e.g. ` 1. [-] org.kde.Platform  5.15  r`,
/// with or without the `[-]`.
fn parse_transaction_row(line: &str, installation: Installation) -> Option<UnusedRef> {
    let fields: Vec<&str> = line.split_whitespace().collect();
    // The row index: digits followed by a dot. This is what distinguishes a transaction row
    // from a header or a stray line of prose.
    let index = fields.first()?.strip_suffix('.')?;
    if index.is_empty() || !index.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    // The operation marker flatpak draws in the second column, once it has something to say.
    let columns = &fields[1..];
    let columns = match columns.first() {
        Some(marker) if marker.starts_with('[') => &columns[1..],
        // Without it, what tells a row from a sentence is the operation at the end: `r`, removal.
        _ if columns.last() == Some(&"r") => columns,
        _ => return None,
    };

    let id = *columns.first()?;
    if !is_plausible_ref_id(id) {
        return None;
    }
    // The branch column, when present. The last field is the Op letter, so a branch only
    // exists if there is something between the id and it.
    let branch = if columns.len() >= 3 { columns[1] } else { "" };

    Some(UnusedRef {
        id: id.to_string(),
        branch: branch.to_string(),
        installation,
        size_bytes: None,
    })
}

/// A bare `id/arch/branch` ref, as `flatpak list --columns=ref` prints one per line.
fn parse_ref_string(line: &str, installation: Installation) -> Option<UnusedRef> {
    // Tab-separated when more columns were requested; the ref is always the first.
    let first = line.split('\t').next()?.trim();
    let parts: Vec<&str> = first.split('/').collect();
    if parts.len() != 3 {
        return None;
    }
    if !is_plausible_ref_id(parts[0]) {
        return None;
    }

    Some(UnusedRef {
        id: parts[0].to_string(),
        branch: parts[2].to_string(),
        installation,
        size_bytes: None,
    })
}

/// Whether a token looks like a flatpak application ID.
///
/// Flatpak IDs are reverse-DNS: at least two dot-separated components, each starting with a
/// letter, made of letters, digits, `-` and `_`. Deliberately strict — this is the check
/// that stops a word of English prose in flatpak's output from being listed to the user as
/// something about to be deleted.
fn is_plausible_ref_id(token: &str) -> bool {
    let components: Vec<&str> = token.split('.').collect();
    if components.len() < 2 {
        return false;
    }
    components.iter().all(|component| {
        !component.is_empty()
            && component.as_bytes()[0].is_ascii_alphabetic()
            && component
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    })
}

/// Parses `flatpak list --columns=ref,size` output into (ref-with-branch, bytes) pairs.
///
/// Flatpak prints sizes for humans (`1.7 GB`, `744.4 kB`), so this converts back. It is a
/// display aid only: nothing decides what to delete based on a size.
#[must_use]
pub fn parse_ref_sizes(output: &str) -> Vec<(String, u64)> {
    let mut sizes = Vec::new();

    for line in output.lines() {
        let mut fields = line.split('\t');
        let (Some(reference), Some(size)) = (fields.next(), fields.next()) else {
            continue;
        };
        let parts: Vec<&str> = reference.trim().split('/').collect();
        if parts.len() != 3 {
            continue;
        }
        if let Some(bytes) = parse_human_size(size.trim()) {
            sizes.push((format!("{}/{}", parts[0], parts[2]), bytes));
        }
    }

    sizes
}

/// Converts flatpak's human-readable size back to bytes. `None` when it is not a size.
///
/// Flatpak uses SI units via `GLib`'s `g_format_size`, so `kB` is 1000 bytes, not 1024.
fn parse_human_size(text: &str) -> Option<u64> {
    // Any white space: recent versions separate the two with a no-break space.
    let (number, unit) = text.split_once(char::is_whitespace)?;
    let value: f64 = number.replace(',', ".").parse().ok()?;
    let multiplier: f64 = match unit {
        "bytes" | "byte" | "B" => 1.0,
        "kB" => 1_000.0,
        "MB" => 1_000_000.0,
        "GB" => 1_000_000_000.0,
        "TB" => 1_000_000_000_000.0,
        _ => return None,
    };
    let bytes = value * multiplier;
    if bytes.is_finite() && bytes >= 0.0 {
        // Guarded above, and `as` between floats and integers has saturated (not wrapped or
        // UB) since Rust 1.45 — an implausibly huge size just saturates to u64::MAX instead
        // of misreporting a small one.
        #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
        Some(bytes as u64)
    } else {
        None
    }
}

/// Fills in `size_bytes` on each ref from a `flatpak list --columns=ref,size` table.
pub fn attach_sizes(refs: &mut [UnusedRef], sizes: &[(String, u64)]) {
    for entry in refs.iter_mut() {
        let key = entry.display_ref();
        entry.size_bytes = sizes
            .iter()
            .find(|(reference, _)| *reference == key)
            .map(|(_, bytes)| *bytes);
    }
}

/// Parses `flatpak list --app --columns=application` output into installed app IDs.
///
/// `--app` restricts flatpak's own listing to applications, excluding runtimes — a runtime is
/// never what `~/.var/app/<id>` is keyed on. Each line is checked with the same
/// [`is_plausible_ref_id`] filter the ref parsers above use, so an unexpected header row or a
/// stray diagnostic line is silently dropped rather than trusted as an installed app — the
/// same "garbled input yields an empty list, never a panic and never a phantom entry"
/// discipline this crate already holds itself to.
#[must_use]
pub fn parse_installed_app_ids(output: &str) -> Vec<String> {
    output
        .lines()
        .map(str::trim)
        .filter(|line| is_plausible_ref_id(line))
        .map(str::to_string)
        .collect()
}

/// Runs `flatpak list --app --columns=application` for one installation — Phase 25B's source
/// for "is this app ID still installed," used to tell a leftover `~/.var/app/<id>` from an
/// active one's own data.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be spawned, or exits with a non-zero status.
pub fn list_installed_app_ids(installation: Installation) -> Result<Vec<String>, String> {
    let output = run_flatpak(&[
        "list",
        "--app",
        installation.flag(),
        "--columns=application",
    ])?;
    Ok(parse_installed_app_ids(&output))
}

/// One installed Flatpak application — what Phase 33's unified uninstaller offers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FlatpakAppInfo {
    /// The application ID, e.g. `org.mozilla.firefox`. What `flatpak uninstall` takes.
    pub app_id: String,
    /// The human-readable name flatpak's metadata carries, e.g. `Firefox`. Empty if flatpak
    /// printed none.
    pub name: String,
    /// The application's own version string, e.g. `152.0.5`. Empty if flatpak printed none
    /// — not every app declares one.
    pub version: String,
    /// Bytes on disk, when flatpak reported a parseable size. `None` rather than a guess.
    pub size_bytes: Option<u64>,
    /// Which installation it is in.
    pub installation: Installation,
}

/// Parses `flatpak list --app --columns=application,name,version,size` output into one entry
/// per installed application.
///
/// Same discipline as [`parse_installed_app_ids`]: a line whose application-ID column does
/// not look like a real Flatpak app ID is dropped rather than trusted, so a header row or a
/// stray diagnostic line never becomes a phantom entry.
#[must_use]
pub fn parse_installed_apps(output: &str, installation: Installation) -> Vec<FlatpakAppInfo> {
    let mut apps = Vec::new();

    for line in output.lines() {
        let mut fields = line.split('\t');
        let (Some(app_id), Some(name), Some(version), Some(size)) =
            (fields.next(), fields.next(), fields.next(), fields.next())
        else {
            continue;
        };

        let app_id = app_id.trim();
        if !is_plausible_ref_id(app_id) {
            continue;
        }

        apps.push(FlatpakAppInfo {
            app_id: app_id.to_string(),
            name: name.trim().to_string(),
            version: version.trim().to_string(),
            size_bytes: parse_human_size(size.trim()),
            installation,
        });
    }

    apps
}

/// Runs `flatpak list --app --columns=application,name,version,size` for one installation —
/// the unified uninstaller's source for what Flatpak apps exist to remove.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be spawned, or exits with a non-zero status.
pub fn list_installed_apps(installation: Installation) -> Result<Vec<FlatpakAppInfo>, String> {
    let output = run_flatpak(&[
        "list",
        "--app",
        installation.flag(),
        "--columns=application,name,version,size",
    ])?;
    Ok(parse_installed_apps(&output, installation))
}

/// Uninstalls one application from one installation.
///
/// `--noninteractive -y` for the same reason [`uninstall_unused_user`] uses them: the user
/// has already confirmed in the app's own dialog, and a second prompt on a terminal nobody is
/// watching would hang rather than ask.
///
/// Called directly, unprivileged, only for [`Installation::User`]. `cleanux-helper` does not
/// link this crate at all — keeping the root binary's dependency footprint minimal is an
/// existing project convention (see [`crate`]-level docs' sibling, `clean_system_flatpak`'s
/// own helper handler) — so [`Installation::System`] is never passed here; the helper
/// re-implements the equivalent `flatpak uninstall --system` call itself, re-validating the
/// app_id and re-confirming it is actually installed immediately before running it.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be spawned, or exits with a non-zero status.
pub fn uninstall_app(installation: Installation, app_id: &str) -> Result<(), String> {
    run_flatpak(&[
        "uninstall",
        installation.flag(),
        "--noninteractive",
        "-y",
        app_id,
    ])?;
    Ok(())
}

/// Asks flatpak which refs in one installation are unused, without removing anything.
///
/// # Why it runs the uninstall command
///
/// `flatpak uninstall` has no `--dry-run`, `--no-act` or `--show-details` flag — verified
/// against `flatpak uninstall --help` on 1.16.6. What it does have is a confirmation
/// prompt: it prints the transaction it intends to perform, then asks. Running it with
/// **stdin closed** means the prompt reads EOF and the transaction is abandoned, so the
/// table is printed and nothing is removed.
///
/// Two properties make this safe to rely on rather than clever: the command is fixed argv
/// with no caller data in it, and only **stdout** is parsed, so a diagnostic on stderr can
/// never be shown to the user as a runtime about to be deleted.
///
/// # Errors
///
/// Returns an error if the `flatpak` binary cannot be spawned, or fails without printing
/// anything on stdout. A non-zero status alone is not an error — the EOF-declined prompt makes it
/// the expected outcome — and a failure to look up sizes afterward is absorbed rather than propagated.
pub fn preview_unused(installation: Installation) -> Result<Vec<UnusedRef>, String> {
    let output = system_command(FLATPAK_BINARY)
        .args(["uninstall", "--unused", installation.flag()])
        .stdin(std::process::Stdio::null())
        .env("LC_ALL", "C")
        .output()
        .map_err(|error| format!("cannot run {FLATPAK_BINARY}: {error}"))?;

    // A non-zero status is the *expected* outcome here — the prompt was declined by EOF.
    // What matters is the table printed before it.
    let text = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() && text.trim().is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("flatpak failed: {}", stderr.trim()));
    }
    let mut refs = parse_unused_refs(&text, installation);

    // Sizes are a display aid and their absence must not fail the scan.
    if let Ok(sizes) = list_ref_sizes(installation) {
        attach_sizes(&mut refs, &sizes);
    }

    Ok(refs)
}

/// Previews both installations.
///
/// A failure in one is not allowed to hide the other: a machine may well have a system
/// installation and no user one, and reporting nothing at all because of that would tell
/// the user their disk is clean when it is not.
///
/// # Errors
///
/// Returns the reason when neither installation could be read.
pub fn scan_unused() -> Result<FlatpakReport, String> {
    let installations = [Installation::User, Installation::System];
    let mut results = fan_out(&installations, 2, |installation| {
        preview_unused(*installation)
    })
    .into_iter();
    let mut next = || results.next().unwrap_or_else(|| Ok(Vec::new()));

    match (next(), next()) {
        (Err(reason), Err(_)) => Err(reason),
        (user, system) => Ok(FlatpakReport {
            user: user.unwrap_or_default(),
            system: system.unwrap_or_default(),
        }),
    }
}

/// Runs `flatpak list --columns=ref,size` for one installation.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be spawned, or exits with a non-zero status.
pub fn list_ref_sizes(installation: Installation) -> Result<Vec<(String, u64)>, String> {
    let output = run_flatpak(&["list", installation.flag(), "--columns=ref,size"])?;
    Ok(parse_ref_sizes(&output))
}

/// Removes every unused runtime from the **user** installation.
///
/// Fixed argv, no shell, and no caller data anywhere in it — the same discipline the
/// privileged helper follows, kept here even though this side is unprivileged, because the
/// habit is what makes the helper's version obviously correct rather than exceptional.
///
/// `--noninteractive -y` because the user has already confirmed in the app's own dialog;
/// a second prompt on a terminal nobody is looking at would hang instead of asking.
///
/// # Errors
///
/// Returns an error if `flatpak` cannot be spawned, or exits with a non-zero status.
pub fn uninstall_unused_user() -> Result<String, String> {
    run_flatpak(&["uninstall", "--unused", "--user", "--noninteractive", "-y"])
}

/// Runs flatpak with a fixed argument list and returns stdout.
fn run_flatpak(args: &[&str]) -> Result<String, String> {
    let output = system_command(FLATPAK_BINARY)
        .args(args)
        .env("LC_ALL", "C")
        .output()
        .map_err(|error| format!("cannot run {FLATPAK_BINARY}: {error}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        return Err(if detail.is_empty() {
            format!("flatpak exited with {}", output.status)
        } else {
            format!("flatpak failed: {detail}")
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Whether flatpak is installed on this machine.
///
/// Phase 4's graceful-degradation rule: a missing binary is a fact the UI states, not an
/// error it raises.
#[must_use]
pub fn flatpak_available() -> bool {
    binary_available(Path::new(FLATPAK_BINARY))
}

/// Whether a given binary path exists as a regular file. Split out so the tests can point at
/// a temp directory instead of asserting things about the machine running them. `is_file`
/// rather than `exists` on purpose: a directory left behind at the expected path is not a
/// binary, and must not read as one being available.
#[must_use]
pub fn binary_available(path: &Path) -> bool {
    path.is_file()
}
