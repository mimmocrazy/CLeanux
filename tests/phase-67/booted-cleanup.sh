#!/usr/bin/env bash
# smoke-test-booted.sh ends with nothing left to stop. Its cleanup must not turn a pass into a
# failure, must not hide a failure, and must remove the work directory either way.
set -euo pipefail
script="$(dirname "$0")/smoke-test-booted.sh"
cleanup="$(grep -E '^trap .* EXIT$' "$script")"
for wanted in 0 1; do
	work="$(mktemp -d)"
	got=0
	work="$work" bash -c "set -euo pipefail"$'\n'"$cleanup"$'\n'"(($wanted == 0)) && echo PASS" >/dev/null || got=$?
	[[ "$got" == "$wanted" ]] || { echo "FAIL: ended with $got instead of $wanted"; exit 1; }
	[[ ! -e "$work" ]] || { echo "FAIL: left $work behind"; exit 1; }
done
echo 'ok the cleanup keeps the result'
