#!/usr/bin/env bash
# Only run in the short-lived GitHub-hosted Ubuntu job. Never alter host policy.
set -euo pipefail
export LC_ALL=C
[[ ${GITHUB_ACTIONS:-} == true && ${QA_RUNNER:-} == github-hosted &&
   ${GITHUB_REPOSITORY:-} == mimmocrazy/CLeanux && ${GITHUB_REF:-} == refs/heads/qa/polkit-62-* &&
   $EUID != 0 ]] || { echo "Requires the disposable runner"; exit 1; }
here=$(cd "$(dirname "$0")" && pwd)
helper=/usr/libexec/cleanux/cleanux-helper
policy=/usr/share/polkit-1/actions/org.cleanux.helper.policy
echo "1f9752bc02e621c060dfc7c0585d72ff218c1bc12436ddde3df4e30966b0bb8a  $helper" | sha256sum --strict -c -
echo "e1cd11143926566d5c96b96aa51ae476a2a414f2b600eeda8a0bf91fc967d66d  $policy" | sha256sum --strict -c -
[[ $(stat -c '%u:%g:%a' "$helper") == 0:0:755 && $(stat -c '%u:%g:%a' "$policy") == 0:0:644 ]]
pkaction --action-id org.cleanux.helper.execute --verbose | grep -F "org.freedesktop.policykit.exec.path -> $helper"
# Bind the test login to the foreground virtual terminal. Without a local,
# active seat the shipped policy must refuse authorization.
vt=$(cat /sys/class/tty/tty0/active)
[[ $vt =~ ^tty[1-9][0-9]*$ ]]
loginctl show-seat seat0 -p CanTTY
account=cleanuxqa
sudo useradd --create-home --shell /bin/bash --groups sudo "$account"
cleanup() {
    sudo loginctl terminate-user "$account" >/dev/null 2>&1 || true
    sudo userdel -r "$account" >/dev/null 2>&1 || true
}
trap cleanup EXIT
sudo install -o root -g root -m 755 "$here/session.sh" /usr/local/bin/cleanux-qa-session
# The disposable account has no relation to the repository or signing key.
secret=$(openssl rand -hex 24)
printf '::add-mask::%s\n' "$secret"
printf '%s:%s\n' "$account" "$secret" | sudo chpasswd
printf '%s\n' "$secret" | sudo systemd-run --collect --wait --pipe \
    --unit=cleanux-qa-session -p User="$account" -p PAMName=login \
    -p "TTYPath=/dev/$vt" -p RuntimeMaxSec=135 -p WorkingDirectory=/home/cleanuxqa \
    -E XDG_SEAT=seat0 -E "XDG_VTNR=${vt#tty}" -E XDG_SESSION_TYPE=x11 \
    -E XDG_SESSION_CLASS=user -E HOME=/home/cleanuxqa -E LC_ALL=C \
    /usr/bin/xvfb-run -a -s '-screen 0 1280x800x24 -nolisten tcp' \
    /usr/bin/dbus-run-session -- /usr/local/bin/cleanux-qa-session
