#!/usr/bin/env bash
# Phase 65 — the installer with real packages and real package managers, in throwaway containers.
# The release and the APT repository are served from this computer and signed with a key made for
# the occasion. Needs Docker and the network (for the distributions' own packages), which is why
# `make check` leaves it out.
#
#   bash tests/phase-65/smoke-test-installers.sh PACKAGES_DIR [image...]
#
# PACKAGES_DIR holds what release.yml publishes: DEB, RPM, AppImage, helper, policy.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${1:-}" != --guest ]]; then
	repo="$(cd "$here/../.." && pwd)"
	packages="$(cd "${1:?usage: $0 PACKAGES_DIR [image...]}" && pwd)"
	shift
	images=("$@")
	[[ $# -gt 0 ]] || images=(ubuntu:24.04 debian:13 fedora:44 archlinux:latest)
	work="$(mktemp -d)"
	server=""
	trap '[[ -z "$server" ]] || kill "$server" 2>/dev/null || true; rm -rf -- "$work"' EXIT
	www="$work/www"

	# --- The release, and one with an altered RPM and AppImage
	mkdir -p "$www/release"
	cp "$packages"/CLeanux_*.deb "$packages"/CLeanux-*.rpm "$packages"/CLeanux_*.AppImage \
		"$packages"/cleanux-helper "$packages"/org.cleanux.helper.policy "$www/release/"
	cp "$repo/packaging/install-helper.sh" "$repo/scripts/install.sh" "$www/release/"
	(cd "$www/release" && sha256sum -- * >"$work/sums" && mv "$work/sums" SHA256SUMS)
	cp -r "$www/release" "$www/release-altered"
	for file in "$www"/release-altered/*.{rpm,AppImage}; do printf 'x' >>"$file"; done

	# --- APT repositories: this version, a later one, an altered package, someone else's key
	export GNUPGHOME="$work/gnupg"
	mkdir -m 700 "$GNUPGHOME"
	for who in release stranger; do
		gpg --batch --quiet --passphrase '' --quick-gen-key "CLeanux $who test <$who@example.invalid>" ed25519 sign never
	done
	deb="$(bash "$repo/scripts/fix-deb-package-name.sh" "$(ls "$www"/release/*.deb)" cleanux)"
	mv "$deb" "$work/built.deb"
	# Without the store card: its catalogue needs the published images, and has a test of its own
	# (tests/phase-68/store-catalogue.test.sh).
	dpkg-deb -R "$work/built.deb" "$work/later"
	mv "$work/later/usr/share/metainfo/org.cleanux.app.metainfo.xml" "$work/"
	dpkg-deb --build --root-owner-group "$work/later" "$work/current.deb" >/dev/null
	sed -i 's/^Version: .*/&.99/' "$work/later/DEBIAN/control"
	dpkg-deb --build --root-owner-group "$work/later" "$work/later.deb" >/dev/null
	apt_repo() { # name deb key
		mkdir -p "$www/$1/pool/main/c/cleanux"
		cp "$2" "$www/$1/pool/main/c/cleanux/cleanux_$(dpkg-deb -f "$2" Version)_amd64.deb"
		bash "$repo/scripts/build-apt-repo.sh" "$www/$1" stable "$3@example.invalid" >/dev/null
	}
	apt_repo apt "$work/current.deb" release
	cp -r "$www/apt" "$www/apt-altered"
	apt_repo apt-later "$work/later.deb" release
	apt_repo apt-stranger "$work/current.deb" stranger
	cp "$www/apt/cleanux-archive-keyring.asc" "$www/apt-stranger/"
	# Same size, other content: only the signed checksum can tell.
	printf 'x' | dd of="$(ls "$www"/apt-altered/pool/main/c/cleanux/*.deb)" bs=1 seek=200000 conv=notrunc status=none

	(cd "$www" && exec python3 -I -u -m http.server --bind 127.0.0.1 0) >"$work/server.log" 2>&1 &
	server=$!
	port=""
	for _ in $(seq 100); do
		port="$(grep -oP 'port \K[0-9]+' "$work/server.log" || true)"
		[[ -z "$port" ]] || break
		sleep 0.1
	done

	pids=()
	for image in "${images[@]}"; do
		docker run --rm --network host -e BASE="http://127.0.0.1:$port" -v "$here:/test:ro" "$image" \
			bash /test/smoke-test-installers.sh --guest >"$work/${image//[:\/]/-}.log" 2>&1 &
		pids+=($!)
	done
	failed=0
	for i in "${!images[@]}"; do
		log="$work/${images[$i]//[:\/]/-}.log"
		if wait "${pids[$i]}"; then echo "PASS ${images[$i]}"; else
			failed=1
			echo "FAIL ${images[$i]}"
			tail -40 "$log" | sed 's/^/  | /'
		fi
		grep -aE '^(ok|not ok)' "$log" | sed 's/^/  /' || true
	done
	exit "$failed"
fi

# --- Inside the container ------------------------------------------------------------------------
[[ -f /.dockerenv ]] || { echo "Only for a disposable container." >&2; exit 1; }
source /etc/os-release
rc=0
check() { if eval "$2"; then echo "ok $1"; else echo "not ok $1"; rc=1; fi; }
helper=/usr/libexec/cleanux/cleanux-helper
installer() { # release repository args…
	local release="$1" apt="$2"
	shift 2
	curl -fsSL "$BASE/release/install.sh" |
		CLEANUX_RELEASE_URL="$BASE/$release" CLEANUX_APT_URL="$BASE/$apt" bash -s -- "$@" 2>&1 | tee /tmp/said
}
answers() { # what a person types
	printf '%s\n' "$1" | script -qec "curl -fsSL $BASE/release/install.sh |
		CLEANUX_RELEASE_URL=$BASE/release CLEANUX_APT_URL=$BASE/apt bash -s -- $2" /dev/null | tee /tmp/said
	return "${PIPESTATUS[1]}"
}
works() {
	[[ "$(printf '{"protocol_version":2,"action":"ping","echo":"hello"}' | "$helper" 2>/dev/null)" == *'"echo":"hello"'* ]]
}
# A helper left by an older CLeanux, which would refuse everything this version asks. No package
# owns it, so only the installation itself can put it right.
leave_old_helper() {
	local as_root=()
	[[ $EUID -eq 0 ]] || as_root=(sudo)
	"${as_root[@]}" mkdir -p "$(dirname "$helper")"
	printf '#!/bin/sh\necho %s\n' "'{\"status\":\"rejected\",\"reason\":\"unsupported protocol version: 2, expected 1\"}'" |
		"${as_root[@]}" tee "$helper" >/dev/null
	"${as_root[@]}" chmod 755 "$helper"
}
no_missing_library() { [[ -x "$1" ]] && ! ldd "$1" | grep -q 'not found'; }

case "$ID" in
ubuntu | debian)
	export DEBIAN_FRONTEND=noninteractive
	apt-get update -q
	apt-get install -yq --no-install-recommends curl ca-certificates
	version() { dpkg-query -W -f='${Version}' cleanux 2>/dev/null; }
	source=/etc/apt/sources.list.d/cleanux.sources
	key=/usr/share/keyrings/cleanux-archive-keyring.asc
	clean() { [[ ! -e "$source" && ! -e "$key" ]]; }

	check "someone else's signature is refused and nothing stays" '! installer release apt-stranger --yes && clean && [[ -z "$(version)" ]]'
	check "apt still works afterwards" 'apt-get update -q'
	check "answering no changes nothing" '! answers n "" && grep -q "Nothing was changed" /tmp/said && clean'
	check "an altered package is refused" '! installer release apt-altered --yes && [[ -z "$(version)" ]]'
	leave_old_helper
	check "answering yes installs it, over an old helper too" '! works && answers y "" && no_missing_library /usr/bin/cleanux && works'
	before="$(version)"
	# The package brings its own source and key, those of the real repository. Back to this one.
	check "one source, the package's own" '[[ "$(ls /etc/apt/sources.list.d/cleanux*)" == "$source" ]] && dpkg -S "$source" "$key" && ! grep -q "$BASE" "$source"'
	sed -i "s#^URIs: .*#URIs: $BASE/apt-later#" "$source"
	curl -fsSo "$key" "$BASE/apt/cleanux-archive-keyring.asc"
	check "the system's own upgrade brings the next version" 'apt-get update -q && apt-get upgrade -yq && [[ "$(version)" == "$before.99" ]]'
	check "removing asks, and no is no" '! answers n --uninstall && grep -q "package cleanux" /tmp/said && [[ -n "$(version)" ]]'
	check "removing takes the app, the source and the key" 'answers y --uninstall && clean && [[ ! -e /usr/bin/cleanux && ! -e "$helper" ]]'
	;;
fedora)
	check "an altered package is refused" '! installer release-altered apt --yes && ! rpm -qf /usr/bin/cleanux'
	leave_old_helper
	check "installs it, over an old helper too" '! works && installer release apt --yes && no_missing_library /usr/bin/cleanux && works'
	check "running it again is harmless" 'installer release apt --yes && works'
	check "removes it" 'installer release apt --uninstall --yes && [[ ! -e /usr/bin/cleanux && ! -e "${helper%/*}" ]]'
	;;
*)
	if [[ $EUID -eq 0 ]]; then
		pacman -Sy --noconfirm --needed sudo polkit >/dev/null
		check "refuses to install a user's app as root" '! installer release apt --yes && grep -q "without sudo" /tmp/said'
		useradd -m sam
		echo 'sam ALL=(ALL) NOPASSWD: ALL' >/etc/sudoers.d/sam
		chmod 1777 /tmp && rm -f /tmp/said
		sudo -u sam --preserve-env=BASE bash "$0" --guest || rc=1
		exit "$rc"
	fi
	export HOME=/home/sam
	cd
	app="$HOME/.local/bin/cleanux.AppImage"
	icon="$HOME/.local/share/icons/hicolor/256x256/apps/cleanux.png"
	menu="$HOME/.local/share/applications/cleanux.desktop"
	check "an altered AppImage is refused" '! installer release-altered apt --yes && [[ ! -e "$app" && ! -e "$helper" ]]'
	leave_old_helper
	check "an old helper is there" '! works'
	check "installs the app, its menu entry and its icon" 'installer release apt --yes && [[ -x "$app" && -s "$menu" ]] && [[ "$(head -c 4 "$icon" | tail -c 3)" == PNG ]]'
	check "and replaces the helper, owned by root" 'works && [[ "$(stat -c %U:%a "$helper")" == root:755 ]]'
	check "polkit knows it" '[[ -s /usr/share/polkit-1/actions/org.cleanux.helper.policy ]]'
	check "removes all of it" 'installer release apt --uninstall --yes && [[ ! -e "$app" && ! -e "$menu" && ! -e "$icon" && ! -e "$helper" && ! -e "$HOME/.local/bin/cleanux" ]]'
	;;
esac
exit "$rc"
