//! Turning a uid into the name a person recognises.
//!
//! Every unprivileged view in this app can see *who owns* a thing even when it cannot see the
//! thing itself: `/proc/net` gives the uid of a socket whose process the kernel will not name,
//! and `/proc/<pid>/stat` gives the uid of a process whose executable it will not reveal. That
//! makes the owner column the one that is always honest — and `uid 989` is honest without being
//! useful. `systemd-resolve` is the same fact in a form somebody can act on.
//!
//! **Nothing here consults NSS.** `/etc/passwd` is read as a file, so a machine whose users come
//! from LDAP or SSSD will resolve the local accounts and leave the rest as `None`. Calling
//! `getpwuid_r` would resolve those too, at the cost of a blocking network round trip per uid
//! inside a scan that already walks every process — and a directory server that is slow or gone
//! would hang the Ports tab. A uid that cannot be named renders as the uid, which is exactly
//! what the column showed before this existed.

use std::collections::HashMap;
use std::path::Path;

/// Where the local account database lives.
pub const PASSWD_PATH: &str = "/etc/passwd";

/// uid → login name, for one machine.
///
/// Built once per scan and shared: resolving inside a per-row loop would re-read and re-parse
/// the file for every socket on the box.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UserNames {
    names: HashMap<u32, String>,
}

impl UserNames {
    /// Parses the contents of a `passwd(5)` file.
    ///
    /// Malformed lines are skipped rather than failing the parse. This file is edited by hand
    /// on plenty of machines, and one bad line must not cost every other name on the system.
    #[must_use]
    pub fn parse(text: &str) -> Self {
        let mut names = HashMap::new();

        for line in text.lines() {
            let line = line.trim();
            // Comments are not part of passwd(5), but `#` lines appear in real files and in
            // every example of one. A blank line is likewise not an entry.
            if line.is_empty() || line.starts_with('#') {
                continue;
            }

            // name:password:uid:gid:gecos:home:shell — seven fields. The GECOS field can
            // contain almost anything, including colons, so the count is checked as a floor
            // and only the first three fields are ever read.
            let mut fields = line.split(':');
            let Some(name) = fields.next() else { continue };
            let _password = fields.next();
            let Some(uid) = fields.next() else { continue };

            let Ok(uid) = uid.trim().parse::<u32>() else {
                continue;
            };
            if name.is_empty() {
                continue;
            }

            // First entry wins. A uid with two names is a misconfigured machine either way, and
            // taking the first matches what `getpwuid` does with the same file.
            names.entry(uid).or_insert_with(|| name.to_string());
        }

        Self { names }
    }

    /// Reads and parses a `passwd(5)` file.
    ///
    /// An unreadable file is an empty map, not an error: every caller's fallback is to show the
    /// uid, which is what it showed before, so there is nothing here worth failing a scan over.
    #[must_use]
    pub fn read(path: &Path) -> Self {
        std::fs::read_to_string(path).map_or_else(|_| Self::default(), |text| Self::parse(&text))
    }

    /// Reads the machine's own account database.
    #[must_use]
    pub fn read_system() -> Self {
        Self::read(Path::new(PASSWD_PATH))
    }

    /// The login name for a uid, or `None` when this file does not know it.
    #[must_use]
    pub fn name_of(&self, uid: u32) -> Option<&str> {
        self.names.get(&uid).map(String::as_str)
    }

    /// How many accounts were resolved. Zero means the file was unreadable or empty, which a
    /// caller may want to say once rather than per row.
    #[must_use]
    pub fn len(&self) -> usize {
        self.names.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.names.is_empty()
    }
}
