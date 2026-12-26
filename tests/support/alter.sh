#!/usr/bin/env bash
# Changes one byte of a file, for the tests that alter a package. The byte always ends up different:
# writing a fixed letter there left the 1.1.3 RPM as it was, because that letter was there already.
#
#   alter.sh FILE OFFSET     (a negative offset counts from the end)
set -euo pipefail
file="$1"
offset="$2"
((offset >= 0)) || offset=$(($(stat -c %s "$file") + offset))
was="$(od -An -tu1 -j "$offset" -N 1 "$file" | tr -d ' ')"
[[ -n "$was" ]] || { echo "alter.sh: $file has no byte $offset" >&2; exit 1; }
# shellcheck disable=SC2059
printf "\\$(printf %03o $((was ^ 255)))" | dd of="$file" bs=1 seek="$offset" conv=notrunc status=none
