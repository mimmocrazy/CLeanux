//! Reads what runs when the machine starts, from the three places that decide it.
//!
//! Three unrelated mechanisms all start things without being asked, and a stock desktop
//! presents none of them:
//!
//! - **XDG autostart** — `.desktop` files in `/etc/xdg/autostart` and `~/.config/autostart`,
//!   run at login by the desktop environment.
//! - **systemd user units** — started with the session, `systemctl --user`.
//! - **systemd system units** — started at boot, before anyone logs in.
//!
//! # Why almost none of this needs privilege
//!
//! `systemctl list-unit-files --output=json`, `systemctl show` and `systemd-analyze blame`
//! all answer an unprivileged caller, for both scopes. So the entire inventory — including
//! the real activation timings — is readable as the user. Writing is where they diverge: an
//! autostart entry is disabled by writing a file in the user's own directory, a user unit by
//! `systemctl --user disable`, and only a **system** unit needs root. That one goes through
//! `cleanux-helper`, which does not trust anything this crate produced.
//!
//! # On "startup impact"
//!
//! Every consumer optimiser shows a made-up *Impact: High* badge. This crate carries
//! [`Unit::activation_ms`] instead — the number `systemd-analyze blame` measured. It is a
//! real measurement of one real thing: how long the unit took to activate at the last boot.
//! It is **not** how much later the machine became usable, because units activate in
//! parallel, and for `Type=simple` units it is close to meaningless because systemd
//! considers them started the moment they are spawned. The UI says so rather than dressing
//! the number up as a verdict.
//!
//! # Structure
//!
//! Every `parse_*` function is pure and drives the tests from captured fixtures. The
//! functions that run `systemctl` or touch the filesystem are grouped at the end of the file
//! and are the only ones that do.

use cleanux_command::system_command;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// The `systemctl` binary, by absolute path. Never resolved through `PATH`.
pub const SYSTEMCTL_BINARY: &str = "/usr/bin/systemctl";

/// The `systemd-analyze` binary, by absolute path.
pub const SYSTEMD_ANALYZE_BINARY: &str = "/usr/bin/systemd-analyze";

/// Where the distribution puts autostart entries that apply to every user, when
/// `XDG_CONFIG_DIRS` says nothing else. This is the freedesktop default.
pub const DEFAULT_CONFIG_DIRS: &str = "/etc/xdg";

/// Upper bound on the units named in a single `systemctl show` invocation.
///
/// A desktop has a few hundred unit files, and an argument list has a limit. Chunking keeps
/// the call well clear of it without needing to know what the limit is.
const SHOW_CHUNK: usize = 96;

/// Which systemd manager a unit belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Scope {
    /// The system manager: starts at boot, before login, and changing it needs root.
    System,
    /// The user's own manager: starts with the session, and needs no privilege at all.
    User,
}

impl Scope {
    /// The flag `systemctl` wants for this scope.
    #[must_use]
    pub fn flag(self) -> &'static str {
        match self {
            Scope::System => "--system",
            Scope::User => "--user",
        }
    }
}

/// What systemd reports in `UnitFileState`, as a closed set plus an escape hatch.
///
/// Only [`UnitState::Enabled`] and [`UnitState::Disabled`] can be changed. The rest are
/// listed so the user can see them and understand why the switch is not offered — hiding a
/// unit because it is inconvenient to model would defeat the point of showing the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum UnitState {
    /// Has a symlink in a `.wants`/`.requires` directory: it starts on its own.
    Enabled,
    /// Installable but not currently linked in.
    Disabled,
    /// No `[Install]` section at all. It cannot be enabled or disabled; it exists to be
    /// pulled in by something else.
    Static,
    /// Symlinked to `/dev/null`: systemd refuses to start it by any route.
    Masked,
    /// Produced by a generator at boot, not backed by a file on disk.
    Generated,
    /// Another name for a different unit.
    Alias,
    /// Enablement is decided by one of its alternatives.
    Indirect,
    /// Anything systemd adds later. Carried through verbatim rather than guessed at.
    Other(String),
}

impl UnitState {
    /// Reads systemd's own spelling.
    #[must_use]
    pub fn parse(text: &str) -> Self {
        match text {
            "enabled" | "enabled-runtime" => UnitState::Enabled,
            "disabled" => UnitState::Disabled,
            "static" => UnitState::Static,
            "masked" | "masked-runtime" => UnitState::Masked,
            "generated" => UnitState::Generated,
            "alias" => UnitState::Alias,
            "indirect" => UnitState::Indirect,
            other => UnitState::Other(other.to_string()),
        }
    }

    /// Whether this state is one the enablement switch may act on.
    #[must_use]
    pub fn is_changeable(&self) -> bool {
        matches!(self, UnitState::Enabled | UnitState::Disabled)
    }
}

/// One systemd unit, as much of it as this feature needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Unit {
    /// The unit name, e.g. `cups.service`.
    pub id: String,
    /// systemd's own one-line description. Falls back to the id when there is none.
    pub description: String,
    /// Which manager it belongs to.
    pub scope: Scope,
    /// What `UnitFileState` says right now.
    pub state: UnitState,
    /// Whether it is running at this moment. Independent of `state`: disabling a unit does
    /// not stop it, and this is how the UI can say so truthfully.
    pub active: bool,
    /// The unit file backing it, when there is one.
    pub fragment_path: Option<String>,
    /// How long it took to activate at the last boot, in milliseconds.
    ///
    /// `None` means `systemd-analyze blame` did not mention it — usually because it never
    /// ran. Not "instant": a number we do not have is not a zero.
    pub activation_ms: Option<u64>,
    /// Sockets, paths and timers that start this unit on demand.
    ///
    /// A non-empty list is the honest answer to "will disabling this stop it?" — no.
    pub triggered_by: Vec<String>,
    /// Units that declare `Requires=` on this one and would break without it.
    pub required_by: Vec<String>,
    /// Whether the helper will refuse to touch it. Known before the user clicks, so the UI
    /// never offers an action that is going to be rejected.
    pub protected: bool,
}

/// Where an autostart entry came from, which decides what disabling it means.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AutostartSource {
    /// Only in `/etc/xdg/autostart`. Disabling it writes a shadow file in the user's config.
    System,
    /// Only in `~/.config/autostart`. The user's own; edited in place.
    User,
    /// In both: the user's copy already overrides the system one.
    Shadowed,
}

/// One `.desktop` entry that runs at login.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AutostartEntry {
    /// The file's basename, e.g. `orca-autostart.desktop`. Also the shadowing key.
    pub id: String,
    /// `Name=`, or the id when the file has none.
    pub name: String,
    /// `Exec=` verbatim — what will actually run, which is the part worth showing.
    pub exec: String,
    /// `Icon=`, unresolved: a theme icon name, or an absolute path when the file gives one.
    ///
    /// Kept separate from [`Self::icon_data_uri`] because this crate reads `.desktop` files and
    /// nothing else. Turning a name into pixels means walking the session's icon theme, which
    /// belongs to the caller that already does it for the process list.
    pub icon: Option<String>,
    /// The icon as an inline `data:` image, filled in by the caller after theme lookup.
    ///
    /// `None` covers three different situations — no `Icon=` line, a name no installed theme
    /// has, and "nobody asked for it" — and the UI treats all three the same way, by falling
    /// back to a monogram rather than to a generic placeholder that would claim more than it
    /// knows.
    pub icon_data_uri: Option<String>,
    /// Which of the two directories it was found in.
    pub source: AutostartSource,
    /// `Hidden=true` — the spec's "pretend this file does not exist".
    pub hidden: bool,
    /// `NoDisplay=true`. Not the same as hidden: it still runs, it just has no UI.
    pub no_display: bool,
    /// `OnlyShowIn=`, split on `;`. Non-empty means it runs only in those desktops.
    pub only_show_in: Vec<String>,
    /// `NotShowIn=`, split on `;`.
    pub not_show_in: Vec<String>,
}

impl AutostartEntry {
    /// Whether this entry applies to the desktop currently running.
    ///
    /// An entry restricted to KDE on a GNOME session is listed, but marked, rather than
    /// presented as something the user could usefully turn off.
    #[must_use]
    pub fn applies_to(&self, desktop: &str) -> bool {
        let matches = |list: &[String]| list.iter().any(|d| d.eq_ignore_ascii_case(desktop));

        if !self.only_show_in.is_empty() && !matches(&self.only_show_in) {
            return false;
        }
        !matches(&self.not_show_in)
    }
}

/// Everything the Startup tab shows, in one reply.
///
/// The three sources are scanned independently and none of them can mask the other two: a
/// permissions error reading `~/.config/autostart`, or a user manager that is not running,
/// must not look like "this machine has nothing here" (an empty `Vec`) and must not take the
/// other two sources down with it. `*_error` is `Some(message)` exactly when that source's own
/// scan failed — `#[serde(default)]` so a fixture built before this field existed still
/// deserialises as "no error", same convention as `UpdateReport::apt_error` in
/// `cleanux-updates`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct StartupReport {
    pub autostart: Vec<AutostartEntry>,
    /// Set when reading `~/.config/autostart` (or a system autostart directory) failed. An
    /// empty `autostart` with this still `None` means the scan ran and genuinely found nothing.
    #[serde(default)]
    pub autostart_error: Option<String>,
    pub user_units: Vec<Unit>,
    /// Same distinction as [`Self::autostart_error`], for `systemctl --user list-unit-files`.
    #[serde(default)]
    pub user_units_error: Option<String>,
    pub system_units: Vec<Unit>,
    /// Same distinction as [`Self::autostart_error`], for `systemctl list-unit-files`.
    #[serde(default)]
    pub system_units_error: Option<String>,
    /// The desktop this session is running, from `XDG_CURRENT_DESKTOP`. Empty when unset.
    pub desktop: String,
}

/// Splits a fallible scan into what [`StartupReport`] actually stores: the list on success (or
/// empty on failure — never inventing entries), and the failure's message kept alongside it
/// rather than discarded. Mirrors `cleanux_updates::split_result` — kept as its own copy here
/// rather than a shared dependency between the two crates for one generic function.
#[must_use]
pub fn split_result<T>(result: Result<Vec<T>, String>) -> (Vec<T>, Option<String>) {
    match result {
        Ok(items) => (items, None),
        Err(message) => (Vec::new(), Some(message)),
    }
}

/// One entry of `systemctl list-unit-files --output=json`.
#[derive(serde::Deserialize)]
struct UnitFileRow {
    unit_file: String,
    #[serde(default)]
    state: Option<String>,
}

/// Parses `systemctl list-unit-files --output=json` into the units it names.
///
/// Pure, so the tests drive it from a captured fixture. Malformed JSON is an error rather
/// than an empty list: "no units" and "I could not read the reply" are different answers and
/// must not look alike.
///
/// # Errors
///
/// Returns an error if `json` does not deserialize into the shape `systemctl` documents.
pub fn parse_unit_files(json: &str, scope: Scope) -> Result<Vec<Unit>, String> {
    let rows: Vec<UnitFileRow> = serde_json::from_str(json)
        .map_err(|error| format!("systemctl returned something unreadable: {error}"))?;

    Ok(rows
        .into_iter()
        .filter(|row| {
            let extension = Path::new(&row.unit_file).extension();
            extension.is_some_and(|ext| {
                ext.eq_ignore_ascii_case("service") || ext.eq_ignore_ascii_case("timer")
            })
        })
        .map(|row| {
            let state = UnitState::parse(row.state.as_deref().unwrap_or(""));
            Unit {
                protected: is_protected(&row.unit_file),
                description: row.unit_file.clone(),
                id: row.unit_file,
                scope,
                state,
                active: false,
                fragment_path: None,
                activation_ms: None,
                triggered_by: Vec::new(),
                required_by: Vec::new(),
            }
        })
        .collect())
}

/// Splits `systemctl show`'s output into one map per unit.
///
/// systemd separates the blocks with a blank line and writes `Key=Value`, with an empty
/// value for a property that has none. A line without `=` is skipped rather than guessed at.
#[must_use]
pub fn parse_show_blocks(text: &str) -> Vec<BTreeMap<String, String>> {
    let mut blocks = Vec::new();
    let mut current: BTreeMap<String, String> = BTreeMap::new();

    for line in text.lines() {
        let line = line.trim_end_matches('\r');

        if line.trim().is_empty() {
            if !current.is_empty() {
                blocks.push(std::mem::take(&mut current));
            }
            continue;
        }

        if let Some((key, value)) = line.split_once('=') {
            current.insert(key.to_string(), value.to_string());
        }
    }

    if !current.is_empty() {
        blocks.push(current);
    }

    blocks
}

/// Parses `systemd-analyze blame` into `(unit, milliseconds)`.
///
/// The four duration spellings systemd uses are `899us`, `412ms`, `56.182s` and
/// `1min 2.345s`. A line in none of those shapes is skipped: an unreadable timing is
/// reported as absent, never as zero, because zero would read as "this unit is free".
///
/// # Panics
///
/// Never in practice. The `expect` below runs only once the loop has already `continue`d
/// past any line with fewer than two fields, so `fields` always has at least two elements
/// and `split_last` always returns `Some`.
#[must_use]
pub fn parse_blame(text: &str) -> Vec<(String, u64)> {
    let mut timings = Vec::new();

    for line in text.lines() {
        let fields: Vec<&str> = line.split_whitespace().collect();
        if fields.len() < 2 {
            continue;
        }

        let (unit, durations) = fields.split_last().expect("checked non-empty above");

        let mut total_us: u64 = 0;
        let mut readable = true;
        for token in durations {
            if let Some(us) = parse_duration_us(token) {
                total_us = total_us.saturating_add(us);
            } else {
                readable = false;
                break;
            }
        }

        if readable {
            timings.push(((*unit).to_string(), total_us / 1_000));
        }
    }

    timings
}

/// One duration token from `blame`, in microseconds.
fn parse_duration_us(token: &str) -> Option<u64> {
    // Order matters: "ms" and "us" both end in "s", and "min" must be tried before either.
    let (number, multiplier) = if let Some(rest) = token.strip_suffix("min") {
        (rest, 60_000_000.0)
    } else if let Some(rest) = token.strip_suffix("ms") {
        (rest, 1_000.0)
    } else if let Some(rest) = token.strip_suffix("us") {
        (rest, 1.0)
    } else {
        (token.strip_suffix('s')?, 1_000_000.0)
    };

    let value: f64 = number.parse().ok()?;
    if !value.is_finite() || value < 0.0 {
        return None;
    }

    // Guarded above, and `as` between floats and integers has saturated (not wrapped or UB)
    // since Rust 1.45 — an implausibly long activation just saturates to u64::MAX instead of
    // misreporting a short one.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    Some((value * multiplier) as u64)
}

/// Parses a `.desktop` file's `[Desktop Entry]` group.
///
/// Only that group is read. A `[Desktop Action …]` group further down has its own `Name` and
/// `Exec`, and letting those overwrite the entry's own would misreport what runs at login.
/// Returns `None` when the file has no `[Desktop Entry]` group at all.
#[must_use]
pub fn parse_desktop_entry(text: &str, id: &str) -> Option<AutostartEntry> {
    let mut in_entry = false;
    let mut fields: BTreeMap<String, String> = BTreeMap::new();

    for line in text.lines() {
        let line = line.trim_end_matches('\r').trim();

        if line.starts_with('#') || line.is_empty() {
            continue;
        }

        if line.starts_with('[') {
            in_entry = line == "[Desktop Entry]";
            continue;
        }

        if !in_entry {
            continue;
        }

        if let Some((key, value)) = line.split_once('=') {
            let key = key.trim();
            // `Name[it]=…` is the Italian translation; the unlocalised key is the one that
            // identifies the entry, so localised variants are left alone.
            if key.contains('[') {
                continue;
            }
            fields.insert(key.to_string(), value.trim().to_string());
        }
    }

    if !in_entry && fields.is_empty() {
        return None;
    }

    let is_true = |key: &str| {
        fields
            .get(key)
            .is_some_and(|value| value.eq_ignore_ascii_case("true"))
    };
    let list = |key: &str| {
        fields
            .get(key)
            .map(|value| {
                value
                    .split(';')
                    .map(str::trim)
                    .filter(|part| !part.is_empty())
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default()
    };

    Some(AutostartEntry {
        name: fields
            .get("Name")
            .cloned()
            .unwrap_or_else(|| id.to_string()),
        exec: fields.get("Exec").cloned().unwrap_or_default(),
        // An empty `Icon=` is the same as no line at all: the spec allows it, and an empty
        // name would send the theme walker looking for a file called "".
        icon: fields
            .get("Icon")
            .map(String::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_string),
        icon_data_uri: None,
        id: id.to_string(),
        source: AutostartSource::System,
        hidden: is_true("Hidden"),
        no_display: is_true("NoDisplay"),
        only_show_in: list("OnlyShowIn"),
        not_show_in: list("NotShowIn"),
    })
}

/// Whether the helper will refuse to change this unit's enablement.
///
/// Delegates to the protocol crate so that the app and the root binary cannot drift: one
/// list, in the crate that defines the contract.
#[must_use]
pub fn is_protected(unit: &str) -> bool {
    cleanux_protocol::is_protected_unit(unit)
}

/// Sets one key inside the `[Desktop Entry]` group, adding it if it is not there.
///
/// Every other group and every comment is preserved byte for byte. The file belongs to the
/// user, not to `CLeanux`, and rewriting it wholesale would quietly discard anything it does
/// not model.
#[must_use]
pub fn set_desktop_key(text: &str, key: &str, value: &str) -> String {
    use std::fmt::Write;

    let mut out = String::with_capacity(text.len() + key.len() + value.len() + 2);
    let mut in_entry = false;
    let mut written = false;

    for line in text.lines() {
        let trimmed = line.trim();

        if trimmed.starts_with('[') {
            // Leaving the group without having found the key: add it at the end of it.
            if in_entry && !written {
                let _ = writeln!(out, "{key}={value}");
                written = true;
            }
            in_entry = trimmed == "[Desktop Entry]";
            out.push_str(line);
            out.push('\n');
            continue;
        }

        if in_entry && !written {
            if let Some((existing, _)) = trimmed.split_once('=') {
                if existing.trim() == key {
                    let _ = writeln!(out, "{key}={value}");
                    written = true;
                    continue;
                }
            }
        }

        out.push_str(line);
        out.push('\n');
    }

    if !written {
        let _ = writeln!(out, "{key}={value}");
    }

    out
}

/// The marker `CLeanux` writes into a shadow file it created itself.
///
/// It is what makes re-enabling safe: a shadow carrying this line is `CLeanux`'s own and can
/// be deleted outright, restoring the distribution's entry exactly. A user file without it
/// is edited in place instead, because deleting it would destroy something the user wrote.
pub const SHADOW_MARKER: &str = "# Written by CLeanux to hide this autostart entry.";

/// Rejects anything that is not a plain `.desktop` basename.
///
/// This value becomes a path, so it is checked before it is joined: no separator, no `..`,
/// no leading dot, and a bounded length.
///
/// # Errors
///
/// Returns an error if `id` is empty, longer than 255 characters, does not end in
/// `.desktop`, starts with a dot, or contains a character outside `[A-Za-z0-9._-]`.
pub fn validate_desktop_id(id: &str) -> Result<(), String> {
    if id.is_empty() {
        return Err("empty autostart id".to_string());
    }
    if id.len() > 255 {
        return Err(format!("autostart id too long: {} characters", id.len()));
    }
    if !id.ends_with(".desktop") {
        return Err(format!("{id:?} is not a .desktop entry"));
    }
    if id.starts_with('.') {
        return Err(format!("{id:?} must not start with a dot"));
    }
    if let Some(bad) = id
        .bytes()
        .find(|b| !(b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_')))
    {
        return Err(format!(
            "{id:?} contains a character that is not valid in an autostart id: {:?}",
            bad as char
        ));
    }
    if id.contains("..") {
        return Err(format!("{id:?} must not contain '..'"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------------------
// Everything below this line performs I/O. Everything above it is pure.
// ---------------------------------------------------------------------------------------

/// `~/.config`, honouring `XDG_CONFIG_HOME`. The tests point it at a temporary directory.
///
/// # Errors
///
/// Returns an error if `XDG_CONFIG_HOME` is unset or empty and `HOME` is also unset.
pub fn config_home() -> Result<PathBuf, String> {
    if let Ok(dir) = std::env::var("XDG_CONFIG_HOME") {
        if !dir.is_empty() {
            return Ok(PathBuf::from(dir));
        }
    }
    let home = std::env::var("HOME").map_err(|_| "HOME is not set".to_string())?;
    Ok(PathBuf::from(home).join(".config"))
}

/// `~/.config/autostart`.
///
/// # Errors
///
/// Returns an error under the same condition as [`config_home`].
pub fn user_autostart_dir() -> Result<PathBuf, String> {
    Ok(config_home()?.join("autostart"))
}

/// The system autostart directories, in the spec's preference order (first wins).
///
/// `XDG_CONFIG_DIRS` is honoured because the spec says so, not because the tests find it
/// convenient — a machine that sets it really does read its autostart entries from
/// somewhere other than `/etc/xdg`, and hard-coding the default would make `CLeanux` describe
/// a login that is not the one about to happen.
#[must_use]
pub fn system_autostart_dirs() -> Vec<PathBuf> {
    let configured = std::env::var("XDG_CONFIG_DIRS").unwrap_or_default();
    let dirs = if configured.trim().is_empty() {
        DEFAULT_CONFIG_DIRS.to_string()
    } else {
        configured
    };

    dirs.split(':')
        .filter(|dir| !dir.is_empty())
        .map(|dir| Path::new(dir).join("autostart"))
        .collect()
}

/// Reads both autostart directories and merges them by filename.
///
/// A user file shadows the system file of the same name — that is the spec's rule, and it is
/// also the mechanism this feature uses to disable a system entry.
///
/// # Errors
///
/// Returns an error if [`user_autostart_dir`] cannot be resolved. The system directories are
/// never fatal: a missing one is treated as empty by the directory reader.
pub fn scan_autostart() -> Result<Vec<AutostartEntry>, String> {
    let mut merged: BTreeMap<String, AutostartEntry> = BTreeMap::new();

    // Reversed: the spec's list is preference-ordered, so the *earlier* directory must be the
    // one left standing after the merge.
    for dir in system_autostart_dirs().iter().rev() {
        for entry in read_autostart_dir(dir) {
            merged.insert(entry.id.clone(), entry);
        }
    }

    let user_dir = user_autostart_dir()?;
    for mut entry in read_autostart_dir(&user_dir) {
        entry.source = if merged.contains_key(&entry.id) {
            AutostartSource::Shadowed
        } else {
            AutostartSource::User
        };
        merged.insert(entry.id.clone(), entry);
    }

    Ok(merged.into_values().collect())
}

/// Every readable `.desktop` file in one directory. A missing directory is empty, not an
/// error: plenty of machines have no `~/.config/autostart` at all.
fn read_autostart_dir(dir: &Path) -> Vec<AutostartEntry> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut found = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(id) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if !id.ends_with(".desktop") {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        if let Some(parsed) = parse_desktop_entry(&text, id) {
            found.push(parsed);
        }
    }

    found
}

/// Hides or un-hides one autostart entry, always by writing inside the user's own config.
///
/// Hiding a system entry writes a shadow copy carrying [`SHADOW_MARKER`] and `Hidden=true`.
/// Un-hiding deletes that shadow, which restores the distribution's entry exactly rather
/// than leaving a near-copy behind. A file the user wrote themselves is edited in place in
/// both directions, never deleted.
///
/// Returns the path it wrote or removed, so the caller can tell the user which file changed.
///
/// # Errors
///
/// Returns an error if `id` fails [`validate_desktop_id`], if the user autostart directory
/// cannot be resolved or created, if hiding needs a system entry to shadow and none exists
/// with that id, or if the filesystem write or removal itself fails.
pub fn set_autostart_hidden(id: &str, hidden: bool) -> Result<PathBuf, String> {
    validate_desktop_id(id)?;

    let dir = user_autostart_dir()?;
    let user_path = dir.join(id);

    let existing = std::fs::read_to_string(&user_path).ok();
    let is_our_shadow = existing
        .as_deref()
        .is_some_and(|text| text.contains(SHADOW_MARKER));

    if !hidden && is_our_shadow {
        std::fs::remove_file(&user_path)
            .map_err(|e| format!("could not remove {}: {e}", user_path.display()))?;
        return Ok(user_path);
    }

    let body = if let Some(text) = existing {
        set_desktop_key(&text, "Hidden", if hidden { "true" } else { "false" })
    } else {
        let source = system_autostart_dirs()
            .iter()
            .find_map(|dir| std::fs::read_to_string(dir.join(id)).ok())
            .ok_or_else(|| {
                format!("could not find a system autostart entry named {id} to shadow")
            })?;
        let shadowed = set_desktop_key(&source, "Hidden", if hidden { "true" } else { "false" });
        format!("{SHADOW_MARKER}\n{shadowed}")
    };

    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    std::fs::write(&user_path, body)
        .map_err(|e| format!("could not write {}: {e}", user_path.display()))?;

    Ok(user_path)
}

/// The full inventory for one scope: unit files, their properties, and their timings.
///
/// # Errors
///
/// Returns an error if `systemctl list-unit-files` cannot be run or its output cannot be
/// parsed. Failures while attaching properties or timings are not fatal: the inventory is
/// still returned, with those annotations left at their defaults.
pub fn scan_units(scope: Scope) -> Result<Vec<Unit>, String> {
    let listing = run_systemctl(&[
        scope.flag(),
        "list-unit-files",
        "--type=service",
        "--type=timer",
        "--output=json",
        "--no-pager",
    ])?;

    let mut units = parse_unit_files(&listing, scope)?;
    attach_properties(&mut units, scope);
    attach_timings(&mut units, scope);

    Ok(units)
}

/// Fills in description, active state, fragment path and the two dependency lists.
///
/// A failure here is deliberately not fatal: the inventory is still worth showing without
/// the annotations, and a unit that `show` refused to describe simply keeps its defaults.
fn attach_properties(units: &mut [Unit], scope: Scope) {
    let mut properties: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();

    for chunk in units.chunks(SHOW_CHUNK) {
        // A bare template like `autovt@.service` has no instance, so `show` rejects the whole
        // invocation. Excluded here rather than allowed to take the chunk down with it.
        let names: Vec<&str> = chunk
            .iter()
            .map(|unit| unit.id.as_str())
            .filter(|id| !id.contains("@."))
            .collect();
        if names.is_empty() {
            continue;
        }

        let mut args = vec![
            scope.flag(),
            "show",
            "-p",
            "Id,Description,UnitFileState,ActiveState,FragmentPath,TriggeredBy,RequiredBy",
            "--no-pager",
        ];
        args.extend_from_slice(&names);

        let Ok(text) = run_systemctl(&args) else {
            continue;
        };

        for block in parse_show_blocks(&text) {
            if let Some(id) = block.get("Id") {
                properties.insert(id.clone(), block);
            }
        }
    }

    for unit in units.iter_mut() {
        let Some(block) = properties.get(&unit.id) else {
            continue;
        };
        let list = |key: &str| {
            block
                .get(key)
                .map(|value| {
                    value
                        .split_whitespace()
                        .map(str::to_string)
                        .collect::<Vec<String>>()
                })
                .unwrap_or_default()
        };

        if let Some(description) = block.get("Description") {
            if !description.is_empty() {
                unit.description = description.clone();
            }
        }
        unit.active = block.get("ActiveState").is_some_and(|s| s == "active");
        unit.fragment_path = block
            .get("FragmentPath")
            .filter(|path| !path.is_empty())
            .cloned();
        unit.triggered_by = list("TriggeredBy");
        unit.required_by = list("RequiredBy");
    }
}

/// Attaches the activation time `systemd-analyze blame` measured, where there is one.
fn attach_timings(units: &mut [Unit], scope: Scope) {
    let mut args = vec![];
    if scope == Scope::User {
        args.push("--user");
    }
    args.push("blame");
    args.push("--no-pager");

    let Ok(output) = system_command(SYSTEMD_ANALYZE_BINARY)
        .args(&args)
        .env("LC_ALL", "C")
        .output()
    else {
        return;
    };
    if !output.status.success() {
        return;
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let timings: BTreeMap<String, u64> = parse_blame(&text).into_iter().collect();

    for unit in units.iter_mut() {
        unit.activation_ms = timings.get(&unit.id).copied();
    }
}

/// Enables or disables a **user** unit. No privilege, no polkit prompt, fixed argv.
///
/// # Errors
///
/// Returns an error if `id` fails [`cleanux_protocol::validate_unit_name`], if `systemctl`
/// cannot be run, or if it exits non-zero.
pub fn set_user_unit_enabled(id: &str, enabled: bool) -> Result<(), String> {
    cleanux_protocol::validate_unit_name(id)?;

    let verb = if enabled { "enable" } else { "disable" };
    let output = system_command(SYSTEMCTL_BINARY)
        .arg("--user")
        .arg(verb)
        .arg(id)
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("cannot run {SYSTEMCTL_BINARY}: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("systemctl {verb} failed: {}", stderr.trim()));
    }

    Ok(())
}

/// Runs `systemctl` with a fixed binary path and an argv array. Never a shell.
fn run_systemctl(args: &[&str]) -> Result<String, String> {
    let output = system_command(SYSTEMCTL_BINARY)
        .args(args)
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("cannot run {SYSTEMCTL_BINARY}: {e}"))?;

    // `list-unit-files` and `show` both exit non-zero in situations where the output is
    // still complete and correct, so the status is not treated as fatal on its own; empty
    // output is what actually means failure.
    let text = String::from_utf8_lossy(&output.stdout).to_string();
    if text.trim().is_empty() && !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("systemctl failed: {}", stderr.trim()));
    }

    Ok(text)
}

/// Whether `systemctl` is present at all. Nothing here works without it. `is_file` rather
/// than `exists`: a directory left behind at the expected path is not a binary, and must not
/// read as one being available — same reasoning as every other crate's `binary_available`.
#[must_use]
pub fn systemd_available() -> bool {
    Path::new(SYSTEMCTL_BINARY).is_file()
}

/// The desktop environment this session reports, e.g. `GNOME`. Empty when unset.
#[must_use]
pub fn current_desktop() -> String {
    std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default()
}
