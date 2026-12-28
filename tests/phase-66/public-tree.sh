#!/usr/bin/env bash
# Everything git tracks here is public. Fails on what must never be: a personal address, a path
# of somebody's computer, a key, a token, or a document that is kept outside git.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"

# The made-up people of the fixtures. A new name is added here only if it is nobody's.
names='user|test-user|testuser|tester|ubuntu|qa|cleanuxqa|cleanux-qa|cleanux-apt-signing-key|sam|ann|anna|me|broken|linuxbrew|[a-z]'

# An author's address in the copyright line of a licence, which has to be kept as published.
credited='^packaging/licenses/dlopen2:5:'

# scan <directory with a git index> : prints each problem, returns 1 when there is one.
scan() (
	cd "$1"
	bad=0
	look() { # <what> <extended regex> [regex of the matches that are fine]
		local found
		found="$(git grep -anoE -e "$2" -- . | { if [[ -n "${3:-}" ]]; then grep -vE -e "$3"; else cat; fi; } || true)"
		[[ -z "$found" ]] && return
		bad=1
		# Where, not what: a log must not repeat the secret.
		cut -d: -f1,2 <<<"$found" | sort -u | sed "s/^/  $1: /"
	}
	look 'personal address' '[A-Za-z0-9._%+-]+@(gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail|libero|virgilio|tiscali|alice)\.(com|it|me|net)' "$credited"
	look 'home directory' '/home/[A-Za-z0-9_-]+' "/home/($names)\$"
	look 'private key' '-----BEGIN [A-Z ]*PRIVATE KEY( BLOCK)?-----'
	look 'token' '(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|sk-[A-Za-z0-9_-]{32,}|xox[abprs]-[A-Za-z0-9-]{10,})'
	inside="$(git ls-files -- docs .claude .impeccable CLAUDE.md '*.pem' '*.key' '*.p12' .env 'AUDIT_*.md' | sed 's/^/  kept outside git: /')"
	if [[ -n "$inside" ]]; then
		bad=1
		echo "$inside"
	fi
	return "$bad"
)

# The check itself, on a repository made for it. The samples are put together here, so that this
# file does not contain what it looks for.
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
git init -q "$work"
echo 'Written for /home/user, see user@example.com' >"$work/fine.txt"
git -C "$work" add fine.txt
scan "$work" || { echo 'FAIL: an ordinary file was refused'; exit 1; }
while IFS='|' read -r name text; do
	printf '%b\n' "$text" >"$work/sample.txt"
	git -C "$work" add sample.txt
	if out="$(scan "$work")"; then echo "FAIL: not noticed: $name"; exit 1; fi
	[[ "$out" == *"$name: sample.txt:1"* ]] || { echo "FAIL: $name reported as: $out"; exit 1; }
done <<'SAMPLES'
personal address|jane.doe\0100gmail.com
home directory|/ho\0155e/jane/Projects
private key|-----BEGIN OPENSSH PRIV\0101TE KEY-----
token|gh\0160_0123456789abcdefghijABCDEFGHIJ012345
SAMPLES
git -C "$work" rm -qf sample.txt
echo x >"$work/CLAUDE.md"
git -C "$work" add -f CLAUDE.md
if scan "$work" >/dev/null; then echo 'FAIL: an internal document was not noticed'; exit 1; fi

echo 'Tracked files:'
scan "$repo" || { echo 'FAIL: this would become public'; exit 1; }
echo '  nothing private'
