#!/usr/bin/env bash
# Phase 65 — what the installer does and refuses, against a release served from this computer.
# sudo, apt-get and dnf are stand-ins that only write down how they were called, and every
# folder is temporary. The real package managers are in smoke-test-installers.sh.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
server=""
trap '[[ -z "$server" ]] || kill "$server" 2>/dev/null || true; rm -rf -- "$work"' EXIT

failed=0
ok() { echo "ok: $1"; }
bad() {
	echo "FAIL: $1" >&2
	sed 's/^/    /' "$work/out" >&2
	failed=1
}
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

# --- A release ---------------------------------------------------------------------------------
release="$work/www/release"
mkdir -p "$release" "$work/www/apt" "$work/stubs" "$work/policies"
make_release() {
	cat >"$release/CLeanux_9.9.9_amd64.AppImage" <<-SH
		#!/usr/bin/env bash
		# $1
		[[ "\$1" == --appimage-extract ]] || exit 1
		mkdir -p squashfs-root/usr/share/icons/hicolor/128x128/apps
		echo icon >squashfs-root/usr/share/icons/hicolor/128x128/apps/cleanux.png
	SH
	echo "rpm $1" >"$release/CLeanux-9.9.9-1.x86_64.rpm"
	echo "helper $1" >"$release/cleanux-helper"
	echo "policy $1" >"$release/org.cleanux.helper.policy"
	echo 'echo "helper script: $(cat "$1")"' >"$release/install-helper.sh"
	(cd "$release" && rm -f SHA256SUMS && sha256sum -- * >../sums && mv ../sums SHA256SUMS)
}
make_release first
printf -- '-----BEGIN PGP PUBLIC KEY BLOCK-----\n' >"$work/www/apt/cleanux-archive-keyring.asc"

(cd "$work/www" && exec python3 -I -u -m http.server --bind 127.0.0.1 0) >"$work/server.log" 2>&1 &
server=$!
for _ in $(seq 100); do
	port="$(grep -oP 'port \K[0-9]+' "$work/server.log" || true)"
	[[ -z "$port" ]] || break
	sleep 0.1
done
[[ -n "$port" ]]

for tool in apt-get dnf sudo; do
	cat >"$work/stubs/$tool" <<-SH
		#!/usr/bin/env bash
		echo "$tool \$*" >>"$work/calls"
		if [[ "\$*" == update* && "\$(cat "$work/busy" 2>/dev/null || echo 0)" -gt 0 ]]; then
			echo "\$((\$(cat "$work/busy") - 1))" >"$work/busy"
			echo "E: Could not get lock /var/lib/apt/lists/lock. It is held by process 1 (packagekitd)" >&2
			exit 100
		fi
		[[ "\$*" != *"\${REFUSE:-nothing refused}"* ]]
	SH
	chmod +x "$work/stubs/$tool"
done

# run METHOD ARGS… — the installer as if this were a system of that kind. setsid takes the
# terminal away, so a question can never wait for whoever runs the tests.
run() {
	local method="$1"
	shift
	: >"$work/calls"
	rc=0
	env -i HOME="$work/home" PATH="$work/stubs:/usr/bin:/bin" REFUSE="${REFUSE:-}" EXTRA="${EXTRA:-}" \
		CLEANUX_RELEASE_URL="${RELEASE:-http://127.0.0.1:$port/release}" \
		CLEANUX_APT_URL="http://127.0.0.1:$port/apt" \
		setsid --wait bash -c '
			source "$1"; method="$2"; policies="$3"; shift 3
			detect_method() { echo "$method"; }
			POLICY_DIR="$policies"
			APT_SOURCE="$HOME/etc/cleanux.sources" APT_SOURCE_OLD="$HOME/etc/cleanux.list" APT_KEY="$HOME/etc/key.asc" APT_KEY_OLD="$HOME/etc/key.gpg"
			RPM_REPO="$HOME/etc/cleanux.repo" RPM_KEY="$HOME/etc/rpm-key" DOC_DIR="$HOME/etc/doc"
			HELPER="$HOME/etc/cleanux-helper" POLICY="$HOME/etc/policy"
			dpkg-query() { return 1; }
			rpm() { return 1; }
			[[ -z "${EXTRA:-}" ]] || eval "$EXTRA"
			main "$@"
		' _ "$repo/scripts/install.sh" "$method" "$work/policies" "$@" >"$work/out" 2>&1 </dev/null || rc=$?
}
home="$work/home"
bin="$home/.local/bin"
menu="$home/.local/share/applications/cleanux.desktop"
said() { grep -qF -- "$1" "$work/out"; }
nothing_installed() { [[ -z "$(find "$home" -type f -o -type l 2>/dev/null)" ]]; }
mkdir -p "$home"

# --- Which way for which system ------------------------------------------------------------------
method_for() {
	printf '%s\n' "$1" >"$work/os-release"
	PATH="$work/stubs:$PATH" bash -c 'source "$1"; OS_RELEASE="$2"; detect_method' _ \
		"$repo/scripts/install.sh" "$work/os-release"
}
: >"$work/out"
if [[ ! -e /run/ostree-booted ]]; then
	while IFS='|' read -r want text; do
		check "$text goes to $want" '[[ "$(method_for "$(tr " " "\n" <<<"$text")")" == "$want" ]]'
	done <<-'LIST'
		apt|ID=ubuntu ID_LIKE=debian
		apt|ID=debian
		apt|ID=linuxmint ID_LIKE=ubuntu
		rpm|ID=fedora
		rpm|ID=nobara ID_LIKE=fedora
		appimage|ID=arch
		appimage|ID=opensuse-tumbleweed
		appimage|ID=rocky ID_LIKE=rhel,centos,fedora
	LIST
fi 2>/dev/null

# --- AppImage ------------------------------------------------------------------------------------
run appimage
check "without a terminal and without --yes it stops" '[[ $rc != 0 ]] && said "Nothing was changed"'
check "after saying what it would add" 'said "$bin/cleanux.AppImage" && said "$menu"'
check "and nothing was installed" 'nothing_installed && [[ ! -s "$work/calls" ]]'

run appimage --yes
check "installs the app" '[[ $rc == 0 ]] && cmp -s "$bin/cleanux.AppImage" "$release/CLeanux_9.9.9_amd64.AppImage" && [[ -x "$bin/cleanux.AppImage" ]]'
check "with a command, a menu entry and an icon" '[[ "$(readlink "$bin/cleanux")" == "$bin/cleanux.AppImage" ]] && grep -qF "Exec=\"$bin/cleanux.AppImage\"" "$menu" && [[ "$(cat "$home/.local/share/icons/hicolor/256x256/apps/cleanux.png")" == icon ]]'
check "and hands the checked helper to sudo, once" '[[ "$(grep -c "install-helper.sh .*/cleanux-helper" "$work/calls")" == 1 ]]'
if command -v desktop-file-validate >/dev/null; then
	check "the menu entry is valid" 'desktop-file-validate "$menu"'
fi

make_release second
run appimage --yes
check "running it again updates the app" '[[ $rc == 0 ]] && grep -q second "$bin/cleanux.AppImage"'

for victim in CLeanux_9.9.9_amd64.AppImage cleanux-helper install-helper.sh org.cleanux.helper.policy; do
	make_release third
	echo altered >>"$release/$victim"
	run appimage --yes
	check "an altered $victim is refused and the old app stays" '[[ $rc != 0 ]] && said "does not match its checksum" && grep -q second "$bin/cleanux.AppImage" && [[ ! -s "$work/calls" ]]'
done
make_release third
sed -i '/cleanux-helper/d' "$release/SHA256SUMS"
run appimage --yes
check "a file without a checksum is refused" '[[ $rc != 0 ]] && said "no checksum for cleanux-helper" && [[ ! -s "$work/calls" ]]'
rm "$release/SHA256SUMS"
run appimage --yes
check "a release without checksums is refused" '[[ $rc != 0 ]] && said "Nothing was changed"'
make_release third
RELEASE=http://127.0.0.1:9 run appimage --yes
check "no network: it says so and changes nothing" '[[ $rc != 0 ]] && said "could not download" && grep -q second "$bin/cleanux.AppImage"'
REFUSE=install-helper.sh run appimage --yes
check "a refused password still leaves a working app" '[[ $rc == 0 ]] && said "The helper was not installed" && grep -q third "$bin/cleanux.AppImage"'
EXTRA='MIN_GLIBC=99' run appimage --yes
check "a system that is too old is told before anything is downloaded" '[[ $rc != 0 ]] && said "glibc 99 or newer"'

# --- Removing ------------------------------------------------------------------------------------
echo mine >"$home/keep"
run none --uninstall
check "removing without an answer removes nothing" '[[ $rc != 0 && -e "$bin/cleanux.AppImage" ]] && said "$bin/cleanux.AppImage"'
run none --uninstall --yes
check "removes what it lists and nothing else" '[[ $rc == 0 && "$(find "$home" -type f -o -type l)" == "$home/keep" ]]'
run none --uninstall --yes
check "and then finds nothing" '[[ $rc == 0 ]] && said "not installed"'
echo other >"$bin/cleanux"
run none --uninstall --yes
check "another program called cleanux is left alone" '[[ "$(cat "$bin/cleanux")" == other ]]'
rm "$bin/cleanux" "$home/keep"

# --- Package managers ----------------------------------------------------------------------------
EXTRA='as_root() { "$@"; }' run apt
check "apt: says where it installs from and stops without an answer" '[[ $rc != 0 ]] && said "127.0.0.1:$port/apt" && nothing_installed && [[ ! -s "$work/calls" ]]'
mkdir "$home/etc" && echo "deb http://127.0.0.1/apt stable main" >"$home/etc/cleanux.list"
EXTRA='as_root() { "$@"; }' run apt --yes
check "apt: adds the signed source and installs the package" '[[ $rc == 0 ]] && grep -qxF "Signed-By: $home/etc/key.asc" "$home/etc/cleanux.sources" && grep -q "apt-get install -y cleanux" "$work/calls"'
check "apt: the source written by 1.1.0 goes, so that there is one" '[[ ! -e "$home/etc/cleanux.list" ]]'
rm -r "$home/etc"
EXTRA='as_root() { "$@"; }' REFUSE=update run apt --yes
check "apt: a refused repository does not stay behind" '[[ $rc != 0 ]] && said "APT refused" && nothing_installed && ! grep -q "install -y" "$work/calls"'
mkdir -p "$home/etc" && echo mine >"$home/etc/cleanux.sources"
EXTRA='as_root() { "$@"; }' REFUSE=update run apt --yes
check "apt: when it was there already, a failed refresh does not take it away" '[[ $rc != 0 ]] && said "Nothing was installed" && [[ -s "$home/etc/cleanux.sources" && -s "$home/etc/key.asc" ]]'
rm -r "$home/etc"
echo 2 >"$work/busy"
EXTRA='as_root() { "$@"; }; APT_PAUSE=1' run apt --yes
check "apt: busy with another program, it waits and goes on" '[[ $rc == 0 && "$(grep -c "Waiting for it to finish" "$work/out")" == 1 ]] && grep -q "apt-get install -y cleanux" "$work/calls"'
rm -r "$home/etc"
echo 99 >"$work/busy"
EXTRA='as_root() { "$@"; }; APT_PAUSE=1 APT_PATIENCE=2' run apt --yes
check "apt: busy for too long, it says so and leaves nothing" '[[ $rc != 0 ]] && said "another program kept APT busy" && ! said "APT refused" && nothing_installed'
rm "$work/busy"
echo "<html>not found</html>" >"$work/www/apt/cleanux-archive-keyring.asc"
EXTRA='as_root() { "$@"; }' run apt --yes
check "apt: something that is not a key is refused" '[[ $rc != 0 ]] && said "is not a key" && nothing_installed && [[ ! -s "$work/calls" ]]'
EXTRA='as_root() { "$@"; }' run rpm --yes
check "dnf: the same for the key of its repository" '[[ $rc != 0 ]] && said "is not a key" && nothing_installed && [[ ! -s "$work/calls" ]]'
printf -- '-----BEGIN PGP PUBLIC KEY BLOCK-----\n' >"$work/www/apt/cleanux-archive-keyring.asc"
EXTRA='as_root() { "$@"; }' run rpm
check "dnf: says what it adds and stops without an answer" '[[ $rc != 0 ]] && said "127.0.0.1:$port/apt/rpm" && said "$home/etc/cleanux.repo" && said "$home/etc/rpm-key" && nothing_installed && [[ ! -s "$work/calls" ]]'
EXTRA='as_root() { "$@"; }' run rpm --yes
check "dnf: adds the signed repository and installs the package" '[[ $rc == 0 ]] && grep -qxF "gpgkey=file://$home/etc/rpm-key" "$home/etc/cleanux.repo" && grep -qxF gpgcheck=1 "$home/etc/cleanux.repo" && [[ "$(tail -n1 "$work/calls")" == "dnf install -y cleanux" ]]'
rm -r "$home/etc"
EXTRA='as_root() { "$@"; }; rpm() { [[ "$*" == "-q cleanux" ]]; }' run rpm --yes
check "dnf: over an older version it asks for the update, which an install would not do" '[[ $rc == 0 && "$(tail -n1 "$work/calls")" == "dnf upgrade -y cleanux" ]]'
rm -r "$home/etc"
for refused in makecache install; do
	EXTRA='as_root() { "$@"; }' REFUSE="$refused" run rpm --yes
	check "dnf: when it refuses to $refused, the repository does not stay behind" '[[ $rc != 0 ]] && said "removed again" && nothing_installed'
done
mkdir -p "$home/etc" && echo mine >"$home/etc/cleanux.repo"
EXTRA='as_root() { "$@"; }' REFUSE=makecache run rpm --yes
check "dnf: when it was there already, a failure does not take it away" '[[ $rc != 0 ]] && said "Nothing was installed" && [[ -s "$home/etc/cleanux.repo" && -s "$home/etc/rpm-key" ]]'
rm -r "$home/etc"
# The names RPM gives to an accepted key: other people's, ours in RPM 6, ours in older ones.
keys='rpm() {
	[[ "$1" != -e ]] || { echo "rpm $*" >>"$HOME/../calls"; return 0; }
	[[ "$2" == gpg-pubkey ]] || return 1
	echo "aaaabbbb gpg-pubkey-aaaabbbb-1"
	echo "OURS gpg-pubkey-OURS-2"
}; as_root() { "$@"; };'
for ours in 1154bf18046aa3da5a491f2388ee70e9c152e4a9 c152e4a9; do
	EXTRA="${keys//OURS/$ours}" run none --uninstall --yes
	check "removing forgets the key DNF accepted (${#ours} digits), and only that" '[[ $rc == 0 ]] && said "the key of CLeanux" && [[ "$(grep -c "^rpm" "$work/calls")" == 1 ]] && grep -q "gpg-pubkey-$ours-2" "$work/calls"'
done

run none --nonsense
check "an unknown option changes nothing" '[[ $rc != 0 ]] && said "unknown option"'
exit "$failed"
