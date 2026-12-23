#!/usr/bin/env bash
# A private X server, real logind session, stock GNOME agent and stock pkexec.
set -euo pipefail
[[ $(id -un) == cleanuxqa && $EUID != 0 && -n ${DISPLAY:-} && -n ${XDG_SESSION_ID:-} ]]
IFS= read -r secret
[[ $secret =~ ^[0-9a-f]{48}$ ]]
session=$XDG_SESSION_ID
loginctl show-session "$session" -p Active -p Remote -p Seat -p Type
[[ $(loginctl show-session "$session" -p Active --value) == yes &&
   $(loginctl show-session "$session" -p Remote --value) == no &&
   $(loginctl show-session "$session" -p Seat --value) == seat0 ]]
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
export NO_AT_BRIDGE=1 GDK_BACKEND=x11
openbox --sm-disable >"$work/wm.log" 2>&1 &
wm=$!
/usr/lib/policykit-1-gnome/polkit-gnome-authentication-agent-1 &
agent=$!
sleep 2
kill -0 "$agent" "$wm"
helper=/usr/libexec/cleanux/cleanux-helper
echo '{"protocol_version":2,"action":"ping","echo":"desktop-qa"}' >"$work/request"
prompt() {
    local mode=$1 command window rc=0
    timeout 40 pkexec --disable-internal-agent "$helper" <"$work/request" >"$work/reply" &
    command=$!
    window=$(timeout 15 xdotool search --sync --onlyvisible --limit 1 --pid "$agent") ||
        { echo "Missing GNOME authorization dialog"; exit 1; }
    timeout 5 xdotool windowactivate --sync "$window"
    sleep 0.6
    [[ $(xdotool getactivewindow) == "$window" ]]
    if [[ $mode == cancel ]]; then
        xdotool key Escape
    else
        printf '%s' "$secret" | xdotool type --delay 25 --file -
        xdotool key Return
    fi
    wait "$command" || rc=$?
    echo "Polkit $mode returned $rc"
    if [[ $mode == cancel ]]; then
        [[ $rc == 126 && ! -s $work/reply ]]
        echo 'PASS graphical cancellation'
    else
        [[ $rc == 0 && $(cat "$work/reply") == '{"status":"ok","result":{"result":"pong","echo":"desktop-qa"}}' ]]
        echo 'PASS graphical authorization and helper ping'
    fi
}
prompt cancel
prompt approve
kill "$agent" "$wm" || true
