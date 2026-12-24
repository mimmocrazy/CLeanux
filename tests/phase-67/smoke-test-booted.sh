#!/usr/bin/env bash
# Phase 67 — the packaged helper and the app's own scans against the real snapd, systemd and
# docker. They need a booted system, so this runs on a disposable Ubuntu machine: a virtual one,
# or a GitHub runner. PROBE is what build-probe.sh prints.
#
#   sudo CLEANUX_QA_GUEST=1 bash tests/phase-67/smoke-test-booted.sh HELPER PROBE
#
# It installs and removes a snap, stops and starts docker, and adds a unit of its own.
set -euo pipefail
[[ "${CLEANUX_QA_GUEST:-}" == 1 && $EUID -eq 0 ]] || {
	echo "Only for a disposable machine: run as root with CLEANUX_QA_GUEST=1" >&2
	exit 1
}
work="$(mktemp -d)"
chmod 755 "$work"
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$work"' EXIT
install -m 755 "${1:?usage: $0 HELPER PROBE}" "$work/helper"
install -m 755 "${2:?usage: $0 HELPER PROBE}" "$work/probe"
id cleanux-qa >/dev/null 2>&1 || useradd --create-home cleanux-qa
! getent group docker >/dev/null || usermod --append --groups docker cleanux-qa
localedef -i it_IT -f UTF-8 it_IT.UTF-8
italian=(LC_ALL=it_IT.UTF-8 LANG=it_IT.UTF-8 LANGUAGE=it)
failures=0
# ask NAME JSON [TEXT]: sends the action to the helper and expects success, and TEXT in the answer.
ask() {
	local answer
	answer="$(printf '{"protocol_version":2,%s}' "$2" | env "${italian[@]}" PKEXEC_UID=1000 "$work/helper" 2>"$work/audit")" || true
	if [[ "$answer" == *'"status":"ok"'* && "$answer" == *"${3:-}"* ]]; then echo "ok   $1"; else
		echo "FAIL $1: ${answer:0:400}"
		failures=$((failures + 1))
	fi
}
expect() {
	local name="$1"
	shift
	if "$@" >/dev/null 2>&1; then echo "ok   $name"; else
		echo "FAIL $name"
		failures=$((failures + 1))
	fi
}

# refuse NAME JSON TEXT: expects a failure with a reason that names TEXT.
refuse() {
	local answer
	answer="$(printf '{"protocol_version":2,%s}' "$2" | env "${italian[@]}" PKEXEC_UID=1000 "$work/helper" 2>"$work/audit")" || true
	if [[ "$answer" =~ \"status\":\"(failed|rejected)\" && "$answer" == *"$3"* ]]; then echo "ok   $1"; else
		echo "FAIL $1: wanted a refusal with '$3', got ${answer:0:400}"
		failures=$((failures + 1))
	fi
}
# same NAME WANTED FOUND
same() {
	if [[ "$2" == "$3" ]]; then echo "ok   $1"; else
		echo "FAIL $1"
		diff <(echo "$2") <(echo "$3") | head -n 10 || true
		failures=$((failures + 1))
	fi
}
# scan NAME: every scan of the app, as an ordinary user in Italian; English must give the same.
scan() {
	local language
	for language in it en; do
		local variables=(LC_ALL=C)
		[[ "$language" == en ]] || variables=("${italian[@]}")
		(cd / && setpriv --reuid cleanux-qa --regid cleanux-qa --init-groups env HOME=/home/cleanux-qa \
			"${variables[@]}" "$work/probe") 2>"$work/scan.log" | sort >"$work/$language" ||
			tail -n 3 "$work/scan.log"
	done
	# Without the last column of a unit: one may start between the two scans.
	same "$1: Italian and English agree" "$(sed -E '/^unit/s/\t[^\t]*$//' "$work/en")" \
		"$(sed -E '/^unit/s/\t[^\t]*$//' "$work/it")"
	same "$1: no scan fails" '' "$(grep '^error' "$work/it")"
}
listed() { awk -F '\t' -v kind="$1" -v column="${2:-2}" '$1 == kind { print $column }' "$work/it" | sort -u; }

# The same snap installed twice from a file leaves the first revision behind, disabled.
(cd "$work" && snap download hello-world --basename=hello) >/dev/null
snap install hello-world >/dev/null 2>&1
ask 'refresh a snap' '"action":"refresh_snaps","names":["hello-world"]' '"failed":[]'
snap install --dangerous "$work/hello.snap" >/dev/null 2>&1
old="$(snap list --all | awk '$1 == "hello-world" && $NF ~ /disabled/ { print $3; exit }')"
expect 'an old revision is there' test -n "$old"
scan 'snaps'
same 'the app lists the snaps' "$(snap list | awk 'NR > 1 { print $1 }' | sort -u)" "$(listed snap)"
expect 'and the old revision' grep -Fxq "snap-old	hello-world:$old" "$work/it"
current="$(snap list hello-world | awk 'NR > 1 { print $3 }')"
refuse 'the revision in use stays' "\"action\":\"remove_snap_revisions\",\"revisions\":[\"hello-world:$current\"]" "$current"
ask 'remove the old revision' "\"action\":\"remove_snap_revisions\",\"revisions\":[\"hello-world:$old\"]" '"failed":[]'
one_left() { [[ "$(snap list --all | grep -c '^hello-world ')" == 1 ]]; }
expect 'only the one in use is left' one_left
ask 'uninstall the snap' '"action":"remove_snap","name":"hello-world"'
no_snap() { ! snap list hello-world; }
expect 'the snap is gone' no_snap
refuse 'a snap that is not there' '"action":"remove_snap","name":"hello-world"' 'not an installed snap'

unit=cleanux-qa.service
printf '[Service]\nExecStart=/bin/true\n[Install]\nWantedBy=multi-user.target\n' >"/etc/systemd/system/$unit"
systemctl daemon-reload
state_of() { awk -F '\t' -v unit="$unit" '$1 == "unit" && $2 == unit { print $3 }' "$work/it"; }
scan 'services'
same 'the app shows it as disabled' disabled "$(state_of)"
expect 'and how long others took to start' grep -q '^unit.*timed$' "$work/it"
ask 'enable a service' "\"action\":\"set_system_unit_enabled\",\"unit\":\"$unit\",\"enabled\":true"
expect 'it is enabled' systemctl is-enabled "$unit"
scan 'an enabled service'
same 'the app shows it as enabled' enabled "$(state_of)"
ask 'disable it' "\"action\":\"set_system_unit_enabled\",\"unit\":\"$unit\",\"enabled\":false"
disabled() { ! systemctl is-enabled "$unit"; }
expect 'it is disabled' disabled
rm -f "/etc/systemd/system/$unit"
systemctl daemon-reload
refuse 'a service that is not there' "\"action\":\"set_system_unit_enabled\",\"unit\":\"$unit\",\"enabled\":true" "$unit"
refuse 'a protected service' '"action":"set_system_unit_enabled","unit":"dbus.service","enabled":false' dbus

if systemctl cat docker.service >/dev/null 2>&1; then
	systemctl start docker.service
	{
		docker run -d --name cleanux-qa-on busybox sleep 600
		docker run --name cleanux-qa-off busybox true
		docker pull hello-world
		docker volume create cleanux-qa
	} >/dev/null 2>&1
	scan 'docker'
	expect 'the app lists a running container' grep -Fxq 'container	cleanux-qa-on	running' "$work/it"
	expect 'and a stopped one' grep -Fxq 'container	cleanux-qa-off	exited' "$work/it"
	expect 'an unused image' grep -q '^image-unused	hello-world:latest' "$work/it"
	used_image() { ! grep -q '^image-unused	.*busybox' "$work/it"; }
	expect 'not one in use' used_image
	expect 'an unused volume' grep -q '^volume-unused	cleanux-qa	' "$work/it"
	{
		docker rm -f cleanux-qa-on cleanux-qa-off
		docker volume rm cleanux-qa
		docker rmi hello-world
	} >/dev/null 2>&1
	ask 'stop docker' '"action":"set_docker_service_active","active":false'
	stopped() { ! systemctl is-active docker.service; }
	expect 'docker is stopped' stopped
	ask 'start docker' '"action":"set_docker_service_active","active":true'
	expect 'docker is running' systemctl is-active docker.service
else
	echo "skip docker is not installed here"
fi

# A port that only root can put a name to.
python3 -m http.server 8099 --bind 127.0.0.1 >/dev/null 2>&1 &
server=$!
until (exec 3<>/dev/tcp/127.0.0.1/8099) 2>/dev/null; do sleep 0.1; done
scan 'ports'
inode="$(awk -F '\t' '$1 == "port" && $2 == 8099 { print $3 }' "$work/it")"
expect 'the app lists an open port' test -n "$inode"
ask 'who opened it' "\"action\":\"identify_sockets\",\"inodes\":[$inode]" "\"pid\":$server"
kill "$server"

sleep 300 &
pid=$!
started="$(awk '{ print $22 }' "/proc/$pid/stat")"
refuse 'another process with its number stays' "\"action\":\"terminate_process\",\"pid\":$pid,\"signal\":\"term\",\"start_time\":$((started + 1))" ''
expect 'it is still running' test -e "/proc/$pid"
ask 'end a process' "\"action\":\"terminate_process\",\"pid\":$pid,\"signal\":\"term\",\"start_time\":$started"
wait "$pid" 2>/dev/null || true
expect 'it has ended' test ! -e "/proc/$pid"
ask 'drop the page cache' '"action":"drop_page_cache"'

((failures == 0)) && echo "PASS $(. /etc/os-release && echo "$PRETTY_NAME")"
