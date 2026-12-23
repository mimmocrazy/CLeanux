//! A container's environment, with the values that look like secrets kept back.
//!
//! `GET /containers/{id}/json` returns `Config.Env` as a flat `KEY=value` array. It is genuinely
//! useful — half of debugging a container is finding out what it was actually configured with —
//! and it is also where database passwords, API tokens and signing keys live on a developer
//! machine. Printing it verbatim turns a diagnostic panel into a place secrets are read out of
//! by anyone glancing at the screen.
//!
//! Three decisions shape this module, and all of them come from the project's rule about not
//! claiming more than is known:
//!
//! 1. **A masked value never leaves the backend.** [`parse_environment`] returns the key, a
//!    hint about the value's shape, and nothing else. Revealing one goes back to the daemon for
//!    that single variable ([`reveal`]), so the secret is not sitting in the webview waiting to
//!    be dumped by a screenshot or a devtools panel. It costs one request per reveal, which is
//!    the right price.
//! 2. **The heuristic is a guess, and is labelled as one.** Masking is decided from the *name*,
//!    because the value of a password is indistinguishable from the value of a hostname. A
//!    secret stored under an unusual name is shown in full, and the UI has to say so — see
//!    [`EnvironmentReport::guessed`]. Telling somebody their secrets are hidden when the check
//!    is a word list would be worse than not hiding anything.
//! 3. **The hint describes, it does not sample.** A masked variable reports how long its value
//!    is and nothing more. A "first three characters" preview is a meaningful fraction of a
//!    short token.

use serde::{Deserialize, Serialize};

use crate::DockerError;

/// Fragments in a variable's **name** that make its value worth hiding by default.
///
/// Matched case-insensitively against the whole name, so `DB_PASSWORD`, `password` and
/// `MYSQL_ROOT_PASSWORD_FILE` all hit `password`. Deliberately broad: a false positive costs one
/// click to reveal, a false negative prints a key on screen.
const SECRET_NAME_FRAGMENTS: [&str; 14] = [
    "password",
    "passwd",
    "secret",
    "token",
    "apikey",
    "api_key",
    "accesskey",
    "access_key",
    "credential",
    "private",
    "auth",
    "signature",
    "salt",
    "cert",
];

/// Names that contain a fragment above but are not secrets, and are worth reading at a glance.
///
/// `KEY` alone is far too common to mask on — `KEYBOARD_LAYOUT`, `KEYCLOAK_URL`, `SSH_AUTH_SOCK`
/// — which is why it is not in the fragment list at all; these are the narrower exceptions.
const NOT_SECRET: [&str; 4] = ["auth_url", "authority", "cert_path", "certificate_path"];

/// One variable, with its value present only when it was never masked.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnvVar {
    pub key: String,
    /// The value, or `None` when it was withheld. There is no "masked string" here on purpose:
    /// a field that sometimes holds the real value and sometimes holds asterisks is one careless
    /// `unwrap_or` away from printing the wrong one.
    pub value: Option<String>,
    /// Whether the value was withheld because the name looked like a secret.
    pub masked: bool,
    /// How many characters the withheld value had. Present only when masked — for an unmasked
    /// variable the value itself is right there.
    pub value_length: Option<usize>,
}

impl EnvVar {
    /// Whether this variable's value can be asked for individually.
    ///
    /// An empty value is not worth a round trip, and revealing "" would look like a failure.
    #[must_use]
    pub fn is_revealable(&self) -> bool {
        self.masked && self.value_length.is_some_and(|length| length > 0)
    }
}

/// A container's environment as the UI receives it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnvironmentReport {
    pub variables: Vec<EnvVar>,
    /// How many values were withheld. On screen next to the list, so a panel that looks complete
    /// is never quietly partial.
    pub masked: usize,
    /// Always `true`, as a value rather than a comment: the UI reads it and says out loud that
    /// masking is decided from the name and can be wrong in both directions. A later version
    /// that learned a container's real secret mounts could set it `false` and mean it.
    pub guessed: bool,
}

/// Reads `Config.Env` out of a container inspection, withholding what looks secret.
///
/// An entry without an `=` is not a variable and is skipped; Docker does not produce those, and
/// inventing a key from a bare string would be a guess about something nobody needs.
///
/// # Errors
///
/// Returns [`DockerError::Parse`] if `json` is not valid JSON.
pub fn parse_environment(json: &[u8]) -> Result<EnvironmentReport, DockerError> {
    let value: serde_json::Value = serde_json::from_slice(json)
        .map_err(|error| DockerError::Parse(format!("container inspection: {error}")))?;

    let entries = value
        .get("Config")
        .and_then(|config| config.get("Env"))
        .and_then(|env| env.as_array());

    // No `Env` at all is an empty environment, not a failure: a container built `FROM scratch`
    // with none set is a real thing, and so is a daemon that omits the key.
    let Some(entries) = entries else {
        return Ok(EnvironmentReport {
            variables: Vec::new(),
            masked: 0,
            guessed: true,
        });
    };

    let mut variables = Vec::with_capacity(entries.len());
    for entry in entries {
        let Some(text) = entry.as_str() else { continue };
        let Some((key, value)) = text.split_once('=') else {
            continue;
        };
        if key.is_empty() {
            continue;
        }
        variables.push(build(key, value));
    }

    let masked = variables.iter().filter(|variable| variable.masked).count();
    Ok(EnvironmentReport {
        variables,
        masked,
        guessed: true,
    })
}

fn build(key: &str, value: &str) -> EnvVar {
    if looks_secret(key) {
        EnvVar {
            key: key.to_string(),
            value: None,
            masked: true,
            // Characters rather than bytes: this is shown to a person as "hidden, 24
            // characters", and a multi-byte value would otherwise report a length nobody
            // could reconcile with what they typed.
            value_length: Some(value.chars().count()),
        }
    } else {
        EnvVar {
            key: key.to_string(),
            value: Some(value.to_string()),
            masked: false,
            value_length: None,
        }
    }
}

/// Whether a variable's name suggests its value should not be on screen.
#[must_use]
pub fn looks_secret(key: &str) -> bool {
    let lowered = key.to_ascii_lowercase();
    if NOT_SECRET
        .iter()
        .any(|exception| lowered.contains(exception))
    {
        return false;
    }
    SECRET_NAME_FRAGMENTS
        .iter()
        .any(|fragment| lowered.contains(fragment))
}

/// The value of one variable, for a reveal the user explicitly asked for.
///
/// Takes the whole inspection again and picks out a single key. Returning the one value asked
/// for — rather than the whole environment with masking turned off — is what keeps a reveal a
/// reveal: there is no call in this crate that hands back every secret at once.
///
/// # Errors
///
/// Returns [`DockerError::Parse`] if `json` is not valid JSON.
pub fn reveal(json: &[u8], key: &str) -> Result<Option<String>, DockerError> {
    let value: serde_json::Value = serde_json::from_slice(json)
        .map_err(|error| DockerError::Parse(format!("container inspection: {error}")))?;

    let Some(entries) = value
        .get("Config")
        .and_then(|config| config.get("Env"))
        .and_then(|env| env.as_array())
    else {
        return Ok(None);
    };

    Ok(entries
        .iter()
        .filter_map(|entry| entry.as_str())
        .filter_map(|entry| entry.split_once('='))
        .find(|(name, _)| *name == key)
        .map(|(_, value)| value.to_string()))
}
