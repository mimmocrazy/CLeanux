#!/usr/bin/env bash
# Checks that every package given is whole and signed with this key, and no other: the question DNF
# asks on the user's computer, asked before the package leaves ours.
#
#   scripts/check-rpm-signature.sh PUBLIC_KEY PACKAGE.rpm…
set -euo pipefail
[ $# -ge 2 ] || {
	echo "usage: $0 <public-key-file> <package.rpm>..." >&2
	exit 1
}
key="$1"
shift
db="$(mktemp -d)"
trap 'rm -rf "$db"' EXIT
rpmkeys --dbpath "$db" --import "$key"
for package in "$@"; do
	# A package without a signature passes the plain check: only a stricter level refuses it.
	rpmkeys --dbpath "$db" --define '_pkgverify_level all' --checksig "$package" >&2 || {
		echo "error: $(basename "$package") is not signed with the key of this repository" >&2
		exit 1
	}
done
