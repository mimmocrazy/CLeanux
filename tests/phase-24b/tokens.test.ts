/**
 * Phase 24B — the metric-hue repick against `docs/design/previews/cleanux_v24_preview.html`'s approved
 * palette, and the `--metric-io` → `--metric-network` rename that followed the Network & Disk
 * card's split. `--load-critical` is asserted unchanged: it is reused for the per-core alarm
 * (`tests/phase-23b`, `tests/phase-21a`), not repicked or duplicated under a new name.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const TOKENS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

function token(name: string): string {
	const match = TOKENS.match(new RegExp(`--${name}:\\s*([^;]+);`));
	expect(match, `--${name} is not defined in app.css`).not.toBeNull();
	return match![1].trim().toLowerCase();
}

// Phase 64 picked five of the six again, brighter, for the drawings that now fill with them.
describe('the six repicked metric hues', () => {
	it.each([
		['metric-cpu', '#39c6ea'],
		['metric-memory', '#35d39a'],
		['metric-network', '#6d9bff'],
		['metric-disk', '#ffb547'],
		['metric-updates', '#8b5cf6'],
		['metric-cleanup', '#b6ea3f']
	])('--%s is %s', (name, hex) => {
		expect(token(name)).toBe(hex);
	});

	it('no longer defines --metric-io under its old name', () => {
		expect(TOKENS).not.toMatch(/--metric-io:/);
	});
});

describe('the load ramp is untouched', () => {
	it('keeps --load-critical at the same hex the per-core alarm and the disk bar both reuse', () => {
		expect(token('load-critical')).toBe('#f43f5e');
	});

	// Phase 27's debloat sweep removed --load-idle/-moderate/-high: `loadTier()` in `src/lib/load.ts`
	// still classifies all four tiers, but `loadColor()` (the only caller that turned a tier into
	// one of these three tokens) had no remaining callers and was deleted with it. Only `critical`
	// is ever coloured now — see the doc comment on `--load-critical` in `src/app.css`.
	it('keeps --load-critical distinct from every metric hue', () => {
		const loadCritical = token('load-critical');
		const metrics = [
			'metric-cpu',
			'metric-memory',
			'metric-network',
			'metric-disk',
			'metric-updates',
			'metric-cleanup'
		].map(token);

		expect(metrics, `load-critical collides with a metric hue`).not.toContain(loadCritical);
	});

	it('no longer defines the retired --load-idle/-moderate/-high tokens', () => {
		expect(TOKENS).not.toMatch(/--load-idle:/);
		expect(TOKENS).not.toMatch(/--load-moderate:/);
		expect(TOKENS).not.toMatch(/--load-high:/);
	});
});
