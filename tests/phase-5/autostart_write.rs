//! Phase 5 — disabling an autostart entry, which is a write and therefore the dangerous half.
//!
//! Every test here runs against a temporary tree: `XDG_CONFIG_HOME` and `XDG_CONFIG_DIRS` are
//! both pointed at it, so the real `~/.config/autostart` and the real `/etc/xdg/autostart` are
//! never read and never written. Because those variables are process-wide, the tests take a
//! lock and hold it for as long as they depend on them — `cargo test` runs a test binary's
//! tests on several threads at once.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock};

use cleanux_startup::{
    parse_desktop_entry, scan_autostart, set_autostart_hidden, system_autostart_dirs,
    user_autostart_dir, AutostartSource, SHADOW_MARKER,
};

/// One environment, one test at a time.
fn env_lock() -> MutexGuard<'static, ()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A temporary tree with a system autostart directory and a user one, both empty.
struct Tree {
    root: PathBuf,
    _guard: MutexGuard<'static, ()>,
}

impl Tree {
    fn new(name: &str) -> Self {
        let guard = env_lock();
        let root = std::env::temp_dir().join(format!(
            "cleanux-phase5-{name}-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("config/autostart")).expect("user dir");
        std::fs::create_dir_all(root.join("xdg/autostart")).expect("system dir");

        // SAFETY note for readers, not for the compiler: this is why the lock above exists.
        std::env::set_var("XDG_CONFIG_HOME", root.join("config"));
        std::env::set_var("XDG_CONFIG_DIRS", root.join("xdg"));

        Self {
            root,
            _guard: guard,
        }
    }

    fn system_dir(&self) -> PathBuf {
        self.root.join("xdg/autostart")
    }

    fn user_dir(&self) -> PathBuf {
        self.root.join("config/autostart")
    }

    fn write_system(&self, id: &str, body: &str) {
        std::fs::write(self.system_dir().join(id), body).expect("write system entry");
    }

    fn write_user(&self, id: &str, body: &str) {
        std::fs::write(self.user_dir().join(id), body).expect("write user entry");
    }

    fn read_user(&self, id: &str) -> String {
        std::fs::read_to_string(self.user_dir().join(id)).expect("read user entry")
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
        std::env::remove_var("XDG_CONFIG_HOME");
        std::env::remove_var("XDG_CONFIG_DIRS");
    }
}

const SAMPLE: &str = "[Desktop Entry]\n\
                      Type=Application\n\
                      Name=Sample Daemon\n\
                      Exec=/usr/bin/sample --daemon\n";

#[test]
fn the_environment_really_does_redirect_both_directories() {
    // If this failed, every other test in this file would be writing somewhere real.
    let tree = Tree::new("redirect");

    assert_eq!(user_autostart_dir().expect("user dir"), tree.user_dir());
    assert_eq!(system_autostart_dirs(), vec![tree.system_dir()]);
    assert!(!system_autostart_dirs().contains(&PathBuf::from("/etc/xdg/autostart")));
}

#[test]
fn hiding_a_system_entry_shadows_it_without_touching_the_original() {
    let tree = Tree::new("shadow");
    tree.write_system("sample.desktop", SAMPLE);

    let path = set_autostart_hidden("sample.desktop", true).expect("must shadow");
    assert_eq!(path, tree.user_dir().join("sample.desktop"));

    let shadow = tree.read_user("sample.desktop");
    assert!(shadow.starts_with(SHADOW_MARKER));
    assert!(shadow.contains("Hidden=true"));
    // The rest of the entry is carried over: the shadow must still describe the same thing.
    assert!(shadow.contains("Exec=/usr/bin/sample --daemon"));

    // The distribution's file is exactly as it was. CLeanux never writes outside the user's
    // own directory for this operation, which is why it needs no privilege.
    assert_eq!(
        std::fs::read_to_string(tree.system_dir().join("sample.desktop")).expect("system entry"),
        SAMPLE
    );
}

#[test]
fn re_enabling_a_shadow_deletes_it_rather_than_rewriting_it() {
    let tree = Tree::new("undo");
    tree.write_system("sample.desktop", SAMPLE);

    set_autostart_hidden("sample.desktop", true).expect("must shadow");
    assert!(tree.user_dir().join("sample.desktop").exists());

    set_autostart_hidden("sample.desktop", false).expect("must un-shadow");

    // Not "a copy with Hidden=false" — gone. The user's directory is byte-for-byte back to
    // what it was before CLeanux touched it, which is the only undo worth calling an undo.
    assert!(
        !tree.user_dir().join("sample.desktop").exists(),
        "the shadow must be removed, not rewritten"
    );
    assert!(std::fs::read_dir(tree.user_dir())
        .expect("user dir")
        .next()
        .is_none());
}

#[test]
fn a_file_the_user_wrote_is_edited_in_place_and_never_deleted() {
    let tree = Tree::new("useredit");
    let their_own = "[Desktop Entry]\n\
                     Type=Application\n\
                     Name=My Own Thing\n\
                     Exec=/home/me/bin/thing\n\
                     X-Something-They-Care-About=yes\n";
    tree.write_user("mine.desktop", their_own);

    set_autostart_hidden("mine.desktop", true).expect("must hide");
    let hidden = tree.read_user("mine.desktop");
    assert!(hidden.contains("Hidden=true"));
    assert!(!hidden.contains(SHADOW_MARKER), "not our file to claim");
    assert!(hidden.contains("X-Something-They-Care-About=yes"));

    set_autostart_hidden("mine.desktop", false).expect("must un-hide");
    let shown = tree.read_user("mine.desktop");
    assert!(
        tree.user_dir().join("mine.desktop").exists(),
        "a file the user wrote must never be deleted"
    );
    assert!(shown.contains("Hidden=false"));
    assert!(shown.contains("X-Something-They-Care-About=yes"));
    assert!(shown.contains("Exec=/home/me/bin/thing"));
}

#[test]
fn hiding_twice_is_the_same_as_hiding_once() {
    let tree = Tree::new("idempotent");
    tree.write_system("sample.desktop", SAMPLE);

    set_autostart_hidden("sample.desktop", true).expect("first");
    let once = tree.read_user("sample.desktop");
    set_autostart_hidden("sample.desktop", true).expect("second");
    let twice = tree.read_user("sample.desktop");

    assert_eq!(once, twice);
    assert_eq!(twice.matches("Hidden=").count(), 1);
}

#[test]
fn a_shadowed_entry_is_reported_as_shadowed_and_hidden() {
    let tree = Tree::new("scan");
    tree.write_system("sample.desktop", SAMPLE);
    tree.write_system("other.desktop", SAMPLE);

    set_autostart_hidden("sample.desktop", true).expect("must shadow");

    let entries = scan_autostart().expect("must scan");
    assert_eq!(entries.len(), 2, "the shadow must not double-count");

    let sample = entries
        .iter()
        .find(|entry| entry.id == "sample.desktop")
        .expect("sample is listed");
    assert_eq!(sample.source, AutostartSource::Shadowed);
    assert!(sample.hidden);

    let other = entries
        .iter()
        .find(|entry| entry.id == "other.desktop")
        .expect("other is listed");
    assert_eq!(other.source, AutostartSource::System);
    assert!(!other.hidden);
}

#[test]
fn an_entry_only_the_user_has_is_reported_as_theirs() {
    let tree = Tree::new("useronly");
    tree.write_user("mine.desktop", SAMPLE);

    let entries = scan_autostart().expect("must scan");
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].source, AutostartSource::User);
}

#[test]
fn the_shadow_is_still_a_valid_desktop_file() {
    // The marker is a comment, so a shadow must remain readable by everything else that reads
    // autostart entries — including the desktop environment that has to honour Hidden=true.
    let tree = Tree::new("valid");
    tree.write_system("sample.desktop", SAMPLE);
    set_autostart_hidden("sample.desktop", true).expect("must shadow");

    let entry = parse_desktop_entry(&tree.read_user("sample.desktop"), "sample.desktop")
        .expect("the shadow must parse");
    assert!(entry.hidden);
    assert_eq!(entry.name, "Sample Daemon");
}

#[test]
fn shadowing_creates_the_user_directory_when_it_does_not_exist() {
    let tree = Tree::new("mkdir");
    tree.write_system("sample.desktop", SAMPLE);
    std::fs::remove_dir_all(tree.user_dir()).expect("remove user dir");

    set_autostart_hidden("sample.desktop", true).expect("must shadow");
    assert!(tree.user_dir().join("sample.desktop").exists());
}

#[test]
fn an_id_that_names_no_entry_anywhere_is_an_error_not_an_empty_file() {
    let tree = Tree::new("missing");
    let error = set_autostart_hidden("absent.desktop", true).expect_err("must refuse");

    assert!(error.contains("absent.desktop"));
    assert!(
        !tree.user_dir().join("absent.desktop").exists(),
        "nothing may be created for an entry that does not exist"
    );
}

#[test]
fn an_id_that_is_a_path_is_refused_before_anything_is_joined() {
    let tree = Tree::new("traversal");
    tree.write_system("sample.desktop", SAMPLE);

    for id in [
        "../../../etc/xdg/autostart/sample.desktop",
        "..",
        "../sample.desktop",
        "sub/sample.desktop",
        "/etc/xdg/autostart/sample.desktop",
        ".hidden.desktop",
        "sample.desktop\0",
        "sample.desktop\n",
        "sample desktop.desktop",
        "$(reboot).desktop",
        "sample.txt",
        "",
    ] {
        let error = set_autostart_hidden(id, true)
            .expect_err(&format!("{id:?} must never be turned into a path"));
        assert!(!error.is_empty());
    }

    // And nothing escaped: the temporary tree is exactly as it was left.
    assert_eq!(
        std::fs::read_dir(tree.user_dir())
            .expect("user dir")
            .count(),
        0
    );
    assert_eq!(
        std::fs::read_to_string(tree.system_dir().join("sample.desktop")).expect("system entry"),
        SAMPLE
    );
}

#[test]
fn a_symlink_in_the_user_directory_is_followed_not_replaced_blindly() {
    // A user may legitimately symlink an entry into ~/.config/autostart. Editing through it
    // is fine; what must not happen is CLeanux deleting a file it did not create — the
    // marker check is what decides, and a symlinked file does not carry the marker.
    let tree = Tree::new("symlink");
    let target = tree.root.join("their-real-file.desktop");
    std::fs::write(&target, SAMPLE).expect("write target");
    std::os::unix::fs::symlink(&target, tree.user_dir().join("linked.desktop")).expect("symlink");

    set_autostart_hidden("linked.desktop", false).expect("must edit, not delete");

    assert!(
        Path::new(&target).exists(),
        "the file the link points at must survive"
    );
    assert!(tree.user_dir().join("linked.desktop").exists());
}

#[test]
fn a_missing_system_directory_is_an_empty_scan_not_a_failure() {
    let tree = Tree::new("nosysdir");
    std::fs::remove_dir_all(tree.system_dir()).expect("remove system dir");

    let entries = scan_autostart().expect("a machine with no system entries still scans");
    assert!(entries.is_empty());
}
