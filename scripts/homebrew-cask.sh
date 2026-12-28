#!/usr/bin/env bash
# Prints the Homebrew cask of a release, from packaging/homebrew/cleanux.rb.in.
#
# Usage: homebrew-cask.sh <version> <sha256 of CLeanux_<version>_x86_64.tar.gz>
set -euo pipefail

[[ "${1:-}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
	echo "homebrew-cask.sh: \"${1:-}\" is not a version" >&2
	exit 1
}
[[ "${2:-}" =~ ^[0-9a-f]{64}$ ]] || {
	echo "homebrew-cask.sh: \"${2:-}\" is not a sha256" >&2
	exit 1
}
sed -e "s/@VERSION@/$1/" -e "s/@SHA256@/$2/" "$(dirname "$0")/../packaging/homebrew/cleanux.rb.in"
