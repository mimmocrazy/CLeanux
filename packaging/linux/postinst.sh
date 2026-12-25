#!/bin/sh
# The package brings cleanux.sources. CLeanux 1.1.0's installer wrote the same repository to
# cleanux.list, and APT warns when one is there twice. Only a file that holds nothing else goes.
set -e
old=/etc/apt/sources.list.d/cleanux.list
if [ "$1" = configure ] && [ -f "$old" ] && [ -f "${old%.list}.sources" ] &&
	grep -q 'https://mimmocrazy\.github\.io/cleanux-apt[ /]' "$old" &&
	! grep -v '^[[:space:]]*\(#\|$\)' "$old" | grep -qv 'https://mimmocrazy\.github\.io/cleanux-apt[ /]'; then
	rm -f "$old"
fi
