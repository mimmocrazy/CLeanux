/**
 * Phase 64 — the colours of the pictures (`--viz-*`, `--flow-*`).
 *
 * They are drawn on a canvas, which reads a token by a name built at run time: a name nobody
 * defined does not fail, it paints grey. So every name the code can build is checked here, in all
 * three places the sheet defines a theme, together with the lettering that sits on each colour.
 */
import { describe, expect, it } from 'vitest';
import { NIGHT, PAPER_FORCED, PAPER_MEDIA, contrast, resolveHex } from '../phase-61a/tokenSheet';
import { TILE_TONES } from '../../src/lib/viz/appMosaic';
import { APP_TONES } from '../../src/lib/viz/appTone';
import { cleanupGroupsFor, toneOfGroup } from '../../src/lib/viz/diskModel';
import { MOSAIC_TONES } from '../../src/lib/viz/mosaicModel';

const USED = [...new Set([...MOSAIC_TONES, ...Object.keys(TILE_TONES), 'system'])];
const FREED = ['cache', 'trash', 'packages'];
const VIZ = [...USED, ...FREED, 'free', 'on-freed', 'on-used'].map((name) => `--viz-${name}`);
const FLOW = [...Object.keys(APP_TONES), 'rest'].map((name) => `--flow-${name}`);

describe('every colour a picture can ask for exists', () => {
	it.each([...VIZ, ...FLOW])('%s is defined in night and in both paper blocks', (name) => {
		expect(NIGHT.has(name)).toBe(true);
		expect(PAPER_MEDIA.has(name)).toBe(true);
		expect(PAPER_FORCED.get(name)).toBe(PAPER_MEDIA.get(name));
	});

	it('defines none that no picture uses', () => {
		const defined = [...NIGHT.keys()].filter((name) => /^--(viz|flow)-/.test(name));
		expect(defined.sort()).toEqual([...VIZ, ...FLOW].sort());
	});

	it('gives every group of the Cleaner and of Docker one of them', () => {
		const groups = cleanupGroupsFor({ cache: [], trash: [], apt_archives: [] }).map((group) => group.tone);
		const others = ['rust', 'node', 'python', 'snap', 'flatpak', 'bigfiles', 'build', 'images', 'volumes', 'unheard-of'].map(toneOfGroup);
		for (const tone of [...groups, ...others]) expect(VIZ).toContain(`--viz-${tone}`);
	});
});

describe.each(['night', 'paper'] as const)('lettering in %s', (theme) => {
	it.each(USED)('reads on %s', (tone) => {
		expect(contrast(resolveHex('--viz-on-used', theme), resolveHex(`--viz-${tone}`, theme))).toBeGreaterThanOrEqual(4.5);
	});

	it.each(FREED)('reads on %s', (tone) => {
		expect(contrast(resolveHex('--viz-on-freed', theme), resolveHex(`--viz-${tone}`, theme))).toBeGreaterThanOrEqual(4.5);
	});
});
