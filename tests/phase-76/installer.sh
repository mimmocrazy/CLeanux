#!/usr/bin/env bash
# Phase 76 — the installer on an image-based system (Silverblue, Bluefin), against a release
# served from this computer. sudo is a stand-in that only writes down how it was called and
# every folder is temporary. The real system is in tests/phase-76/SMOKE.md.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
server=""
trap '[[ -z "$server" ]] || kill "$server" 2>/dev/null || true; rm -rf -- "$work"' EXIT

failed=0
check() {
	if eval "$2"; then
		echo "ok: $1"
	else
		echo "FAIL: $1" >&2
		sed 's/^/    /' "$work/out" >&2
		failed=1
	fi
}
said() { grep -qF -- "$1" "$work/out"; }

release="$work/www"
home="$work/home"
mkdir -p "$release" "$work/stubs" "$home"
printf '#!/usr/bin/env bash\nexit 1\n' >"$release/CLeanux_9.9.9_amd64.AppImage"
for file in cleanux-helper install-helper.sh org.cleanux.helper.policy org.cleanux.helper.local.policy; do
	echo "$file" >"$release/$file"
done
(cd "$release" && sha256sum -- * >../sums && mv ../sums SHA256SUMS)
printf '#!/usr/bin/env bash\necho "sudo $*" >>"%s/calls"\nls "$(dirname "$2")" >"%s/beside"\n' "$work" "$work" >"$work/stubs/sudo"
chmod +x "$work/stubs/sudo"

(cd "$release" && exec python3 -I -u -m http.server --bind 127.0.0.1 0) >"$work/server.log" 2>&1 &
server=$!
for _ in $(seq 100); do
	port="$(grep -oP 'port \K[0-9]+' "$work/server.log" || true)"
	[[ -z "$port" ]] || break
	sleep 0.1
done
[[ -n "$port" ]]

run() {
	: >"$work/calls"
	rc=0
	env -i HOME="$home" PATH="$work/stubs:/usr/bin:/bin" EXTRA="${EXTRA:-}" \
		CLEANUX_RELEASE_URL="http://127.0.0.1:$port" \
		setsid --wait bash -c '
			source "$1"; shift
			etc="$HOME/etc"
			IMAGE_MARKER="$etc/ostree-booted" POLICY_DIR="$etc/no-such-folder"
			HELPER="$etc/cleanux/cleanux-helper" POLICY="$etc/packaged.policy"
			HELPER_LOCAL="$etc/local/cleanux-helper" POLICY_LOCAL="$etc/actions/org.cleanux.helper.local.policy"
			APT_SOURCE="$etc/a" APT_SOURCE_OLD="$etc/b" APT_KEY="$etc/c" APT_KEY_OLD="$etc/d"
			RPM_REPO="$etc/e" RPM_KEY="$etc/f" DOC_DIR="$etc/doc"
			dpkg-query() { return 1; }
			rpm() { return 1; }
			eval "$EXTRA"
			main "$@"
		' _ "$repo/scripts/install.sh" "$@" >"$work/out" 2>&1 </dev/null || rc=$?
}

mkdir -p "$home/etc"
: >"$home/etc/ostree-booted"

run
check "says where the helper goes before asking" '[[ $rc != 0 ]] && said "$home/etc/local/cleanux-helper" && said "$home/etc/actions/org.cleanux.helper.local.policy"'
check "and changes nothing without an answer" '[[ ! -s "$work/calls" && ! -e "$home/.local" ]]'

run --yes
check "installs the app and its helper, never with dnf" '[[ $rc == 0 && -x "$home/.local/bin/cleanux.AppImage" ]] && [[ "$(grep -c "^sudo bash .*install-helper.sh .*/cleanux-helper$" "$work/calls")" == 1 ]] && [[ "$(wc -l <"$work/calls")" == 1 ]]'
check "with the policy of that place beside the script" 'grep -qx org.cleanux.helper.local.policy "$work/beside" && ! grep -qx org.cleanux.helper.policy "$work/beside"'

echo altered >>"$release/org.cleanux.helper.local.policy"
run --yes
check "an altered policy is refused before any password" '[[ $rc != 0 ]] && said "does not match its checksum" && [[ ! -s "$work/calls" ]]'

mkdir -p "$home/etc/local" "$home/etc/actions"
echo helper >"$home/etc/local/cleanux-helper"
echo policy >"$home/etc/actions/org.cleanux.helper.local.policy"
echo other >"$home/etc/actions/other.policy"
EXTRA='as_root() { "$@"; }' run --uninstall
check "removing lists them first" '[[ $rc != 0 ]] && said "$home/etc/local/cleanux-helper" && said "$home/etc/actions/org.cleanux.helper.local.policy" && [[ -e "$home/etc/local/cleanux-helper" ]]'
EXTRA='as_root() { "$@"; }' run --uninstall --yes
check "and then takes away those, their folder and nothing else" '[[ $rc == 0 && ! -e "$home/etc/local" && ! -e "$home/.local/bin/cleanux.AppImage" && "$(ls "$home/etc/actions")" == other.policy ]]'

exit "$failed"
