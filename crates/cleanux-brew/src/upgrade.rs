//! Fetching the index, and upgrading named packages.

use serde::{Deserialize, Serialize};

use crate::{check_name, Brew, PackageKind, CHANGE_TIMEOUT, READ_TIMEOUT, REFRESH_TIMEOUT};

/// One package that an upgrade touches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VersionChange {
    pub name: String,
    /// `None` when the package is new: something being upgraded has started to need it.
    pub from: Option<String>,
    pub to: String,
    /// Size of the download, when brew gives it. It rounds.
    pub download_bytes: Option<u64>,
}

/// What an upgrade of the requested packages comes to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UpgradePlan {
    pub kind: PackageKind,
    /// The names that were asked for.
    pub requested: Vec<String>,
    /// Everything that changes: the requested packages, what they need, and what needs them.
    pub changes: Vec<VersionChange>,
    /// Those with no ready-made build for this machine. Compiling can take hours.
    pub from_source: Vec<String>,
}

/// Reads what `brew upgrade --dry-run` prints: the changes, and the names built from source.
///
/// # Errors
///
/// Returns an error when brew announces something in a form not known here.
pub fn parse_upgrade_plan(output: &str) -> Result<(Vec<VersionChange>, Vec<String>), String> {
    #[derive(Clone, Copy)]
    enum Section {
        Changes,
        FromSource,
        /// Pinned and deprecated packages: brew mentions them and does nothing to them.
        Remarks,
    }

    let mut section = Section::Remarks;
    let mut changes: Vec<VersionChange> = Vec::new();
    let mut from_source = Vec::new();

    for line in output.lines().filter(|line| !line.trim().is_empty()) {
        if let Some(heading) = line.strip_prefix("==> ") {
            section =
                if heading.starts_with("Would upgrade ") || heading.starts_with("Would install ") {
                    Section::Changes
                } else if heading.starts_with("Would ") {
                    return Err(format!(
                        "Homebrew would do something this version cannot show: {heading}"
                    ));
                } else if heading.ends_with(" from source") {
                    Section::FromSource
                } else {
                    Section::Remarks
                };
            continue;
        }
        match section {
            Section::Remarks => {}
            Section::FromSource => from_source.push(line.trim().to_string()),
            Section::Changes => {
                let change = parse_change(line)
                    .ok_or_else(|| format!("cannot read Homebrew's plan: {line}"))?;
                // A package can be listed as a dependency and again on its own.
                match changes.iter_mut().find(|seen| seen.name == change.name) {
                    Some(seen) if seen.from == change.from && seen.to == change.to => {
                        seen.download_bytes = seen.download_bytes.or(change.download_bytes);
                    }
                    _ => changes.push(change),
                }
            }
        }
    }
    Ok((changes, from_source))
}

/// `jq 1.7.0 -> 1.8.2 (514.2KB)`, or `jq 1.8.2 (514.2KB)` for one that is new.
fn parse_change(line: &str) -> Option<VersionChange> {
    let mut words: Vec<&str> = line.split_whitespace().collect();
    let size = words
        .last()
        .and_then(|word| word.strip_prefix('(')?.strip_suffix(')'))
        .map(parse_size);
    if size.is_some() {
        words.pop();
    }
    let (name, from, to) = match words[..] {
        [name, from, "->", to] => (name, Some(from.to_string()), to),
        [name, to] => (name, None, to),
        _ => return None,
    };
    check_name(name).ok()?;
    Some(VersionChange {
        name: name.to_string(),
        from,
        to: to.to_string(),
        download_bytes: size.flatten(),
    })
}

/// Brew counts in thousands: 514162 bytes are printed as `514.2KB`.
fn parse_size(text: &str) -> Option<u64> {
    let digits = text.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let unit: u32 = match &text[digits.len()..] {
        "B" => 1,
        "KB" => 1_000,
        "MB" => 1_000_000,
        "GB" => 1_000_000_000,
        _ => return None,
    };
    let bytes = digits.parse::<f64>().ok()? * f64::from(unit);
    // Not negative and not absurd, so nothing is lost but the fraction.
    #[allow(clippy::cast_possible_truncation, clippy::cast_sign_loss)]
    (0.0..1e15).contains(&bytes).then(|| bytes.round() as u64)
}

impl Brew {
    /// Fetches the current index of packages, **from the network**. Without this,
    /// [`Brew::updates`] answers from whatever was fetched last.
    ///
    /// This is `brew update`, which also brings Homebrew itself up to date. It changes no
    /// installed package.
    ///
    /// # Errors
    ///
    /// Returns an error if brew cannot be run or fails, which includes having no connection.
    pub fn refresh(&self) -> Result<(), String> {
        self.run(&["update"], REFRESH_TIMEOUT).map(|_| ())
    }

    /// What upgrading `names` would change. Changes nothing, but may fetch a few kilobytes per
    /// package from the network to learn the sizes.
    ///
    /// Formulae and casks are separate calls. A name with no newer version adds nothing to the
    /// plan, and a pinned one is an error.
    ///
    /// # Errors
    ///
    /// Returns an error for a bad name, if brew fails, or if it announces something unknown.
    pub fn preview_upgrade(
        &self,
        kind: PackageKind,
        names: &[String],
    ) -> Result<UpgradePlan, String> {
        let output = self.upgrade_command(kind, names, true)?;
        let (changes, from_source) = parse_upgrade_plan(&output)?;
        Ok(UpgradePlan {
            kind,
            requested: names.to_vec(),
            changes,
            from_source,
        })
    }

    /// Upgrades what `shown` asked for, if that still means only the changes in `shown`.
    ///
    /// Replaced versions stay on the disk, for [`Brew::preview_cleanup`] to show. One thing
    /// cannot be known beforehand: brew reinstalls, at the same version, a package whose
    /// libraries the upgrade has broken.
    ///
    /// # Errors
    ///
    /// Returns an error, with nothing changed, if the plan is empty or has grown. After that,
    /// brew's own error: some packages may have been upgraded before it.
    pub fn upgrade(&self, shown: &UpgradePlan) -> Result<(), String> {
        let now = self.preview_upgrade(shown.kind, &shown.requested)?;
        if now.changes.is_empty() {
            return Err("there is nothing to upgrade any more".to_string());
        }
        let known = |change: &VersionChange| {
            shown.changes.iter().any(|seen| {
                seen.name == change.name && seen.from == change.from && seen.to == change.to
            })
        };
        if let Some(change) = now.changes.iter().find(|change| !known(change)) {
            return Err(format!(
                "the upgrade is no longer what was shown: {} {}",
                change.name, change.to
            ));
        }
        if let Some(name) = now
            .from_source
            .iter()
            .find(|name| !shown.from_source.contains(name))
        {
            return Err(format!("{name} would now be built from source"));
        }
        self.upgrade_command(shown.kind, &shown.requested, false)?;
        Ok(())
    }

    fn upgrade_command(
        &self,
        kind: PackageKind,
        names: &[String],
        preview: bool,
    ) -> Result<String, String> {
        // With no names at all, brew would upgrade everything.
        if names.is_empty() {
            return Err("no package was named".to_string());
        }
        let mut arguments = vec!["upgrade"];
        if preview {
            arguments.push("--dry-run");
        }
        arguments.extend([kind.flag(), "--"]);
        for name in names {
            check_name(name)?;
            arguments.push(name);
        }
        let budget = if preview {
            READ_TIMEOUT
        } else {
            CHANGE_TIMEOUT
        };
        self.run(&arguments, budget)
    }
}
