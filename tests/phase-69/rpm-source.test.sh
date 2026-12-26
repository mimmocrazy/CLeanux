#!/usr/bin/env bash
# Phase 69: the RPM brings the repository its updates come from, and takes it away. A wrong address
# or key would leave people without updates, so the files are checked here, together with the
# script that runs after a removal. Nothing outside a temporary folder is touched.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
failed=0
check() { if eval "$2"; then echo "ok: $1"; else echo "FAIL: $1"; failed=1; fi; }
source="$repo/packaging/linux/cleanux.repo"
conf="$repo/src-tauri/tauri.conf.json"
value() { sed -n "s/^$1=//p" "$source"; }

# --- The package and the installer add the same file ---------------------------------------------
body="$(sed -n '/cat >"$WORK\/cleanux.repo" <<-EOF/,/^\tEOF$/p' "$repo/scripts/install.sh" | sed '1d;$d;s/^\t*//')"
written="$(RPM_URL=https://mimmocrazy.github.io/cleanux-apt/rpm RPM_KEY=/etc/pki/rpm-gpg/RPM-GPG-KEY-cleanux \
	bash -c "cat <<EOF
$body
EOF")"
check "the installer writes the file the package brings" '[[ -n "$written" && "$written" == "$(<"$source")" ]]'
check "the README says the same" '[[ "$(grep -v "^#" "$source")" == "$(sed -n "/cleanux.repo <</,/^EOF$/p" "$repo/README.md" | sed "1d;\$d")" ]]'
check "it is beside the APT repository, where publish-apt.yml puts it" '[[ "$(value baseurl)" == "$(sed -n "s/^URIs: //p" "$repo/packaging/linux/cleanux.sources")/rpm/\$basearch" ]] && grep -qF "cleanux-apt-checkout/rpm/x86_64/" "$repo/.github/workflows/publish-apt.yml"'
check "DNF checks every package" '[[ "$(value gpgcheck)" == 1 && "$(value enabled)" == 1 ]]'
check "a repository that is down does not stop the system's updates" '[[ "$(value skip_if_unavailable)" == 1 ]]'
check "it is not asked for its index signature, which hangs older GNOME Software" '[[ "$(value repo_gpgcheck)" == 0 ]]'

# --- What the package holds ------------------------------------------------------------------------
key="$(value gpgkey)"
key="${key#file://}"
check "the key it names is in the package, and is the one of APT" '[[ "$(jq -r --arg key "$key" ".bundle.linux.rpm.files[\$key]" "$conf")" == "$(jq -r ".bundle.linux.deb.files[\"/usr/share/keyrings/cleanux-archive-keyring.asc\"]" "$conf")" ]]'
check "and so is the source" '[[ "$(jq -r ".bundle.linux.rpm.files[\"/etc/yum.repos.d/cleanux.repo\"]" "$conf")" == ../packaging/linux/cleanux.repo ]]'
check "the DEB has none of it" '! jq -r ".bundle.linux.deb.files | keys[]" "$conf" | grep -q "yum\|rpm-gpg"'
check "the installer knows the key by its fingerprint" 'grep -qF "KEY_FINGERPRINT:-$(gpg --batch --show-keys --with-colons "$repo/packaging/linux/cleanux-archive-keyring.asc" 2>/dev/null | awk -F: "/^fpr/ {print \$10}")}" "$repo/scripts/install.sh"'

# --- After a removal -------------------------------------------------------------------------------
script="$(jq -r .bundle.linux.rpm.postRemoveScript "$conf")"
check "the package runs its own script" '[[ "$script" == ../packaging/linux/postun.sh ]]'
sed "s#/usr/#$work/usr/#g" "$repo/packaging/linux/postun.sh" >"$work/postun"
doc="$work/usr/share/doc/cleanux" libexec="$work/usr/libexec/cleanux"
mkdir -p "$doc" "$libexec"
check "the empty folders go, their parents stay" 'sh "$work/postun" 0 && [[ ! -e "$doc" && ! -e "$libexec" && -d "${doc%/*}" && -d "${libexec%/*}" ]]'
check "with no folder it does nothing" 'sh "$work/postun" 0'
mkdir -p "$doc" "$libexec"
echo mine >"$doc/notes"
echo helper >"$libexec/cleanux-helper"
check "a folder with something in it stays as it is" 'sh "$work/postun" 1 && [[ "$(cat "$doc/notes")" == mine && -s "$libexec/cleanux-helper" ]]'

[[ "$failed" == 0 ]] && echo "All RPM source checks passed."
exit "$failed"
