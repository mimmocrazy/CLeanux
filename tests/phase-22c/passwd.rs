//! Phase 22C — uid → login name, from `passwd(5)`.
//!
//! The Ports tab can always see *who owns* a socket even when the kernel will not say which
//! process holds it, which makes the owner column the one that is honest on an unprivileged
//! scan. `uid 989` is honest without being useful; `systemd-resolve` is the same fact somebody
//! can act on.
//!
//! Everything here is a literal or a temp file. `/etc/passwd` of the machine running the suite
//! is never read: it would make the assertions depend on whoever's laptop this is.

use cleanux_procs::UserNames;
use std::path::PathBuf;

/// A `passwd(5)` file in a temp directory, removed on drop.
struct Passwd {
    dir: PathBuf,
    path: PathBuf,
}

impl Passwd {
    fn new(name: &str, contents: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "cleanux-passwd-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        std::fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("passwd");
        std::fs::write(&path, contents).expect("write fixture");
        Self { dir, path }
    }
}

impl Drop for Passwd {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

/// An excerpt of a real Ubuntu file, including the entries that make this parse interesting.
const REALISTIC: &str = "\
root:x:0:0:root:/root:/bin/bash
daemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin
systemd-resolve:x:989:989:systemd Resolver:/:/usr/sbin/nologin
testuser:x:1000:1000:Test User,,,:/home/testuser:/usr/bin/zsh
nobody:x:65534:65534:nobody:/nonexistent:/usr/sbin/nologin
";

#[test]
fn a_uid_becomes_the_name_a_person_recognises() {
    let users = UserNames::parse(REALISTIC);

    assert_eq!(users.name_of(0), Some("root"));
    assert_eq!(users.name_of(989), Some("systemd-resolve"));
    assert_eq!(users.name_of(1000), Some("testuser"));
    assert_eq!(users.name_of(65534), Some("nobody"));
}

#[test]
fn a_uid_with_no_entry_is_not_named_rather_than_named_wrongly() {
    let users = UserNames::parse(REALISTIC);

    // The caller renders this as `uid 4242`, which is what the column showed before names
    // existed. Falling back to the nearest entry, or to "unknown", would both be inventions.
    assert_eq!(users.name_of(4242), None);
}

#[test]
fn a_comment_line_is_not_an_account() {
    let users =
        UserNames::parse("# added by the provisioning script\nroot:x:0:0:root:/root:/bin/bash\n");

    assert_eq!(users.len(), 1);
    assert_eq!(users.name_of(0), Some("root"));
}

#[test]
fn a_blank_line_is_not_an_account_either() {
    let users = UserNames::parse("\n\nroot:x:0:0:root:/root:/bin/bash\n\n");

    assert_eq!(users.len(), 1);
}

#[test]
fn one_malformed_line_does_not_cost_the_names_around_it() {
    // This file gets hand-edited on real machines. Failing the whole parse over one bad line
    // would blank the owner column for every socket on the box.
    let users = UserNames::parse(
        "root:x:0:0:root:/root:/bin/bash\n\
         this line is not a passwd entry at all\n\
         testuser:x:1000:1000:Test User,,,:/home/testuser:/usr/bin/zsh\n",
    );

    assert_eq!(users.name_of(0), Some("root"));
    assert_eq!(users.name_of(1000), Some("testuser"));
    assert_eq!(users.len(), 2);
}

#[test]
fn a_uid_that_is_not_a_number_is_skipped() {
    let users = UserNames::parse("broken:x:notanumber:1000::/home/broken:/bin/sh\n");

    assert!(users.is_empty());
}

#[test]
fn a_nameless_entry_is_skipped_rather_than_resolving_to_a_blank() {
    // A blank in the owner column reads as "nobody owns this", which is never true.
    let users = UserNames::parse(":x:1000:1000::/home/x:/bin/sh\n");

    assert_eq!(users.name_of(1000), None);
}

#[test]
fn a_gecos_field_full_of_colons_does_not_break_the_entry() {
    // Only the first three fields are ever read, so anything after them is somebody else's
    // problem — including the commas and colons real GECOS fields are full of.
    let users =
        UserNames::parse("testuser:x:1000:1000:Test User:::,,,:/home/testuser:/usr/bin/zsh\n");

    assert_eq!(users.name_of(1000), Some("testuser"));
}

#[test]
fn the_first_entry_for_a_uid_wins() {
    // Two names for one uid is a misconfigured machine either way; taking the first is what
    // `getpwuid` does with the same file, so the app agrees with `id` and `ls -l`.
    let users = UserNames::parse(
        "first:x:1000:1000::/home/a:/bin/sh\nsecond:x:1000:1000::/home/b:/bin/sh\n",
    );

    assert_eq!(users.name_of(1000), Some("first"));
}

#[test]
fn an_empty_file_resolves_nothing_and_does_not_fail() {
    let users = UserNames::parse("");

    assert!(users.is_empty());
    assert_eq!(users.name_of(0), None);
}

#[test]
fn a_file_on_disk_is_read_the_same_way_as_a_string() {
    let fixture = Passwd::new("readable", REALISTIC);
    let users = UserNames::read(&fixture.path);

    assert_eq!(users.name_of(989), Some("systemd-resolve"));
    assert_eq!(users.len(), 5);
}

#[test]
fn an_unreadable_file_resolves_nothing_rather_than_failing_the_scan() {
    // Every caller's fallback is the uid, which is what it showed before. There is nothing here
    // worth failing a port scan over.
    let users = UserNames::read(std::path::Path::new("/nonexistent/cleanux/passwd"));

    assert!(users.is_empty());
}

#[test]
fn a_directory_where_a_file_was_expected_resolves_nothing_too() {
    let fixture = Passwd::new("directory", REALISTIC);
    let users = UserNames::read(&fixture.dir);

    assert!(users.is_empty());
}
