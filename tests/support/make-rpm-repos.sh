#!/usr/bin/env bash
# Fedora repositories for tests/phase-65/smoke-test-installers.sh, made from the real RPM and
# signed with the test's own keys (in GNUPGHOME): this version, a later one, and three that DNF has
# to refuse. Each goes in WWW/NAME/rpm/x86_64.
#
#   make-rpm-repos.sh PACKAGE.rpm WWW
set -euo pipefail
package="$1"
www="$2"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
sign() { # file who
	rpmsign --define "_gpg_name $2@example.invalid" --define '__gpg /usr/bin/gpg' --addsign "$1" >/dev/null
}
publish() { # name file
	mkdir -p "$www/$1/rpm/x86_64"
	cp "$2" "$www/$1/rpm/x86_64/cleanux.rpm"
	createrepo_c --quiet --no-database --simple-md-filenames "$www/$1/rpm/x86_64"
}

cp "$package" "$work/unsigned.rpm"
rpmsign --delsign "$work/unsigned.rpm" >/dev/null
publish apt-unsigned "$work/unsigned.rpm"
cp "$work/unsigned.rpm" "$work/current.rpm"
sign "$work/current.rpm" release
publish apt "$work/current.rpm"
cp "$work/unsigned.rpm" "$work/stranger.rpm"
sign "$work/stranger.rpm" stranger
publish apt-stranger "$work/stranger.rpm"
# Altered, and listed in the index as it is now: only the signature can tell.
cp "$work/current.rpm" "$work/altered.rpm"
printf 'x' | dd of="$work/altered.rpm" bs=1 seek=$(($(stat -c %s "$work/altered.rpm") - 100000)) conv=notrunc status=none
publish apt-altered "$work/altered.rpm"

# The same files as a later version.
mkdir "$work/tree"
# rpm2cpio 4.18 ends in error on Tauri's packages, which do not record the size of their archive.
# One that is cut short is still caught, by cpio.
(cd "$work/tree" && { rpm2cpio "$package" || true; } | cpio -idm --quiet --no-absolute-filenames)
version="$(rpm -qp --nosignature --qf '%{VERSION}' "$package")"
{
	printf 'Name: cleanux\nVersion: %s.99\nRelease: 1\nSummary: A later CLeanux\nLicense: Apache-2.0\n' "$version"
	printf 'AutoReqProv: no\n%%description\nTest\n%%install\ncp -a %s/. %%{buildroot}/\n%%postun\n' "$work/tree"
	grep -v '^#' "$repo/packaging/linux/postun.sh"
	printf '%%files\n'
	(cd "$work/tree" && find . -type f -o -type l) | sed 's#^\.##; s#.*#"&"#'
} >"$work/later.spec"
rpmbuild -bb --quiet --target x86_64 --define "_topdir $work/rpmbuild" --define "_rpmdir $work" \
	--define '__os_install_post %{nil}' --define '_build_name_fmt later.rpm' --define 'debug_package %{nil}' \
	--define '_build_id_links none' --define '__docdir_path %{nil}' "$work/later.spec" >"$work/log" 2>&1 || {
	cat "$work/log" >&2
	exit 1
}
sign "$work/later.rpm" release
publish apt-later "$work/later.rpm"
