//! Pure-parser tests for `crates/cleanux-helper/src/actions/pacman.rs`.
//!
//! Included into that module via `#[path]` (see `pacman.rs`'s `#[cfg(test)] mod
//! helper_pacman_parsers`), so these tests run in-process against the private functions —
//! never against a real `pacman` binary. Unlike Phase 47's dnf4/dnf5 fixture pairs, pacman's
//! `--print-format "%n"` output has only one documented shape, so these fixtures are short
//! enough to keep inline rather than under `fixtures/*.txt`.

use super::{
    is_pacman_protected, pacman_print_targets, pacman_q_confirms_installed,
    upgrade_touches_the_kernel,
};

// --- pacman_print_targets ------------------------------------------------------------------

#[test]
fn pacman_print_targets_parses_one_name_per_line() {
    let text = "firefox\nvim\nglibc\n";
    assert_eq!(
        pacman_print_targets(text),
        vec![
            "firefox".to_string(),
            "vim".to_string(),
            "glibc".to_string()
        ]
    );
}

#[test]
fn pacman_print_targets_skips_blank_lines() {
    let text = "firefox\n\n\nvim\n";
    assert_eq!(
        pacman_print_targets(text),
        vec!["firefox".to_string(), "vim".to_string()]
    );
}

#[test]
fn pacman_print_targets_empty_output_is_empty() {
    assert!(pacman_print_targets("").is_empty());
    assert!(pacman_print_targets("\n\n").is_empty());
}

#[test]
fn pacman_print_targets_trims_whitespace() {
    let text = "  firefox  \n vim \n";
    assert_eq!(
        pacman_print_targets(text),
        vec!["firefox".to_string(), "vim".to_string()]
    );
}

// --- upgrade_touches_the_kernel --------------------------------------------------------------

#[test]
fn upgrade_touches_the_kernel_true_for_linux() {
    let upgraded = vec!["linux".to_string(), "firefox".to_string()];
    assert!(upgrade_touches_the_kernel(&upgraded));
}

#[test]
fn upgrade_touches_the_kernel_true_for_linux_zen() {
    let upgraded = vec!["linux-zen".to_string()];
    assert!(upgrade_touches_the_kernel(&upgraded));
}

#[test]
fn upgrade_touches_the_kernel_false_when_absent() {
    let upgraded = vec!["firefox".to_string(), "vim".to_string()];
    assert!(!upgrade_touches_the_kernel(&upgraded));
}

#[test]
fn upgrade_touches_the_kernel_false_for_unofficial_kernel_not_in_the_list() {
    // Documented, non-exhaustive limitation: an unofficial kernel package like
    // linux-xanmod is not covered by ARCH_KERNEL_PACKAGE_NAMES.
    let upgraded = vec!["linux-xanmod".to_string()];
    assert!(!upgrade_touches_the_kernel(&upgraded));
}

// --- is_pacman_protected ---------------------------------------------------------------------

#[test]
fn is_pacman_protected_matches_known_names() {
    assert!(is_pacman_protected("linux"));
    assert!(is_pacman_protected("pacman"));
    assert!(is_pacman_protected("systemd"));
    assert!(is_pacman_protected("glibc"));
}

#[test]
fn is_pacman_protected_is_case_sensitive() {
    // Unlike is_dnf_protected: pacman package names are always lowercase (already enforced
    // by validate_pacman_package_selector before this is ever called), so there is no
    // ambiguous case to fold.
    assert!(!is_pacman_protected("Linux"));
    assert!(!is_pacman_protected("SYSTEMD"));
}

#[test]
fn is_pacman_protected_does_not_match_ordinary_packages() {
    assert!(!is_pacman_protected("firefox"));
    assert!(!is_pacman_protected("vim"));
}

// --- pacman_q_confirms_installed ---------------------------------------------------------------

#[test]
fn pacman_q_confirms_installed_single_line_match() {
    assert!(pacman_q_confirms_installed("firefox 122.0-1\n", "firefox"));
}

#[test]
fn pacman_q_confirms_installed_empty_output_is_false() {
    assert!(!pacman_q_confirms_installed("", "firefox"));
}

#[test]
fn pacman_q_confirms_installed_name_mismatch_is_false() {
    assert!(!pacman_q_confirms_installed(
        "notfirefox 1.0-1\n",
        "firefox"
    ));
}

#[test]
fn pacman_q_confirms_installed_ambiguous_multiline_is_false() {
    let stdout = "firefox 122.0-1\nvim 9.0-1\n";
    assert!(!pacman_q_confirms_installed(stdout, "firefox"));
}
