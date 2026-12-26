#!/usr/bin/env bash
# Phase 71 — "altered" means altered: whatever byte is there, tests/support/alter.sh changes it.
set -euo pipefail
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
# x is the letter the tests used to write; the others are the ones a shell loses or misreads.
for byte in 000 012 045 134 170 207 377; do
	printf "ab\\${byte}cd" >"$work/was"
	for offset in 2 -3; do
		cp "$work/was" "$work/is"
		bash "$repo/tests/support/alter.sh" "$work/is" "$offset"
		[[ "$(cmp -l "$work/was" "$work/is" | wc -l)" == 1 && "$(stat -c %s "$work/is")" == 5 ]] ||
			{ echo "not ok - byte $byte at $offset"; exit 1; }
	done
done
echo 'ok  - one byte changes, whatever it was, and the size does not'
if bash "$repo/tests/support/alter.sh" "$work/is" 9 2>/dev/null; then echo 'not ok - past the end'; exit 1; fi
echo 'ok  - an offset past the end is an error'
if git -C "$repo" grep -qE "printf '.' \| dd" -- 'tests/*.sh' ':!tests/phase-71'; then echo 'not ok - a test still writes a fixed letter'; exit 1; fi
echo 'ok  - no test writes a fixed letter'
