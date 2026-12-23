/**
 * Phase 43 — `packaging/install-helper.sh` single-sources the polkit policy.
 *
 * Before this phase the script embedded a byte-identical copy of
 * `packaging/polkit/org.cleanux.helper.policy` in a heredoc, because it ships as a standalone
 * release asset with no repository checkout alongside it. Now it reads the policy file next to
 * itself instead (downloaded from the same release — see `release.yml`), and fails loudly if
 * that file is missing rather than silently skipping the install.
 *
 * A true "does the distributed script actually carry no embedded copy" check only exists after
 * a release is cut; this is the practical per-commit equivalent — a static assertion against
 * the script's own source, no root and no real install involved.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const scriptPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'..',
	'packaging',
	'install-helper.sh'
);
const script = readFileSync(scriptPath, 'utf8');

describe('install-helper.sh (Phase 43): single-sources the polkit policy', () => {
	it('embeds no policy XML — no <policyconfig literal survives in the script', () => {
		expect(script).not.toContain('<policyconfig');
		expect(script).not.toContain('POLICY_EOF');
	});

	it('reads the policy file from its own directory', () => {
		expect(script).toMatch(/SCRIPT_DIR="\$\(cd "\$\(dirname "\$\{BASH_SOURCE\[0\]\}"\)"/);
		expect(script).toMatch(/POLICY_SRC="\$SCRIPT_DIR\/\$POLICY_FILE"/);
	});

	it('fails loudly, before installing anything, when the policy file is missing', () => {
		const missingCheckIndex = script.indexOf('if [ ! -f "$POLICY_SRC" ]; then');
		const policyInstallIndex = script.indexOf('install -m 0644 -o root -g root "$POLICY_SRC"');

		expect(missingCheckIndex).toBeGreaterThan(-1);
		expect(policyInstallIndex).toBeGreaterThan(-1);
		// The missing-file guard must run — and exit — before the policy is ever installed.
		expect(missingCheckIndex).toBeLessThan(policyInstallIndex);

		const guardBlock = script.slice(missingCheckIndex, policyInstallIndex);
		expect(guardBlock).toContain('exit 1');
	});

	it('installs the policy from $POLICY_SRC, not a temp file or heredoc', () => {
		expect(script).toContain('install -m 0644 -o root -g root "$POLICY_SRC" "$POLICY_DIR/$POLICY_FILE"');
		expect(script).not.toContain('mktemp');
	});
});
