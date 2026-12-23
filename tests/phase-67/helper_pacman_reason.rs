//! Phase 67 — a refused uninstall says who needs the package.

use super::broken_dependencies;

#[test]
fn the_package_that_needs_it_is_named() {
    // stdout of `pacman -R --noconfirm oniguruma`, with jq installed.
    let text = "checking dependencies...\n\
                :: removing oniguruma breaks dependency 'oniguruma' required by jq\n";
    assert_eq!(
        broken_dependencies(text),
        "\nremoving oniguruma breaks dependency 'oniguruma' required by jq"
    );
}

#[test]
fn an_optional_use_is_not_a_reason() {
    let text = "checking dependencies...\n:: git optionally requires tk: gitk and git gui\n";
    assert!(broken_dependencies(text).is_empty());
}
