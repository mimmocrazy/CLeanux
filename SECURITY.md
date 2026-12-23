# Security

CLeanux includes a helper that runs as administrator, so a security report comes before any other work.

## Report a problem

Please do not open a public issue. Use [Report a vulnerability](https://github.com/mimmocrazy/CLeanux/security/advisories/new): only the maintainer can read it.

Useful to include:

- the version of CLeanux, and how it was installed (APT, RPM, AppImage, from source)
- the distribution and its version
- the steps, and what an attacker gains

You will get an answer in the same private thread. Once a fix is released, the advisory is published and credits you, unless you prefer otherwise.

## Supported versions

Fixes go into the latest release. There are no separate branches for older versions.

## What matters most

- Making `cleanux-helper` do anything outside the closed list in `crates/cleanux-protocol`
- Getting past the password request of `packaging/polkit/org.cleanux.helper.policy`
- Making a cleanup touch a path that was not in the preview, for example through a symbolic link
- Making the interface run a command, or load a page, that is not its own
- Problems in the installer, the release files or the signed APT repository
