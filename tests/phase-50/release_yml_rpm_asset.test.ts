/**
 * Phase 50 — `.github/workflows/release.yml` publishes the rpm artifact and a SHA256SUMS file.
 *
 * Static assertions against the workflow YAML's text, the same technique
 * `install-helper-single-source.test.ts` (Phase 43) uses for a shell script: no workflow ever
 * actually runs in this suite, this just proves the file says what the phase claims.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const workflowPath = join(
	dirname(fileURLToPath(import.meta.url)),
	'..',
	'..',
	'.github',
	'workflows',
	'release.yml'
);
const workflow = readFileSync(workflowPath, 'utf8');

describe('release.yml (Phase 50): rpm artifact + SHA256SUMS', () => {
	it('publishes the rpm bundle alongside the existing deb/AppImage assets', () => {
		expect(workflow).toContain('target/release/bundle/rpm/*.rpm');
	});

	it('generates a SHA256SUMS file before the publish step, and publishes it', () => {
		const checksumStepIndex = workflow.indexOf('Generate checksums');
		const publishStepIndex = workflow.indexOf('name: Draft release');

		expect(checksumStepIndex).toBeGreaterThan(-1);
		expect(publishStepIndex).toBeGreaterThan(-1);
		expect(checksumStepIndex).toBeLessThan(publishStepIndex);
		expect(workflow).toMatch(/>\s*SHA256SUMS|>>SHA256SUMS/);
	});

	it('keys SHA256SUMS by basename, not the full build-tree path', () => {
		// GitHub Releases serves assets flat; a path-qualified SHA256SUMS would never match
		// what install.sh looks up.
		expect(workflow).toMatch(/basename "\$f"/);
	});

	it('lists SHA256SUMS itself as a published release asset', () => {
		const filesBlockStart = workflow.indexOf('name: Collect the release');
		const filesBlockEnd = workflow.indexOf('actions/upload-artifact');
		const filesBlock = workflow.slice(filesBlockStart, filesBlockEnd);

		expect(filesBlock).toContain('SHA256SUMS');
	});

	it('covers every bundle artifact type in the checksum step', () => {
		const checksumStepIndex = workflow.indexOf('Generate checksums');
		const publishStepIndex = workflow.indexOf('name: Draft release');
		const checksumStep = workflow.slice(checksumStepIndex, publishStepIndex);

		expect(checksumStep).toContain('bundle/deb/*.deb');
		expect(checksumStep).toContain('bundle/appimage/*.AppImage');
		expect(checksumStep).toContain('bundle/rpm/*.rpm');
		expect(checksumStep).toContain('target/release/cleanux-helper');
	});
});
