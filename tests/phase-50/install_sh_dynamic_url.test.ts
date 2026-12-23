/**
 * Phase 50 — `scripts/install.sh` no longer hardcodes a version number in the AppImage
 * download URL.
 *
 * Before this phase: `LATEST_URL=".../releases/latest/download/CLeanux_1.0.0_amd64.AppImage"`
 * — a fixed filename riding GitHub's dynamic "latest" redirect, so the very next release
 * under a different version 404s it. Since phase 65 the name is looked up in the release's own
 * SHA256SUMS, so nothing in this script names a version at all.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const scriptPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'..',
	'scripts',
	'install.sh'
);
const script = readFileSync(scriptPath, 'utf8');

describe('install.sh (Phase 50): no hardcoded version', () => {
	it('names no version of any package', () => {
		expect(script).not.toMatch(/CLeanux[_-]\d+\.\d+/);
	});

	it("takes the name from the latest release's list of checksums, for this project's own repo", () => {
		expect(script).toContain('REPO="mimmocrazy/CLeanux"');
		expect(script).toContain('https://github.com/${REPO}/releases/latest/download');
		expect(script).toMatch(/asset_named 'CLeanux_/);
	});

	it('makes the release address and the destination overridable for tests', () => {
		expect(script).toContain('${CLEANUX_RELEASE_URL:-');
		expect(script).toContain('${CLEANUX_INSTALL_DEST_DIR:-');
	});
});
