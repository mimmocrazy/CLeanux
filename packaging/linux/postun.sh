#!/bin/sh
# RPM removes the files of a package and leaves the folders it made. These two are CLeanux's own.
# After an update they are full again, so they stay; and so does anything somebody put in them.
for folder in /usr/share/doc/cleanux /usr/libexec/cleanux; do
	[ ! -d "$folder" ] || rmdir --ignore-fail-on-non-empty "$folder" || :
done
