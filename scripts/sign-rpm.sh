#!/usr/bin/env bash
# Signs an RPM with the key of CLeanux's repositories, and checks the result. The package brings
# the public key that DNF will ask for: it has to be the half of the one that signs.
#
#   scripts/sign-rpm.sh PACKAGE.rpm GPG_KEYID      (the key must be in the caller's GNUPGHOME)
set -euo pipefail
[ $# -eq 2 ] || {
	echo "usage: $0 <package.rpm> <gpg-keyid>" >&2
	exit 1
}
package="$1"
keyid="$2"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# rpm2cpio 4.18 ends in error on Tauri's packages, which do not record the size of their archive.
# One that is cut short is still caught, by cpio.
{ rpm2cpio "$package" || true; } | cpio -i --quiet --to-stdout './etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux' >"$work/packaged.asc"
fingerprints() { gpg --batch --show-keys --with-colons "$1" | awk -F: '/^fpr/ {print $10}'; }
[ "$(fingerprints "$work/packaged.asc")" = "$keyid" ] || {
	echo "error: the package brings another key than the one it would be signed with" >&2
	exit 1
}

rpmsign --define "_gpg_name $keyid" --define '__gpg /usr/bin/gpg' --addsign "$package" >/dev/null
"$(dirname "${BASH_SOURCE[0]}")/check-rpm-signature.sh" "$work/packaged.asc" "$package"
