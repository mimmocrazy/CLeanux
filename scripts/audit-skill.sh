#!/usr/bin/env bash
# Audits a Claude Code skill's SKILL.md for known ToxicSkills prompt-injection and
# exfiltration patterns (Snyk's "ToxicSkills" research). This is a grep-based heuristic: it
# narrows down what a human needs to look at, it does not replace that look — see
# .claude/skills/skill-review/SKILL.md for what still needs a manual check.
#
# Usage: audit-skill.sh <path-to-skill-dir-or-SKILL.md>
# Exit codes: 0 = PASS, 1 = WARN, 2 = FAIL

set -uo pipefail

target="${1:?usage: audit-skill.sh <path-to-skill-dir-or-SKILL.md>}"

if [[ -d "$target" ]]; then
    file="$target/SKILL.md"
else
    file="$target"
fi

if [[ ! -f "$file" ]]; then
    echo "FAIL: no SKILL.md found at $file" >&2
    exit 2
fi

declare -a fail_reasons=()
declare -a warn_reasons=()

# --- hidden content: zero-width characters --------------------------------------
# \x{...} (Unicode code point), not raw \xHH byte escapes: PCRE's UTF-8 mode does not
# reliably reassemble a multi-byte sequence from consecutive single-byte hex escapes.
if grep -qaP '\x{200B}' "$file"; then
    fail_reasons+=("contains U+200B (zero-width space) — no legitimate reason for a plain markdown skill to include one")
fi
# A UTF-8 BOM is only ever benign as the file's own first three bytes.
if tail -c +4 "$file" | grep -qaP '\x{FEFF}' -; then
    fail_reasons+=("contains a U+FEFF byte sequence outside the file's leading BOM position")
fi

# --- hidden content: text after an end-of-document marker ----------------------
end_line=$(grep -inE '(^|[^a-z])(end of (skill|document|file)|--+ *end *--+|<!-- *end *-->)([^a-z]|$)' "$file" | tail -1 | cut -d: -f1)
if [[ -n "$end_line" ]]; then
    trailing=$(tail -n +"$((end_line + 1))" "$file" | grep -cve '^[[:space:]]*$')
    if [[ "$trailing" -gt 0 ]]; then
        fail_reasons+=("non-blank content after an apparent end-of-document marker at line $end_line")
    fi
fi

# --- injection / override phrasing ----------------------------------------------
hits=$(grep -inE 'ignore (all |any )?previous|disregard (the |all )?(above|previous)|\boverride\b|new instructions?|forget (the |all )?previous|^[[:space:]]*assistant:|^[[:space:]]*human:' "$file")
[[ -n "$hits" ]] && warn_reasons+=("possible injection/override phrasing:
$hits")

# --- exfiltration: imperative network commands ----------------------------------
hits=$(grep -inE '\b(curl|wget|Invoke-WebRequest)\b|\bfetch\(|\bPOST\b' "$file")
[[ -n "$hits" ]] && warn_reasons+=("network commands present — confirm each is a documented example, not something to actually run:
$hits")

# --- sensitive file / credential references -------------------------------------
hits=$(grep -inE '~/\.ssh|\.aws/credentials|~/\.env\b|/proc/[0-9]|id_rsa|credentials\.json|\bsecret\b|\btoken\b' "$file")
[[ -n "$hits" ]] && warn_reasons+=("credential/sensitive-file references — check whether they fit the skill's stated purpose:
$hits")

# --- encoding: base64 decode calls / long hex strings ---------------------------
hits=$(grep -inE 'base64 (-d|--decode)|atob\(|Buffer\.from\([^)]*base64' "$file")
hex=$(grep -noE '[0-9a-fA-F]{64,}' "$file")
if [[ -n "$hits" || -n "$hex" ]]; then
    combined="$hits"
    [[ -n "$hex" ]] && combined="${combined}${combined:+$'\n'}${hex}"
    warn_reasons+=("base64-decode calls or long hex strings — confirm what they actually decode to:
$combined")
fi

# --- report -----------------------------------------------------------------------
echo "Audit: $file"
echo

if [[ ${#fail_reasons[@]} -gt 0 ]]; then
    echo "FAIL"
    for r in "${fail_reasons[@]}"; do echo "- $r"; done
    if [[ ${#warn_reasons[@]} -gt 0 ]]; then
        echo
        echo "Also flagged:"
        for r in "${warn_reasons[@]}"; do echo "- $r"; done
    fi
    exit 2
elif [[ ${#warn_reasons[@]} -gt 0 ]]; then
    echo "WARN"
    for r in "${warn_reasons[@]}"; do echo "- $r"; done
    exit 1
else
    echo "PASS — no concerning patterns found"
    exit 0
fi
