/**
 * Phase 17B — the static-copy catalog consumed by ScanResultRow's `explanation` prop when
 * the text is fixed app copy rather than something interpolated from a scan result (which
 * stays inline in its component — see docs/phases/phase-17b.md). Reads the JSON live so a
 * future edit that empties a string or breaks the namespace shape fails `make test`.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const path = resolve(__dirname, '../../src/lib/data/explanations.json');
const explanations = JSON.parse(readFileSync(path, 'utf-8'));

function leaves(value: unknown, prefix = ''): [string, unknown][] {
	if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
		return Object.entries(value).flatMap(([key, v]) =>
			leaves(v, prefix ? `${prefix}.${key}` : key)
		);
	}
	return [[prefix, value]];
}

describe('explanations.json', () => {
	const allLeaves = leaves(explanations);

	it('has at least one leaf per source namespace', () => {
		for (const namespace of ['docker', 'flatpak', 'snap', 'dpkg']) {
			expect(explanations).toHaveProperty(namespace);
		}
	});

	it.each(allLeaves)('leaf "%s" is a non-empty string', (_key, value) => {
		expect(typeof value).toBe('string');
		expect((value as string).length).toBeGreaterThan(0);
	});

	it('dpkg.conffileStates keys match ConffileState exactly, so DpkgView can index straight into it', () => {
		// Mirrors the snake_case union in src/lib/types.ts's ConffileState — keeping the same
		// spelling here means the Phase 17D retrofit can do
		// `explanations.dpkg.conffileStates[conffile.state]` with no translation layer.
		expect(Object.keys(explanations.dpkg.conffileStates).sort()).toEqual(
			['already_deleted', 'locally_modified', 'unmodified', 'unreadable'].sort()
		);
	});

	it('flatpak documents both installations', () => {
		expect(explanations.flatpak.user.note).toBeTruthy();
		expect(explanations.flatpak.system.note).toBeTruthy();
	});

	it('docker documents both the volumes and build-cache caution copy', () => {
		expect(explanations.docker.volumes.caution).toBeTruthy();
		expect(explanations.docker.buildCache.caution).toBeTruthy();
	});
});
