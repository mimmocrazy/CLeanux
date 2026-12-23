#!/usr/bin/env bash
# Phase 67 — the packaged helper against the real package managers, in throwaway containers.
# The unit tests check which arguments are built; only the real tool can say it accepts them
# (the dnf5 of Fedora 43 and of a fresh Fedora 44 refuses a "--"). It needs
# Docker and the network, so `make check` leaves it out; the release workflow runs it on the
# packages it is about to offer.
#
#   bash tests/phase-67/smoke-test-actions.sh PACKAGES_DIR [image...]
#
# In each container: refresh the index, uninstall a package, upgrade one, upgrade the rest,
# delete downloaded packages, purge leftovers (apt), and update, clean and uninstall a Flatpak.
# Snap and systemd need a booted system: smoke-test-booted.sh.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${1:-}" != --guest ]]; then
	packages="$(cd "${1:?usage: $0 PACKAGES_DIR [image...]}" && pwd)"
	shift
	images=("$@")
	[[ $# -gt 0 ]] || images=(ubuntu:24.04 debian:13 fedora:43 fedora:44 archlinux:latest)
	failed=0
	for image in "${images[@]}"; do
		docker run --rm --volume "$packages/cleanux-helper:/packaged-helper:ro" \
			--volume "$here/smoke-test-actions.sh:/test.sh:ro" "$image" bash /test.sh --guest ||
			{ echo "FAIL $image"; failed=1; }
	done
	exit "$failed"
fi

. /etc/os-release
# A copy: a file that went through a CI artifact is no longer executable.
install -m 755 /packaged-helper /helper
failures=0
# ask NAME JSON: sends the action to the helper and expects it to say it succeeded.
ask() {
	local answer
	answer="$(printf '{"protocol_version":2,%s}' "$2" | PKEXEC_UID=1000 /helper 2>/tmp/audit)" || true
	if [[ "$answer" == *'"status":"ok"'* ]]; then
		echo "ok   $ID: $1"
	else
		echo "FAIL $ID: $1: ${answer:0:400}"
		failures=$((failures + 1))
	fi
}
# expect NAME COMMAND...: the state of the system, asked to the package manager itself.
expect() {
	local name="$1"
	shift
	if "$@" >/dev/null 2>&1; then echo "ok   $ID: $name"; else
		echo "FAIL $ID: $name"
		failures=$((failures + 1))
	fi
}

case "$ID" in
ubuntu | debian)
	suffix=packages index=apt
	# `|| true` in each: dnf and pacman exit with an error code when upgrades are, or are not, there.
	pending() { apt list --upgradable 2>/dev/null | sed -n 's|/.*||p' || true; }
	present() { [[ "$(dpkg-query -W -f '${Status}' "$1" 2>/dev/null)" == 'install ok installed' ]]; }
	add() { apt-get install -y tree; }
	remove='"action":"uninstall_apt_package","selector":"tree","confirmed_removals":["tree"]'
	flatpak_tools() { apt-get install -y flatpak; }
	download() { apt-get install -y --download-only sl; }
	cached() { find /var/cache/apt/archives -maxdepth 1 -name 'sl_*.deb'; }
	delete_cached=delete_apt_archives
	;;
fedora)
	suffix=dnf_packages index=dnf
	pending() { dnf -q check-upgrade 2>/dev/null | awk 'NF == 3 { sub(/\.[^.]*$/, "", $1); print $1 }' || true; }
	present() { rpm -q "$1"; }
	add() { dnf -y install tree; }
	remove='"action":"uninstall_dnf_package","selector":"tree","confirmed_removals":["tree.x86_64"]'
	flatpak_tools() { dnf -y install flatpak; }
	cached() { :; }
	;;
arch)
	# pacman upgrades everything or nothing: there is no action for one package.
	suffix=pacman_packages index=pacman
	pending() { pacman -Quq || true; }
	present() { pacman -Q "$1"; }
	add() { pacman -S --noconfirm tree; }
	remove='"action":"uninstall_pacman_package","selector":"tree"'
	flatpak_tools() { pacman -S --noconfirm flatpak; }
	download() { pacman -Sw --noconfirm sl; }
	cached() { find /var/cache/pacman/pkg -maxdepth 1 -name 'sl-*.pkg.tar.zst'; }
	delete_cached=delete_pacman_cache
	;;
*) echo "No test for $ID" >&2; exit 1 ;;
esac

ask 'refresh the index' "\"action\":\"refresh_${index}_index\""
# Before the upgrades, which may bring a newer and more tolerant package manager.
add >/dev/null 2>&1
expect 'tree is installed' present tree
ask 'uninstall tree' "$remove"
absent() { ! present tree; }
expect 'tree is gone' absent
one="$(pending | head -n 1)"
if [[ -z "$one" ]]; then
	echo "skip $ID: no upgrade is pending in this image"
else
	if [[ "$ID" != arch ]]; then
		ask "upgrade $one" "\"action\":\"upgrade_${suffix}\",\"names\":[\"$one\"]"
		gone() { ! pending | grep -Fxq "$one"; }
		expect "$one is up to date" gone
	fi
	before="$(pending | wc -l)"
	ask "upgrade all ($before pending)" "\"action\":\"upgrade_all_${suffix}\""
	fewer() { (($(pending | wc -l) < before)) || ((before == 0)); }
	expect 'fewer upgrades are pending' fewer
fi

if [[ "$ID" == fedora ]]; then
	echo "skip $ID: dnf5 keeps no downloaded packages where CLeanux looks (/var/cache/dnf)"
else
	download >/dev/null 2>&1
	file="$(cached | head -n 1)"
	expect 'a downloaded package is there' test -n "$file"
	ask 'delete a downloaded package' "\"action\":\"$delete_cached\",\"paths\":[\"$file\"]"
	expect 'it is gone' test ! -e "$file"
fi

if [[ "$ID" == ubuntu || "$ID" == debian ]]; then
	apt-get install -y logrotate >/dev/null 2>&1
	apt-get remove -y logrotate >/dev/null 2>&1
	expect 'logrotate left its settings' test -e /etc/logrotate.conf
	ask 'purge its leftovers' "\"action\":\"purge_packages\",\"selectors\":[\"logrotate:$(dpkg --print-architecture)\"]"
	expect 'its settings are gone' test ! -e /etc/logrotate.conf
fi

# An application and its runtime, made here: the real ones weigh hundreds of megabytes.
flatpak_tools >/dev/null 2>&1
export_ref() { # KIND ID VERSION
	local dir="/tmp/fp/$2"
	mkdir -p "$dir/files" "$dir/usr" "$dir/export"
	echo "$3" | tee "$dir/files/version" >"$dir/usr/version"
	if [[ "$1" == runtime ]]; then
		printf '[Runtime]\nname=%s\nruntime=%s/x86_64/1\nsdk=%s/x86_64/1\n' "$2" "$2" "$2" >"$dir/metadata"
		flatpak build-export -r /tmp/fp/repo "$dir" 1
	else
		printf '[Application]\nname=%s\nruntime=org.cleanux.qa.Platform/x86_64/1\nsdk=org.cleanux.qa.Platform/x86_64/1\ncommand=true\n' "$2" >"$dir/metadata"
		flatpak build-export /tmp/fp/repo "$dir" 1
	fi
	flatpak build-update-repo /tmp/fp/repo
}
app=org.cleanux.qa.App
{
	export_ref runtime org.cleanux.qa.Platform one
	export_ref app "$app" one
	flatpak remote-add --system --no-gpg-verify qa /tmp/fp/repo
	flatpak install --system --noninteractive -y qa "$app"
} >/tmp/flatpak.log 2>&1 || cat /tmp/flatpak.log
version() { grep -qx "$1" "/var/lib/flatpak/app/$app/current/active/files/version"; }
expect 'a Flatpak app is installed' version one
export_ref app "$app" two >>/tmp/flatpak.log 2>&1
ask 'update Flatpak apps' '"action":"update_system_flatpak"'
expect 'the app is the new one' version two
ask 'uninstall the Flatpak app' "\"action\":\"uninstall_system_flatpak\",\"app_id\":\"$app\""
expect 'the app is gone' test ! -e "/var/lib/flatpak/app/$app"
expect 'its runtime is still there' test -e /var/lib/flatpak/runtime/org.cleanux.qa.Platform
ask 'clean unused Flatpak runtimes' '"action":"clean_system_flatpak"'
expect 'the runtime is gone' test ! -e /var/lib/flatpak/runtime/org.cleanux.qa.Platform

((failures == 0)) && echo "PASS $PRETTY_NAME"
