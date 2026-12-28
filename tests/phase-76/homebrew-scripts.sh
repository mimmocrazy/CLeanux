#!/usr/bin/env bash
# Phase 76 — the archive and the cask of a release, made from a folder of files with their names.
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT

fail() {
	echo "homebrew scripts: $1" >&2
	exit 1
}

release="$work/release"
mkdir "$release"
for file in CLeanux_1.2.3_amd64.AppImage cleanux-helper org.cleanux.helper.local.policy THIRD-PARTY-NOTICES; do
	echo "$file" >"$release/$file"
done
archive="$release/CLeanux_1.2.3_x86_64.tar.gz"

scripts/homebrew-payload.sh "$release" 1.2.3
first="$(sha256sum <"$archive")"
touch "$release"/*
scripts/homebrew-payload.sh "$release" 1.2.3
[[ "$first" == "$(sha256sum <"$archive")" ]] || fail "the same files gave another archive"

# Permissions, owner and names, as they come out of it.
expected='drwxr-xr-x 0/0 CLeanux/
-rwxr-xr-x 0/0 CLeanux/CLeanux.AppImage
-rw-r--r-- 0/0 CLeanux/THIRD-PARTY-NOTICES
-rwxr-xr-x 0/0 CLeanux/cleanux-helper
-rw-r--r-- 0/0 CLeanux/org.cleanux.helper.local.policy'
found="$(LC_ALL=C tar -tvzf "$archive" | awk '{print $1, $2, $NF}' | LC_ALL=C sort -k3)"
[[ "$found" == "$expected" ]] || fail "the archive holds: $found"

rm "$release/cleanux-helper" "$archive"
if scripts/homebrew-payload.sh "$release" 1.2.3 2>/dev/null || [[ -e "$archive" ]]; then
	fail "an archive was made without the helper"
fi

sum="$(printf '%064d' 7)"
cask="$(scripts/homebrew-cask.sh 1.2.3 "$sum")"
grep -qx '  version "1.2.3"' <<<"$cask" || fail "the cask has another version"
grep -qx "  sha256 \"$sum\"" <<<"$cask" || fail "the cask has another checksum"
! grep -q '@[A-Z0-9]*@' <<<"$cask" || fail "a placeholder was left in the cask"

# --zap promises to take the settings away: the folders are the ones the app really uses.
settings="$(sed -n 's/.*base\.join("\([a-z]*\)")\.join("preferences\.json").*/\1/p' src-tauri/src/preferences.rs)"
identifier="$(sed -n 's/.*"identifier": "\([^"]*\)".*/\1/p' src-tauri/tauri.conf.json)"
[[ -n "$settings" && -n "$identifier" ]] || fail "the app's own folders were not found"
for folder in "~/.config/$settings" "~/.local/share/$identifier"; do
	grep -qxF "    \"$folder\"," <<<"$cask" || fail "--zap leaves $folder"
done

for wrong in "v1.2.3 $sum" "1.2 $sum" "1.2.3 abc" '1.2.3"; system("x") '"$sum"; do
	# shellcheck disable=SC2086
	if scripts/homebrew-cask.sh $wrong >/dev/null 2>&1; then fail "accepted: $wrong"; fi
done
echo 'homebrew scripts: archive and cask passed'
