#!/usr/bin/env bash
# Refuses a release whose tag and version numbers disagree. Prints the version when they agree.
#   scripts/check-release-version.sh v1.1.0
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
tag="${1:?usage: $0 TAG}"
[[ "$tag" =~ ^v([0-9]+\.[0-9]+\.[0-9]+)$ ]] || {
	echo "'$tag' is not a version tag such as v1.2.3" >&2
	exit 1
}
version="${BASH_REMATCH[1]}"

first() { grep -oPm1 "$1" "$2" || true; }
failed=0
while IFS='|' read -r file found; do
	[[ "$found" != "$version" ]] || continue
	echo "$file says '${found}', the tag says '$version'" >&2
	failed=1
done <<-LIST
	Cargo.toml|$(first '^version = "\K[^"]+' Cargo.toml)
	Cargo.lock|$(grep -A1 '^name = "cleanux-helper"$' Cargo.lock | grep -oP '^version = "\K[^"]+' || true)
	package.json|$(first '^\s*"version": "\K[^"]+' package.json)
	package-lock.json|$(first '^\s*"version": "\K[^"]+' package-lock.json)
	src-tauri/tauri.conf.json|$(first '^\s*"version": "\K[^"]+' src-tauri/tauri.conf.json)
	packaging/linux/org.cleanux.app.metainfo.xml|$(first '<release version="\K[^"]+' packaging/linux/org.cleanux.app.metainfo.xml)
LIST
[[ "$failed" -eq 0 ]] || exit 1
echo "$version"
