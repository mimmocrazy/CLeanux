#!/usr/bin/env bash
# The DEB brings the repository its updates come from. A wrong address or key would leave people
# without updates, or with warnings from APT, so the files are checked here, together with the
# script that removes the file left by the installer of 1.1.0. Nothing outside a temporary folder
# is touched.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0
check() { if eval "$2"; then echo "ok: $1"; else echo "FAIL: $1"; failed=1; fi; }
source="$repo/packaging/linux/cleanux.sources"
key="$repo/packaging/linux/cleanux-archive-keyring.asc"

# --- The package and the installer add the same file ---------------------------------------------
body="$(sed -n '/cat >"$WORK\/cleanux.sources" <<-EOF/,/^\tEOF$/p' "$repo/scripts/install.sh" | sed '1d;$d;s/^\t*//')"
written="$(APT_URL=https://mimmocrazy.github.io/cleanux-apt APT_KEY=/usr/share/keyrings/cleanux-archive-keyring.asc \
	bash -c "cat <<EOF
$body
EOF")"
check "the installer writes the file the package brings" '[[ -n "$written" && "$written" == "$(<"$source")" ]]'
check "the installer's repository is that one" 'grep -qF "APT_URL=\"\${CLEANUX_APT_URL:-$(sed -n "s/^URIs: //p" "$source")}\"" "$repo/scripts/install.sh"'
check "the README says the same" '[[ "$(grep -v "^#" "$source")" == "$(sed -n "/cleanux.sources <</,/^EOF$/p" "$repo/README.md" | sed "1d;\$d")" ]]'
check "both files go where the source says" 'jq -e ".bundle.linux.deb.files | has(\"/etc/apt/sources.list.d/cleanux.sources\") and has(\"$(sed -n "s/^Signed-By: //p" "$source")\")" "$repo/src-tauri/tauri.conf.json" >/dev/null'

# --- The key -------------------------------------------------------------------------------------
export GNUPGHOME="$work/gnupg"
mkdir -m 700 "$GNUPGHOME"
listing="$(gpg --batch --show-keys --with-colons "$key" 2>/dev/null)"
check "one key, the one that signs the repository" '[[ "$(awk -F: "/^fpr/ {print \$10}" <<<"$listing")" == 1154BF18046AA3DA5A491F2388EE70E9C152E4A9 ]]'
check "and only its public half" '! grep -q "^sec" <<<"$listing" && ! grep -q PRIVATE "$key"'

# --- APT reads the source ------------------------------------------------------------------------
if command -v apt-get >/dev/null; then
	mkdir -p "$work/apt/lists/partial"
	uris="$(apt-get -o Dir::Etc::sourcelist="$source" -o Dir::Etc::sourceparts=- \
		-o Dir::State::lists="$work/apt/lists" -o APT::Architecture=amd64 --print-uris update 2>&1)"
	check "APT understands it" 'grep -qF "https://mimmocrazy.github.io/cleanux-apt/dists/stable/InRelease" <<<"$uris" && ! grep -q "^[WE]:" <<<"$uris"'
fi

# --- The script that runs after unpacking ---------------------------------------------------------
sed "s#/etc/apt#$work/etc#" "$repo/packaging/linux/postinst.sh" >"$work/postinst"
list="$work/etc/sources.list.d/cleanux.list"
mkdir -p "$(dirname "$list")"
cp "$source" "$(dirname "$list")/"
ours='deb [arch=amd64 signed-by=/usr/share/keyrings/cleanux-archive-keyring.asc] https://mimmocrazy.github.io/cleanux-apt stable main'
after() { # contents — what is left of the old file
	printf '%s\n' "$1" >"$list"
	sh "$work/postinst" "${2:-configure}" "" || echo "exit $?"
	[[ ! -e "$list" ]] || cat "$list"
}
check "the file of 1.1.0 goes" '[[ -z "$(after "$ours")" ]]'
check "also when the system had switched it off" '[[ -z "$(after "# $ours # disabled on upgrade")" ]]'
both="$ours"$'\n''deb https://example.org/other stable main'
check "a file with another repository in it stays as it is" '[[ "$(after "$both")" == "$both" ]]'
other='deb https://example.org/cleanux stable main'
check "somebody else's file stays" '[[ "$(after "$other")" == "$other" ]]'
check "only when the package is being set up" '[[ "$(after "$ours" abort-upgrade)" == "$ours" ]]'
rm "$list"
check "with no old file it does nothing" 'sh "$work/postinst" configure 1.1.0'

[[ "$failed" == 0 ]] && echo "All APT source checks passed."
exit "$failed"
