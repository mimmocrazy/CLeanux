//! What is installed, what has a newer version, and removing one package.

use serde::{Deserialize, Serialize};

use crate::{bytes_on_disk, check_name, Brew, PackageKind, CHANGE_TIMEOUT, READ_TIMEOUT};

/// Brew is a single program doing many small reads; more than this gains nothing.
const MAX_SIZE_WALKS: usize = 4;

/// One installed package.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct BrewPackage {
    pub kind: PackageKind,
    /// The name brew takes. Holds the tap (`user/tap/name`) when it is not Homebrew's own.
    pub name: String,
    pub description: Option<String>,
    /// Installed versions, in brew's order. More than one when old ones were never cleaned up.
    pub versions: Vec<String>,
    /// Asked for by name, rather than brought in by something else. Always true for casks.
    pub on_request: bool,
    /// Held at its version: brew neither upgrades nor uninstalls it.
    pub pinned: bool,
    /// Installed packages that need this one, directly or through others. While there are any,
    /// brew refuses to uninstall it.
    pub needed_by: Vec<String>,
    /// Bytes in its folder. `None` when unknown, and for casks: they put most of their files
    /// elsewhere, and a small number there would mislead.
    pub size_bytes: Option<u64>,
}

/// A package with a newer version.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrewUpdate {
    pub kind: PackageKind,
    /// The same as [`BrewPackage::name`], except that brew leaves the tap out for casks:
    /// compare what follows the last `/`.
    pub name: String,
    pub installed_versions: Vec<String>,
    pub new_version: String,
    /// Held at its version. Brew skips it even when asked by name.
    pub pinned: bool,
}

#[derive(Deserialize)]
struct InfoJson {
    formulae: Vec<FormulaJson>,
    casks: Vec<CaskJson>,
}

#[derive(Deserialize)]
struct FormulaJson {
    full_name: String,
    desc: Option<String>,
    installed: Vec<KegJson>,
    #[serde(default)]
    pinned: bool,
}

#[derive(Deserialize)]
struct KegJson {
    version: String,
    #[serde(default)]
    installed_on_request: Option<bool>,
    #[serde(default)]
    runtime_dependencies: Option<Vec<DependencyJson>>,
}

#[derive(Deserialize)]
struct DependencyJson {
    full_name: String,
}

#[derive(Deserialize)]
struct CaskJson {
    token: String,
    full_token: Option<String>,
    desc: Option<String>,
    installed: Option<String>,
    #[serde(default)]
    pinned: bool,
    #[serde(default)]
    depends_on: CaskNeedsJson,
}

#[derive(Default, Deserialize)]
struct CaskNeedsJson {
    #[serde(default)]
    formula: Vec<String>,
    #[serde(default)]
    cask: Vec<String>,
}

#[derive(Deserialize)]
struct OutdatedJson {
    formulae: Vec<OutdatedPackageJson>,
    casks: Vec<OutdatedPackageJson>,
}

#[derive(Deserialize)]
struct OutdatedPackageJson {
    name: String,
    installed_versions: Vec<String>,
    current_version: String,
    #[serde(default)]
    pinned: bool,
}

/// Reads `brew info --json=v2 --installed`. Sizes are left empty: they are not in it.
///
/// # Errors
///
/// Returns an error when the text is not the JSON brew prints. It is never read as "nothing
/// installed".
pub fn parse_installed(json: &str) -> Result<Vec<BrewPackage>, String> {
    let info: InfoJson = serde_json::from_str(json)
        .map_err(|error| format!("cannot read Homebrew's list of packages: {error}"))?;

    let mut needs: Vec<(PackageKind, String, Vec<String>)> = Vec::new();
    let mut packages = Vec::new();

    for formula in info.formulae {
        let needed = formula
            .installed
            .iter()
            .flat_map(|keg| keg.runtime_dependencies.iter().flatten())
            .map(|dependency| dependency.full_name.clone())
            .collect();
        needs.push((PackageKind::Formula, formula.full_name.clone(), needed));
        packages.push(BrewPackage {
            kind: PackageKind::Formula,
            name: formula.full_name,
            description: formula.desc,
            on_request: formula
                .installed
                .iter()
                .any(|keg| keg.installed_on_request == Some(true)),
            versions: formula
                .installed
                .into_iter()
                .map(|keg| keg.version)
                .collect(),
            pinned: formula.pinned,
            needed_by: Vec::new(),
            size_bytes: None,
        });
    }
    let formulae = packages.len();
    let mut cask_needs = Vec::new();
    for cask in info.casks {
        let name = cask.full_token.unwrap_or(cask.token);
        needs.push((PackageKind::Cask, name.clone(), cask.depends_on.formula));
        cask_needs.push((name.clone(), cask.depends_on.cask));
        packages.push(BrewPackage {
            kind: PackageKind::Cask,
            name,
            description: cask.desc,
            versions: cask.installed.into_iter().collect(),
            on_request: true,
            pinned: cask.pinned,
            needed_by: Vec::new(),
            size_bytes: None,
        });
    }

    for (index, package) in packages.iter_mut().enumerate() {
        package.needed_by = if index < formulae {
            needs
                .iter()
                .filter(|(kind, name, needed)| {
                    (*kind == PackageKind::Cask || *name != package.name)
                        && needed.contains(&package.name)
                })
                .map(|(_, name, _)| name.clone())
                .collect()
        } else {
            cask_needs
                .iter()
                .filter(|(_, needed)| needed.contains(&package.name))
                .map(|(name, _)| name.clone())
                .collect()
        };
        package.needed_by.sort();
        package.needed_by.dedup();
    }
    Ok(packages)
}

/// Reads `brew outdated --json=v2`.
///
/// # Errors
///
/// Returns an error when the text is not the JSON brew prints.
pub fn parse_updates(json: &str) -> Result<Vec<BrewUpdate>, String> {
    let outdated: OutdatedJson = serde_json::from_str(json)
        .map_err(|error| format!("cannot read Homebrew's list of updates: {error}"))?;
    let read = |kind, list: Vec<OutdatedPackageJson>| {
        list.into_iter().map(move |package| BrewUpdate {
            kind,
            name: package.name,
            installed_versions: package.installed_versions,
            new_version: package.current_version,
            pinned: package.pinned,
        })
    };
    Ok(read(PackageKind::Formula, outdated.formulae)
        .chain(read(PackageKind::Cask, outdated.casks))
        .collect())
}

impl Brew {
    /// Everything installed, formulae first, with sizes.
    ///
    /// # Errors
    ///
    /// Returns an error if brew cannot be run, fails, or answers something unreadable.
    pub fn installed(&self) -> Result<Vec<BrewPackage>, String> {
        let mut packages = self.installed_without_sizes()?;
        let cellar = self.cellar();
        let sizes = cleanux_concurrency::fan_out(&packages, MAX_SIZE_WALKS, |package| {
            let folder = package.name.rsplit('/').next()?;
            (package.kind == PackageKind::Formula)
                .then(|| bytes_on_disk(&cellar.join(folder)))
                .flatten()
        });
        for (package, size) in packages.iter_mut().zip(sizes) {
            package.size_bytes = size;
        }
        Ok(packages)
    }

    fn installed_without_sizes(&self) -> Result<Vec<BrewPackage>, String> {
        parse_installed(&self.run(&["info", "--json=v2", "--installed"], READ_TIMEOUT)?)
    }

    /// Packages with a newer version, **according to the index already on this machine**. See
    /// [`Brew::refresh`], which is what goes and fetches a new one.
    ///
    /// # Errors
    ///
    /// Returns an error if brew cannot be run, fails, or answers something unreadable.
    pub fn updates(&self) -> Result<Vec<BrewUpdate>, String> {
        parse_updates(&self.run(&["outdated", "--json=v2"], READ_TIMEOUT)?)
    }

    /// Uninstalls one package, all its versions, and nothing else.
    ///
    /// `shown` is the package as the user saw it. Brew is asked again first, and the call is
    /// refused if the package has gone, has other versions now, is pinned, or is needed by
    /// something installed. Packages it had brought in stay.
    ///
    /// # Errors
    ///
    /// Returns the reason for refusing, or brew's own error.
    pub fn uninstall(
        &self,
        kind: PackageKind,
        name: &str,
        shown_versions: &[String],
    ) -> Result<(), String> {
        check_name(name)?;
        let packages = self.installed_without_sizes()?;
        let package = packages
            .iter()
            .find(|package| package.kind == kind && package.name == name)
            .ok_or_else(|| format!("{name} is not installed"))?;
        if package.versions != shown_versions {
            return Err(format!("{name} has changed since it was shown"));
        }
        if package.pinned {
            return Err(format!("{name} is pinned"));
        }
        if !package.needed_by.is_empty() {
            return Err(format!(
                "{name} is needed by {}",
                package.needed_by.join(", ")
            ));
        }
        let mut arguments = vec!["uninstall", kind.flag()];
        // Plain `uninstall` removes only the version in use and leaves the older ones. Brew
        // still checks for packages that need this one.
        if kind == PackageKind::Formula && package.versions.len() > 1 {
            arguments.push("--force");
        }
        arguments.extend(["--", name]);
        self.run(&arguments, CHANGE_TIMEOUT)?;
        Ok(())
    }
}
