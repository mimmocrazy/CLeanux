//! Turning `.desktop` files into real application names and icons.
//!
//! This is what separates "claude-desktop" from "Claude", and the reason a user sees an
//! application list rather than a list of executables.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// One parsed desktop entry.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DesktopEntry {
    /// The desktop id: file name without `.desktop`, e.g. `com.anthropic.Claude`.
    pub id: String,
    pub name: String,
    pub icon: Option<String>,
    /// First token of `Exec`, with field codes like `%U` removed.
    pub exec_binary: Option<String>,
    pub startup_wm_class: Option<String>,
    /// Entries marked `NoDisplay` are plumbing, not applications the user launched.
    pub no_display: bool,
}

/// An index of the desktop entries on the system, searchable by the signals we can
/// recover from a running process.
#[derive(Debug, Default, Clone)]
pub struct DesktopIndex {
    entries: HashMap<String, DesktopEntry>,
    wm_classes: HashMap<String, String>,
    exec_binaries: HashMap<String, String>,
}

impl DesktopIndex {
    /// Builds an index from directories in ascending precedence order: later directories
    /// override earlier ones.
    ///
    /// Callers pass XDG order (system dirs first, the user's own last) so a user's
    /// override of a system entry wins, as the spec requires. Missing directories are
    /// skipped rather than being an error: a machine without Flatpak simply has no Flatpak
    /// entries.
    #[must_use]
    pub fn from_dirs(dirs: &[PathBuf]) -> Self {
        let mut index = DesktopIndex::default();

        for dir in dirs {
            let Ok(entries) = std::fs::read_dir(dir) else {
                continue;
            };

            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().and_then(|e| e.to_str()) != Some("desktop") {
                    continue;
                }
                let Ok(text) = std::fs::read_to_string(&path) else {
                    continue;
                };
                let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                    continue;
                };
                if let Some(parsed) = parse_desktop_entry(id, &text) {
                    index.insert(parsed);
                }
            }
        }

        index
    }

    pub fn insert(&mut self, entry: DesktopEntry) {
        if let Some(class) = &entry.startup_wm_class {
            self.wm_classes.insert(class.clone(), entry.id.clone());
        }
        if let Some(binary) = &entry.exec_binary {
            self.exec_binaries.insert(binary.clone(), entry.id.clone());
        }
        self.entries.insert(entry.id.clone(), entry);
    }

    #[must_use]
    pub fn by_id(&self, id: &str) -> Option<&DesktopEntry> {
        self.entries.get(id)
    }

    #[must_use]
    pub fn by_wm_class(&self, class: &str) -> Option<&DesktopEntry> {
        self.entries.get(self.wm_classes.get(class)?)
    }

    /// Looks an entry up by snap name.
    ///
    /// A snap's desktop files are written by snapd as `<snap>_<app>.desktop`, so the id is
    /// never the snap name on its own — Visual Studio Code's is `code_code`. Grouping keys
    /// snap processes by the snap name, which is why nothing here matched them before and
    /// every snap on the system arrived with no icon.
    ///
    /// `<name>_<name>` is tried first because the convention is that a snap's principal app
    /// shares the snap's name. A snap whose app is called something else
    /// (`firmware-updater_firmware-updater-app`) falls back to the lexicographically first
    /// entry under the `<name>_` prefix — first by name rather than first encountered, since
    /// the map's iteration order is not stable and an icon that changed between refreshes
    /// would be worse than one that is merely a guess.
    ///
    /// `NoDisplay` entries are skipped in both branches. Snaps ship plenty of them — URL
    /// handlers, update notifiers — and they are plumbing rather than the application.
    #[must_use]
    pub fn by_snap(&self, name: &str) -> Option<&DesktopEntry> {
        if name.is_empty() {
            return None;
        }

        let principal = self.entries.get(&format!("{name}_{name}"));
        if let Some(entry) = principal.filter(|entry| !entry.no_display) {
            return Some(entry);
        }

        let prefix = format!("{name}_");
        let id = self
            .entries
            .iter()
            .filter(|(id, entry)| id.starts_with(&prefix) && !entry.no_display)
            .map(|(id, _)| id)
            .min()?;
        self.entries.get(id)
    }

    /// Looks an entry up by executable name, e.g. `claude-desktop` for
    /// `/usr/lib/claude-desktop/claude-desktop`.
    #[must_use]
    pub fn by_executable(&self, exe: &Path) -> Option<&DesktopEntry> {
        let binary = exe.file_name()?.to_str()?;
        self.entries.get(self.exec_binaries.get(binary)?)
    }

    #[must_use]
    pub fn len(&self) -> usize {
        self.entries.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Iterates over every entry the index holds, in no particular order.
    ///
    /// Every other lookup answers "what is the entry for this one signal"; this is for a
    /// caller that instead needs the whole set — Phase 33's apt-app scan builds a
    /// system-directory-only index and then walks every entry in it, rather than looking
    /// one up at a time.
    pub fn entries(&self) -> impl Iterator<Item = &DesktopEntry> {
        self.entries.values()
    }
}

/// Parses a `.desktop` file, reading only the `[Desktop Entry]` group.
///
/// Action groups such as `[Desktop Action new-window]` carry their own `Name` and `Exec`
/// keys; reading past the first group would pick up "New chat" as the application name for
/// Claude, which is precisely the kind of wrong-but-plausible label this phase exists to
/// eliminate.
pub fn parse_desktop_entry(id: &str, text: &str) -> Option<DesktopEntry> {
    let mut in_main_group = false;
    let mut name = None;
    let mut icon = None;
    let mut exec = None;
    let mut startup_wm_class = None;
    let mut no_display = false;

    for line in text.lines() {
        let line = line.trim();

        if line.starts_with('[') {
            // Stop at the first group after [Desktop Entry].
            if in_main_group {
                break;
            }
            in_main_group = line == "[Desktop Entry]";
            continue;
        }

        if !in_main_group || line.starts_with('#') {
            continue;
        }

        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let (key, value) = (key.trim(), value.trim());

        match key {
            // Localised names (`Name[it]`) are deliberately ignored: the UI is English for
            // now, and picking a locale here would need the user's locale plumbed through.
            "Name" => name = Some(value.to_string()),
            "Icon" => icon = Some(value.to_string()),
            "Exec" => exec = Some(value.to_string()),
            "StartupWMClass" => startup_wm_class = Some(value.to_string()),
            "NoDisplay" => no_display = value.eq_ignore_ascii_case("true"),
            _ => {}
        }
    }

    Some(DesktopEntry {
        id: id.to_string(),
        name: name?,
        icon,
        exec_binary: exec.as_deref().and_then(exec_binary_name),
        startup_wm_class,
        no_display,
    })
}

/// Extracts the executable name from an `Exec` line.
///
/// `Exec=/usr/bin/firefoxpwa site launch ... %u` → `firefoxpwa`. Field codes (`%u`, `%U`,
/// `%f`) and environment wrappers (`env VAR=x real-binary`) are stripped so the name
/// matches what `/proc` reports.
#[must_use]
pub fn exec_binary_name(exec: &str) -> Option<String> {
    let mut tokens = exec
        .split_whitespace()
        .filter(|token| !token.starts_with('%'));

    let mut first = tokens.next()?;
    if first == "env" {
        // Skip VAR=value assignments to reach the real binary.
        for token in tokens.by_ref() {
            if !token.contains('=') {
                first = token;
                break;
            }
        }
    }

    Path::new(first)
        .file_name()
        .and_then(|n| n.to_str())
        .map(std::string::ToString::to_string)
}
