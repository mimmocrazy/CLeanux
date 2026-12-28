#!/usr/bin/env bash
# Puts what the Homebrew cask installs into one archive, because a cask downloads one file:
# the AppImage, the part that runs as administrator and its polkit policy.
#
# Usage: homebrew-payload.sh <folder with the release files> <version>
# Writes CLeanux_<version>_x86_64.tar.gz in that folder.
set -euo pipefail

dir="$(cd "$1" && pwd)"
version="$2"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

install -d -m 0755 "$work/CLeanux"
install -m 0755 "$dir/CLeanux_${version}_amd64.AppImage" "$work/CLeanux/CLeanux.AppImage"
install -m 0755 "$dir/cleanux-helper" "$work/CLeanux/cleanux-helper"
install -m 0644 "$dir/org.cleanux.helper.local.policy" "$dir/THIRD-PARTY-NOTICES" "$work/CLeanux/"

# The same files always give the same archive.
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime=@0 -C "$work" -cf - CLeanux |
	gzip -n >"$dir/CLeanux_${version}_x86_64.tar.gz"
