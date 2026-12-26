#!/usr/bin/env bash
# Adds to a release its three packages under names without the version, and lists them in
# SHA256SUMS. The website links to releases/latest/download/NAME, which is then always the latest.
#
#   fixed-names.sh DIRECTORY
set -euo pipefail
cd -- "${1:?usage: $0 DIRECTORY}"
sha256sum --check --strict --quiet SHA256SUMS
shopt -s nullglob
add() { # fixed name, the file it copies
	[[ $# -eq 2 ]] || { echo "fixed-names.sh: there must be one file to call $1" >&2; exit 1; }
	[[ ! -e "$1" ]] || { echo "fixed-names.sh: $1 is there already" >&2; exit 1; }
	cp -- "$2" "$1"
	sha256sum -- "$1" >>SHA256SUMS
}
add CLeanux_amd64.deb CLeanux_[0-9]*_amd64.deb
add CLeanux_x86_64.rpm CLeanux-[0-9]*.x86_64.rpm
add CLeanux_amd64.AppImage CLeanux_[0-9]*_amd64.AppImage
sha256sum --check --strict --quiet SHA256SUMS
