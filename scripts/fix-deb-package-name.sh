#!/usr/bin/env bash
# Rewrites a .deb's internal Package: control field and renames the file to match Debian's
# <package>_<version>_<arch>.deb convention. Prints the resulting file's path on stdout.
#
# Exists because Tauri's Debian bundler derives the package name by kebab-casing
# `productName` (via the `heck` crate), and two capital letters back to back trip its
# acronym-splitting rule: "CLeanux" -> "c-leanux", not "cleanux". Fixing this at the source
# (renaming productName) would also change the app's window title and .desktop entry, and
# need a full rebuild. Both release downloads and the APT pool must use the same
# package identity so they can be upgraded interchangeably.
set -euo pipefail

usage() {
	echo "usage: $0 <deb-path> <desired-package-name>" >&2
	exit 1
}

[ $# -eq 2 ] || usage

DEB_PATH="$1"
DESIRED_NAME="$2"
[[ "$DESIRED_NAME" =~ ^[a-z0-9][a-z0-9+.-]+$ ]] || usage

[ -f "$DEB_PATH" ] || {
	echo "error: '$DEB_PATH' not found" >&2
	exit 1
}

CURRENT_NAME="$(dpkg-deb -f "$DEB_PATH" Package)"
VERSION="$(dpkg-deb -f "$DEB_PATH" Version)"
ARCH="$(dpkg-deb -f "$DEB_PATH" Architecture)"

OUT_DIR="$(cd "$(dirname "$DEB_PATH")" && pwd)"
OUT_PATH="$OUT_DIR/${DESIRED_NAME}_${VERSION}_${ARCH}.deb"

if [ "$CURRENT_NAME" = "$DESIRED_NAME" ]; then
	# Already correct (a future Tauri release, or a productName change, could fix the
	# root cause upstream) — just make sure the filename matches the convention too.
	if [ "$(cd "$(dirname "$DEB_PATH")" && pwd)/$(basename "$DEB_PATH")" != "$OUT_PATH" ]; then
		cp "$DEB_PATH" "$OUT_PATH"
	fi
	echo "$OUT_PATH"
	exit 0
fi

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

dpkg-deb -R "$DEB_PATH" "$WORKDIR/extracted"
sed -i "s/^Package: .*/Package: $DESIRED_NAME/" "$WORKDIR/extracted/DEBIAN/control"
if [[ "$CURRENT_NAME" == c-leanux && "$DESIRED_NAME" == cleanux ]]; then
	# The older direct download owns the same executable, helper and policy.
	sed -i '/^Package: cleanux$/a Conflicts: c-leanux\nReplaces: c-leanux' "$WORKDIR/extracted/DEBIAN/control"
fi
dpkg-deb --build --root-owner-group "$WORKDIR/extracted" "$OUT_PATH" >/dev/null

echo "$OUT_PATH"
