#!/usr/bin/env bash
# Phase 67 — the packaged helper against the real snapd, systemd and docker. They need a booted
# system, so this runs on a disposable Ubuntu machine: a virtual one, or a GitHub runner.
#
#   sudo CLEANUX_QA_GUEST=1 bash tests/phase-67/smoke-test-booted.sh HELPER
#
# It installs and removes a snap, stops and starts docker, and adds a unit of its own.
set -euo pipefail
[[ "${CLEANUX_QA_GUEST:-}" == 1 && $EUID -eq 0 ]] || {
	echo "Only for a disposable machine: run as root with CLEANUX_QA_GUEST=1" >&2
	exit 1
}
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
install -m 755 "${1:?usage: $0 HELPER}" "$work/helper"
failures=0
# ask NAME JSON [TEXT]: sends the action to the helper and expects success, and TEXT in the answer.
ask() {
	local answer
	answer="$(printf '{"protocol_version":2,%s}' "$2" | PKEXEC_UID=1000 "$work/helper" 2>"$work/audit")" || true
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

# The same snap installed twice from a file leaves the first revision behind, disabled.
(cd "$work" && snap download hello-world --basename=hello) >/dev/null
snap install hello-world >/dev/null 2>&1
ask 'refresh a snap' '"action":"refresh_snaps","names":["hello-world"]' '"failed":[]'
snap install --dangerous "$work/hello.snap" >/dev/null 2>&1
old="$(snap list --all | awk '$1 == "hello-world" && $NF ~ /disabled/ { print $3; exit }')"
expect 'an old revision is there' test -n "$old"
ask 'remove the old revision' "\"action\":\"remove_snap_revisions\",\"revisions\":[\"hello-world:$old\"]"
one_left() { [[ "$(snap list --all | grep -c '^hello-world ')" == 1 ]]; }
expect 'only the one in use is left' one_left
ask 'uninstall the snap' '"action":"remove_snap","name":"hello-world"'
no_snap() { ! snap list hello-world; }
expect 'the snap is gone' no_snap

unit=cleanux-qa.service
printf '[Service]\nExecStart=/bin/true\n[Install]\nWantedBy=multi-user.target\n' >"/etc/systemd/system/$unit"
systemctl daemon-reload
ask 'enable a service' "\"action\":\"set_system_unit_enabled\",\"unit\":\"$unit\",\"enabled\":true"
expect 'it is enabled' systemctl is-enabled "$unit"
ask 'disable it' "\"action\":\"set_system_unit_enabled\",\"unit\":\"$unit\",\"enabled\":false"
disabled() { ! systemctl is-enabled "$unit"; }
expect 'it is disabled' disabled
rm -f "/etc/systemd/system/$unit"

if systemctl cat docker.service >/dev/null 2>&1; then
	systemctl start docker.service
	ask 'stop docker' '"action":"set_docker_service_active","active":false'
	stopped() { ! systemctl is-active docker.service; }
	expect 'docker is stopped' stopped
	ask 'start docker' '"action":"set_docker_service_active","active":true'
	expect 'docker is running' systemctl is-active docker.service
else
	echo "skip docker is not installed here"
fi

sleep 300 &
pid=$!
started="$(awk '{ print $22 }' "/proc/$pid/stat")"
ask 'end a process' "\"action\":\"terminate_process\",\"pid\":$pid,\"signal\":\"term\",\"start_time\":$started"
wait "$pid" 2>/dev/null || true
expect 'it has ended' test ! -e "/proc/$pid"
ask 'drop the page cache' '"action":"drop_page_cache"'

((failures == 0)) && echo "PASS $(. /etc/os-release && echo "$PRETTY_NAME")"
