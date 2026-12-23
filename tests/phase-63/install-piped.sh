#!/usr/bin/env bash
# Phase 63 — `curl … | bash` must run the installer. It used to print nothing and exit 0.
#
# The release is an address nothing listens on, and the destination is a temporary folder:
# the script starts, says so, and fails before it could download or install anything. PATH holds
# no apt-get, so it cannot take the branch that installs a package.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

mkdir "$work/bin"
for tool in bash cat uname mktemp mkdir rm grep sed awk tr cut head curl sha256sum dirname basename id getconf sort; do
	path="$(command -v "$tool" || true)"
	if [[ -n "$path" ]]; then ln -s "$path" "$work/bin/$tool"; fi
done

run() {
	env -i HOME="$work" PATH="$work/bin" \
		CLEANUX_INSTALL_DEST_DIR="$work/dest" CLEANUX_RELEASE_URL="http://127.0.0.1:9/none" \
		bash "$@" 2>&1 || true
}

piped="$(run <scripts/install.sh)"
direct="$(run scripts/install.sh)"
sourced="$(run -c 'source scripts/install.sh; echo sourced')"

for output in "$piped" "$direct"; do
	if [[ "$output" != *"could not download the list of files"* ]]; then
		echo "FAIL: the installer did not run; it printed: $output" >&2
		exit 1
	fi
done
if [[ "$sourced" != "sourced" ]]; then
	echo "FAIL: sourcing the script must not run it; it printed: $sourced" >&2
	exit 1
fi
if [[ -e "$work/dest/cleanux.AppImage" ]]; then
	echo "FAIL: something was installed" >&2
	exit 1
fi
echo "ok: the installer runs when piped and when executed, and not when sourced"
