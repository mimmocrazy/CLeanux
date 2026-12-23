#!/usr/bin/env bash
# Phase 67 — the packaged helper and the app's own scans against the real package managers, in
# throwaway containers. The unit tests check which arguments are built and read answers that
# somebody wrote down; only the real tool can say it accepts the first and prints the second.
# It needs Docker, cargo and the network, so `make check` leaves it out; the release workflow
# runs it on the packages it is about to offer.
#
#   bash tests/phase-67/smoke-test-actions.sh PACKAGES_DIR [image...]
#
# In each container, with the system set to Italian: what the app lists is compared with what the
# package manager says, every action is done and checked on the system, and then the things that
# go wrong: a changed list, a protected or missing package, no network, a busy package manager.
# Snap and systemd need a booted system: smoke-test-booted.sh.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [[ "${1:-}" != --guest ]]; then
	packages="$(cd "${1:?usage: $0 PACKAGES_DIR [image...]}" && pwd)"
	shift
	images=("$@")
	[[ $# -gt 0 ]] || images=(ubuntu:24.04 debian:13 fedora:43 fedora:44 archlinux:latest)
	probe="$(bash "$here/build-probe.sh")"
	failed=0
	for image in "${images[@]}"; do
		docker run --rm --volume "$packages/cleanux-helper:/packaged-helper:ro" \
			--volume "$probe:/probe:ro" --volume "$here/smoke-test-actions.sh:/test.sh:ro" \
			"$image" bash /test.sh --guest || { echo "FAIL $image"; failed=1; }
	done
	exit "$failed"
fi

. /etc/os-release
# A copy: a file that went through a CI artifact is no longer executable.
install -m 755 /packaged-helper /helper
useradd --create-home --uid 1234 qa
italian=(LC_ALL=it_IT.UTF-8 LANG=it_IT.UTF-8 LANGUAGE=it)
# The helper starts in the caller's folder. This one has a file with the name of a package.
mkdir /hostile && echo 'not a package' >/hostile/tree.rpm
failures=0
ok() { echo "ok   $ID: $1"; }
fail() {
	echo "FAIL $ID: $1"
	failures=$((failures + 1))
}
# send JSON: the action as the app sends it, from a session in Italian.
send() {
	printf '{"protocol_version":2,%s}' "$1" |
		(cd /hostile && env "${italian[@]}" PKEXEC_UID=1234 /helper 2>/tmp/audit) || true
}
# ask NAME JSON [TEXT]: expects success, and TEXT in the answer.
ask() {
	local answer
	answer="$(send "$2")"
	if [[ "$answer" == *'"status":"ok"'* && "$answer" == *"${3:-}"* ]]; then ok "$1"; else
		fail "$1: wanted ${3:-ok}, got ${answer:0:400}"
	fi
}
# refuse NAME JSON TEXT: expects a failure with a reason that names TEXT.
refuse() {
	local answer
	answer="$(send "$2")"
	if [[ "$answer" =~ \"status\":\"(failed|rejected)\" && "${answer,,}" == *"${3,,}"* ]]; then
		ok "$1"
	else
		fail "$1: wanted a refusal with '$3', got ${answer:0:400}"
	fi
	# "Busy" is said only of a package manager that is.
	[[ "$3" == 'in progress' || "$answer" != *'in progress'* ]] || fail "$1: called busy"
}
# expect NAME COMMAND...: the state of the system, asked to the package manager itself.
expect() {
	local name="$1"
	shift
	if "$@" >/dev/null 2>&1; then ok "$name"; else fail "$name"; fi
}
# same NAME WANTED FOUND
same() {
	if [[ "$2" == "$3" ]]; then ok "$1"; else
		fail "$1"
		# comm, because the Fedora and Arch images have no diff.
		comm -3 --nocheck-order <(echo "$2") <(echo "$3") | head -n 10 || true
	fi
}
# probe LANGUAGE-VARIABLES... -- [ARGUMENTS]: the app's scans, as an ordinary user.
probe() {
	local language=()
	while [[ "$1" != -- ]]; do language+=("$1"); shift; done
	shift
	(cd /home/qa && setpriv --reuid 1234 --regid 1234 --clear-groups \
		env HOME=/home/qa "${language[@]}" /probe "$@")
}
# scan NAME: runs every scan in Italian into /tmp/scan; English must give the same.
scan() {
	probe "${italian[@]}" -- >/tmp/scan 2>/tmp/scan.log || fail "$1: $(tail -n 3 /tmp/scan.log)"
	probe LC_ALL=C -- >/tmp/scan.en 2>/dev/null || true
	same "$1: Italian and English agree" "$(sort /tmp/scan.en)" "$(sort /tmp/scan)"
	same "$1: no scan fails" '' "$(grep '^error' /tmp/scan)"
}
# listed KIND [COLUMN]
listed() { awk -F '\t' -v kind="$1" -v column="${2:-2}" '$1 == kind { print $column }' /tmp/scan | sort -u; }
# with_size KIND ITEM: the row of ITEM ends with a size above zero.
with_size() { awk -F '\t' -v kind="$1" -v item="$2" '$1 == kind && $2 == item && $NF > 0 { ok = 1 } END { exit !ok }' /tmp/scan; }
# has TEXT COMMAND...: reads all of the output, where `grep -q` would stop the command half way.
has() {
	local text="$1"
	shift
	"$@" 2>&1 | grep -iF -- "$text" >/dev/null
}
json_list() { sed 's/.*/"&"/' | paste -sd, -; }

upgrade_one=''
case "$ID" in
ubuntu | debian)
	export DEBIAN_FRONTEND=noninteractive
	# The images leave translations out; a desktop has them.
	/bin/rm -f /etc/dpkg/dpkg.cfg.d/excludes
	add() { apt-get install -y "$@"; }
	speak() {
		apt-get update && add locales && localedef -i it_IT -f UTF-8 it_IT.UTF-8
		[[ "$ID" != ubuntu ]] || add language-pack-it
	}
	translated() { has Installato env "${italian[@]}" apt-cache policy bash; }
	# local_source DIR: a source with the packages in DIR.
	local_source() {
		local deb
		for deb in "$1"/*.deb; do
			dpkg-deb -f "$deb"
			printf 'Filename: ./%s\nSize: %s\nSHA256: %s\n\n' "${deb##*/}" "$(stat -c %s "$deb")" \
				"$(sha256sum "$deb" | cut -d' ' -f1)"
		done >"$1/Packages"
		printf 'Origin: qa\nDate: %s\nSHA256:\n %s %s Packages\n' "$(LC_ALL=C date -Ru)" \
			"$(sha256sum "$1/Packages" | cut -d' ' -f1)" "$(stat -c %s "$1/Packages")" >"$1/Release"
		chmod -R a+rX "$1"
		echo "deb [trusted=yes] file:$1 ./" >"/etc/apt/sources.list.d/${1##*/}.list"
	}
	# An upgrade that also changes a settings file the user has edited.
	own_upgrade() {
		local version dir=/tmp/deb/cleanux-qa
		for version in 1 2; do
			mkdir -p "$dir/DEBIAN" "$dir/etc" /tmp/apt
			printf 'Package: cleanux-qa\nVersion: %s\nArchitecture: all\nMaintainer: qa <qa@localhost>\nDescription: test\n' "$version" >"$dir/DEBIAN/control"
			echo /etc/cleanux-qa.conf >"$dir/DEBIAN/conffiles"
			echo "version $version" >"$dir/etc/cleanux-qa.conf"
			dpkg-deb -b "$dir" "/tmp/apt/qa_$version.deb"
		done
		dpkg -i /tmp/apt/qa_1.deb
		echo 'mine' >/etc/cleanux-qa.conf
		/bin/rm /tmp/apt/qa_1.deb
		local_source /tmp/apt
	}
	# Upgrades that fail: a script, and a download. The names hold the word "lock".
	bad_upgrades() {
		local name version dir
		for name in qa-block qa-clock; do
			for version in 1 2; do
				dir="/tmp/bad/$name"
				mkdir -p "$dir/DEBIAN" /tmp/apt-bad
				printf 'Package: %s\nVersion: %s\nArchitecture: all\nMaintainer: qa <qa@localhost>\nDescription: test\n' "$name" "$version" >"$dir/DEBIAN/control"
				[[ "$name $version" != 'qa-block 2' ]] || printf '#!/bin/sh\nexit 3\n' | install -m 755 /dev/stdin "$dir/DEBIAN/postinst"
				dpkg-deb -b "$dir" "/tmp/apt-bad/${name}_$version.deb"
			done
			dpkg -i "/tmp/apt-bad/${name}_1.deb"
			/bin/rm "/tmp/apt-bad/${name}_1.deb"
		done
		local_source /tmp/apt-bad
		/bin/rm /tmp/apt-bad/qa-clock_2.deb
	}
	refresh='"action":"refresh_apt_index"' refreshed='"sources_failed":[]'
	pending() { LC_ALL=C apt list --upgradable 2>/dev/null | sed -n 's|/.*||p' | sort -u || true; }
	present() { [[ "$(dpkg-query -W -f '${Status}' "$1" 2>/dev/null)" == 'install ok installed' ]]; }
	version_of() { dpkg-query -W -f '${Version}' "$1"; }
	manager=apt library=libjq1 protected=dpkg
	remove='"action":"uninstall_apt_package"'
	upgrade_one='"action":"upgrade_packages"' upgrade_all='"action":"upgrade_all_packages"'
	cached() { find /var/cache/apt/archives -maxdepth 1 -name 'sl_*.deb'; }
	download() { apt-get install -y --download-only sl; }
	delete_cached='"action":"delete_apt_archives"'
	foreign='"action":"refresh_dnf_index"' foreign_name=dnf
	;;
fedora)
	/bin/rm -f /etc/rpm/macros.image-language-conf
	add() { dnf -y install "$@"; }
	speak() { add glibc-langpack-it util-linux; }
	translated() { [[ "$(LC_ALL=C dnf --help)" != "$(env "${italian[@]}" dnf --help)" ]]; }
	# Upgrades that fail: a script and a missing requirement. And one with a name wider than any
	# column, which dnf must not cut.
	long=cleanux-qa-with-a-name-that-is-longer-than-the-width-of-a-terminal-of-eighty-columns
	bad_upgrades() {
		local version
		add rpm-build createrepo_c
		build() { # NAME VERSION [TAG] [SECTION]
			printf 'Name: %s\nVersion: %s\nRelease: 1\nSummary: test\nLicense: x\nBuildArch: noarch\n%s\n%%description\ntest\n%%files\n%b' "$1" "$2" "${3:-}" "${4:-}" >/tmp/qa.spec
			rpmbuild -bb --define '_rpmdir /tmp/rpm' /tmp/qa.spec
		}
		build qa-block 1 && build qa-needs 1 && build "$long" 1
		rpm -i /tmp/rpm/noarch/*.rpm
		build qa-block 2 '' '%pre\nexit 3\n'
		build qa-needs 2 'Requires: nothing-like-this'
		build "$long" 2
		createrepo_c /tmp/rpm
		chmod -R a+rX /tmp/rpm
		printf '[qa]\nname=qa\nbaseurl=file:///tmp/rpm\ngpgcheck=0\n' >/etc/yum.repos.d/qa.repo
	}
	refresh='"action":"refresh_dnf_index"' refreshed='"repos_failed":[]'
	pending() { LC_ALL=C dnf -qC check-upgrade 2>/dev/null | awk 'NF == 3 { sub(/\.[^.]*$/, "", $1); print $1 }' | sort -u || true; }
	present() { rpm -q "$1"; }
	version_of() { rpm -q --qf '%{VERSION}-%{RELEASE}' "$1"; }
	manager=dnf library=oniguruma protected=rpm
	remove='"action":"uninstall_dnf_package"'
	upgrade_one='"action":"upgrade_dnf_packages"' upgrade_all='"action":"upgrade_all_dnf_packages"'
	cached() { find /var/cache/dnf -name 'sl-*.rpm'; }
	# dnf5 keeps its own in /var/cache/libdnf5; this is where an older dnf left them.
	download() { mkdir -p /var/cache/dnf/fedora-0/packages && dnf download --destdir /var/cache/dnf/fedora-0/packages sl; }
	delete_cached='"action":"delete_dnf_cache"'
	foreign='"action":"refresh_apt_index"' foreign_name=apt
	;;
arch)
	sed -i '/^NoExtract/d' /etc/pacman.conf
	add() { pacman -S --noconfirm "$@"; }
	speak() { pacman -Sy && add glibc pacman && localedef -i it_IT -f UTF-8 it_IT.UTF-8; }
	translated() { has uso: env "${italian[@]}" pacman --help; }
	refresh='"action":"refresh_pacman_index"' refreshed=''
	pending() { pacman -Quq | sort -u || true; }
	present() { pacman -Q "$1"; }
	version_of() { pacman -Q "$1" | cut -d' ' -f2; }
	manager=pacman library=oniguruma protected=pacman
	remove='"action":"uninstall_pacman_package"'
	# pacman upgrades everything or nothing: there is no action for one package.
	upgrade_all='"action":"upgrade_all_pacman_packages"'
	cached() { find /var/cache/pacman/pkg -maxdepth 1 -name 'sl-*.pkg.tar.zst'; }
	download() { pacman -Sw --noconfirm sl; }
	delete_cached='"action":"delete_pacman_cache"'
	foreign='"action":"refresh_apt_index"' foreign_name=apt
	;;
*) echo "No test for $ID" >&2; exit 1 ;;
esac

speak >/tmp/speak.log 2>&1 || { tail -n 5 /tmp/speak.log; fail 'the Italian language is installed'; }
# That of the Fedora images has no translations before it is upgraded.
[[ "$manager" == dnf ]] || expect 'the package manager speaks Italian' translated
ask 'the helper answers' '"action":"ping","echo":"ciao"' ciao
ask 'refresh the index' "$refresh" "$refreshed"

# Before the upgrades, which may bring a newer and more tolerant package manager.
add tree jq htop >/dev/null 2>&1
scan 'with an app'
same 'the app lists the pending upgrades' "$(pending)" "$(listed upgrade)"
expect 'the app lists htop with its size' with_size app htop
same 'and its version' "$(version_of htop)" "$(awk -F '\t' '$1 == "app" && $2 == "htop" { print $3 }' /tmp/scan)"

absent() { ! present "$1"; }
if [[ "$manager" == pacman ]]; then
	refuse 'what jq needs stays' "$remove,\"selector\":\"$library\"" jq
	expect 'it is still there' present "$library"
	ask 'uninstall tree' "$remove,\"selector\":\"tree\"" '"tree"'
	expect 'tree is gone' absent tree
else
	# The list the app shows is the list the helper asks for: anything else is refused.
	plan() { probe "${italian[@]}" -- plan "$manager" "$1" | sed -n 's/^plan\t//p' | tr '\t' '\n'; }
	both="$(plan "$library")"
	expect 'the preview names what goes with it' grep -q '^jq' <<<"$both"
	refuse 'an unseen package stops an uninstall' \
		"$remove,\"selector\":\"$library\",\"confirmed_removals\":[$(grep -v '^jq' <<<"$both" | json_list)]" jq
	expect 'nothing was removed' present jq
	ask 'uninstall both' "$remove,\"selector\":\"$library\",\"confirmed_removals\":[$(json_list <<<"$both")]" "$library"
	expect 'jq is gone' absent jq
	expect "$library is gone" absent "$library"
	ask 'uninstall tree' "$remove,\"selector\":\"tree\",\"confirmed_removals\":[$(plan tree | json_list)]" '"tree"'
	expect 'tree is gone' absent tree
fi
confirmed() { [[ "$manager" == pacman ]] || printf ',"confirmed_removals":["%s"]' "$1"; }
refuse 'a package that is not there' "$remove,\"selector\":\"tree\"$(confirmed tree)" 'not currently installed'
refuse "a protected package" "$remove,\"selector\":\"$protected\"$(confirmed "$protected")" "$protected"
expect "$protected is still there" present "$protected"
refuse 'a program that is not here' "$foreign" "$foreign_name"
ask 'snap is not here' '"action":"refresh_snaps","names":["hello-world"]' '"refreshed":[],"failed":["hello-world"]'
if [[ "$manager" == dnf ]]; then
	refuse 'a file in the folder is not a package' "$upgrade_one,\"names\":[\"tree.rpm\"]" tree.rpm
fi

one="$(pending)"
one="${one%%$'\n'*}"
[[ -n "$one" ]] || echo "skip $ID: no upgrade is pending in this image"

# Without a network: nothing may be called done.
cp /etc/resolv.conf /tmp/resolv.conf
echo 'nameserver 127.0.0.1' >/etc/resolv.conf
answer="$(send "$refresh")"
if [[ "$answer" == *'"status":"failed"'* || "$answer" == *_failed\":\[\"* ]]; then
	ok 'no network: refreshing says so'
else
	fail "no network: refreshing says ${answer:0:300}"
fi
if [[ -n "$one" ]]; then
	refuse 'no network: upgrading says so' "$upgrade_all" ''
	same 'the upgrade is still pending' "$one" "$(pending | grep -Fx -- "$one")"
fi
# The app reads the index of the system, the one it has just been asked to refresh.
scan 'no network'
same 'no network: the app lists the pending upgrades' "$(pending)" "$(listed upgrade)"
cat /tmp/resolv.conf >/etc/resolv.conf
if [[ "$manager" == apt ]]; then
	own_upgrade >/tmp/own.log 2>&1 || cat /tmp/own.log
	one=cleanux-qa
fi
ask 'refresh when it is back' "$refresh" "$refreshed"
# One source of many is down: the rest is refreshed, and the answer names the one that was not.
case "$manager" in
apt) down=/etc/apt/sources.list.d/down.list && echo 'deb [trusted=yes] http://127.0.0.1:9/down ./' >"$down" ;;
dnf) down=/etc/yum.repos.d/down.repo && printf '[down]\nname=QA down\nbaseurl=http://127.0.0.1:9/down\nenabled=1\ngpgcheck=0\nskip_if_unavailable=1\n' >"$down" ;;
*) down='' ;;
esac
if [[ -n "$down" ]]; then
	answer="$(send "$refresh")"
	if [[ "$answer" =~ _failed\":\[\"[^]]*down ]]; then ok 'a source that is down is named'; else
		fail "a source that is down: ${answer:0:400}"
	fi
	/bin/rm -f "$down"
	ask 'refresh without it' "$refresh" "$refreshed"
fi

if [[ -n "$one" ]]; then
	if [[ -n "$upgrade_one" ]]; then
		# The settings the user edited are kept, and the answer says so.
		[[ "$manager" == apt ]] && kept=/etc/cleanux-qa.conf || kept="$one"
		refuse 'a chosen package has no upgrade' "$upgrade_one,\"names\":[\"$one\",\"htop\"]" 'upgrade to install for htop'
		same 'and the other one is not upgraded' "$one" "$(pending | grep -Fx -- "$one")"
		ask "upgrade $one" "$upgrade_one,\"names\":[\"$one\"]" "$kept"
		[[ "$manager" != apt ]] || expect 'edited settings are untouched' grep -Fx mine "$kept"
		gone() { ! pending | grep -Fx -- "$one" >/dev/null; }
		expect "$one is up to date" gone
	fi
	before="$(pending | wc -l)"
	ask "upgrade all ($before pending)" "$upgrade_all"
	[[ "$manager" != dnf ]] || expect 'the package manager speaks Italian' translated
	fewer() { (($(pending | wc -l) < before)) || ((before == 0)); }
	expect 'fewer upgrades are pending' fewer
	scan 'after the upgrades'
	same 'the app lists what is left' "$(pending)" "$(listed upgrade)"
fi

download >/dev/null 2>&1
file="$(cached | head -n 1)"
expect 'a downloaded package is there' test -n "$file"
scan 'with a download'
expect 'the app lists it with its size' grep -Fxq "cached	$file	$(stat -c %s "$file")" /tmp/scan
ask 'delete it' "$delete_cached,\"paths\":[\"$file\"]" '"count":1'
expect 'it is gone' test ! -e "$file"
refuse 'a file elsewhere is not a download' "$delete_cached,\"paths\":[\"/etc/passwd\"]" ''
expect 'and stays' test -s /etc/passwd

if [[ "$manager" == apt ]]; then
	add logrotate >/dev/null 2>&1
	apt-get remove -y logrotate >/dev/null 2>&1
	expect 'logrotate left its settings' test -e /etc/logrotate.conf
	scan 'with leftovers'
	leftover="$(listed residual | grep '^logrotate')"
	expect 'the app lists them' test -n "$leftover"
	ask 'purge its leftovers' "\"action\":\"purge_packages\",\"selectors\":[\"$leftover\"]" logrotate
	expect 'its settings are gone' test ! -e /etc/logrotate.conf
fi

# Upgrades that do not work: the reason is the one of the package, and nothing is called busy.
if [[ "$manager" != pacman ]]; then
	bad_upgrades >/tmp/bad.log 2>&1 || tail -n 20 /tmp/bad.log
	ask 'refresh with bad upgrades' "$refresh" "$refreshed"
	if [[ "$manager" == apt ]]; then
		refuse 'a download that is not there' "$upgrade_one,\"names\":[\"qa-clock\"]" 'failed to fetch'
	else
		refuse 'an upgrade that needs what is not there' "$upgrade_one,\"names\":[\"qa-needs\"]" 'nothing provides nothing-like-this'
		ask 'a very long name' "$upgrade_one,\"names\":[\"$long\"]" "$long"
		same 'and it is upgraded' 2-1 "$(version_of "$long")"
	fi
	refuse 'a script that fails' "$upgrade_one,\"names\":[\"qa-block\"]" 'exit status 3'
	/bin/rm -f /etc/apt/sources.list.d/apt-bad.list /etc/yum.repos.d/qa.repo
	[[ "$manager" != apt ]] || dpkg --purge --force-all qa-block qa-clock >/dev/null 2>&1
	ask 'refresh without them' "$refresh" "$refreshed"
fi

# Somebody else is installing: the helper waits or says so, and never claims what it did not do.
if [[ "$manager" == pacman ]]; then
	touch /var/lib/pacman/db.lck
	refuse 'a busy package manager' "$remove,\"selector\":\"htop\"" 'in progress'
	expect 'nothing was removed' present htop
	expect 'its lock is still there' test -e /var/lib/pacman/db.lck
	/bin/rm /var/lib/pacman/db.lck
elif [[ "$manager" == apt ]]; then
	add sl >/dev/null 2>&1
	apt-get install -y -o DPkg::Pre-Invoke::='touch /tmp/busy; sleep 15' tree >/dev/null 2>&1 &
	until [[ -e /tmp/busy ]]; do sleep 0.2; done
	answer="$(send "$remove,\"selector\":\"sl\",\"confirmed_removals\":[\"sl\"]")"
	if [[ "$answer" == *'"status":"ok"'* ]]; then
		expect 'a busy package manager: it waited' absent sl
	else
		expect "a busy package manager: ${answer:0:200}" present sl
	fi
	wait
	expect 'the other one finished' present tree
fi

# An application and its runtime, made here: the real ones weigh hundreds of megabytes.
add flatpak >/dev/null 2>&1
export_ref() { # KIND ID VERSION
	local dir="/tmp/fp/$2"
	mkdir -p "$dir/files" "$dir/usr" "$dir/export"
	echo "$3" | tee "$dir/files/version" >"$dir/usr/version"
	head -c 300000 /dev/urandom | tee "$dir/files/weight" >"$dir/usr/weight"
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
runtime=org.cleanux.qa.Platform
{
	export_ref runtime "$runtime" one
	export_ref app "$app" one
	flatpak remote-add --system --no-gpg-verify qa /tmp/fp/repo
	flatpak install --system --noninteractive -y qa "$app"
} >/tmp/flatpak.log 2>&1 || cat /tmp/flatpak.log
chmod -R a+rX /tmp/fp
# Flatpak has no Italian translation, but it writes the numbers of the language.
expect 'Flatpak writes sizes with a comma' has , env "${italian[@]}" flatpak list --columns=size
version() { grep -qx "$1" "/var/lib/flatpak/app/$app/current/active/files/version"; }
expect 'a Flatpak app is installed' version one
scan 'with a Flatpak app'
expect 'the app lists it with its size' with_size flatpak-app "$app"
same 'and no runtime as unused' '' "$(listed flatpak-unused)"
same 'and no update' '' "$(listed flatpak-update)"
ask 'update Flatpak apps: none' '"action":"update_system_flatpak"' '"refs":[]'
export_ref app "$app" two >>/tmp/flatpak.log 2>&1
chmod -R a+rX /tmp/fp
scan 'with a Flatpak update'
expect 'the app lists the update' grep -q "^flatpak-update	.*$app" /tmp/scan
ask 'update Flatpak apps' '"action":"update_system_flatpak"' "$app"
expect 'the app is the new one' version two
refuse 'a Flatpak app that is not there' '"action":"uninstall_system_flatpak","app_id":"org.cleanux.qa.None"' 'not installed'
ask 'uninstall the Flatpak app' "\"action\":\"uninstall_system_flatpak\",\"app_id\":\"$app\"" "$app"
expect 'the app is gone' test ! -e "/var/lib/flatpak/app/$app"
expect 'its runtime is still there' test -e "/var/lib/flatpak/runtime/$runtime"
scan 'with an unused runtime'
expect 'the app lists it with its size' with_size flatpak-unused "$runtime/1"
ask 'clean unused Flatpak runtimes' '"action":"clean_system_flatpak"' "$runtime"
expect 'the runtime is gone' test ! -e "/var/lib/flatpak/runtime/$runtime"
ask 'clean again: nothing to do' '"action":"clean_system_flatpak"' '"removed":[]'
mv /var/lib/flatpak/repo/config /tmp/flatpak-config
refuse 'Flatpak cannot read its own list' '"action":"clean_system_flatpak"' 'could not say what is unused'
mv /tmp/flatpak-config /var/lib/flatpak/repo/config

((failures == 0)) && echo "PASS $PRETTY_NAME"
