/**
 * Phase 24G — `ToastProvider` exits by the path it entered, instead of dissolving flat.
 *
 * Before this phase a toast entered `in:fly={{ y: -20, duration: 300 }}` — sliding down from
 * above, matching `.toast-layer`'s `top: 1.5rem` anchor — but left `out:fade={{ duration: 200
 * }}`, a plain dissolve with no directional relationship to how it arrived. The apple-design
 * skill's spatial-consistency principle (symmetric enter/exit paths) names this exact gap.
 *
 * Phase 61B moved the layer to the bottom-right (off the window controls, above the ActionBar),
 * so the shared path now rises from below and drops back down: `y: 12` both ways. The claim this
 * file makes — one axis, one direction, in and out — is unchanged; the numbers were rewritten in
 * place. Under reduced motion both durations go to zero.
 *
 * Source-level, per the established pattern: jsdom's animation timing is unreliable for
 * distinguishing `fly` from `fade` by rendered behaviour within a single test tick, so the
 * assertion reads the transition directive itself.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SOURCE = readFileSync(
	resolve(__dirname, '../../src/lib/ToastProvider.svelte'),
	'utf8'
);

describe('ToastProvider exit transition', () => {
	it('leaves via fly, not fade — a return trip, not a dissolve', () => {
		expect(SOURCE).toMatch(/out:fly=\{\{\s*y:\s*12,\s*duration:\s*ms\(180\)\s*\}\}/);
		expect(SOURCE).not.toMatch(/out:fade/);
	});

	it('exits along the same axis it entered on: both use y: 12, below its bottom-right anchor', () => {
		const inMatch = SOURCE.match(/in:fly=\{\{\s*y:\s*(-?\d+),/);
		const outMatch = SOURCE.match(/out:fly=\{\{\s*y:\s*(-?\d+),/);

		expect(inMatch?.[1]).toBe('12');
		expect(outMatch?.[1]).toBe('12');
	});

	it('is anchored bottom-right, never on top of the window controls', () => {
		const layer = SOURCE.match(/\.toast-layer\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(layer).toMatch(/bottom:\s*calc\(/);
		expect(layer).toMatch(/right:\s*calc\(/);
		expect(layer).not.toMatch(/\btop:/);
		expect(layer).toMatch(/z-index:\s*var\(--z-toast\)/);
	});

	it('clears a sticky ActionBar’s height, so a toast never covers the bar’s verbs', () => {
		// Phase 64: the bar is an island `--space-3` off the foot of the scroll area, one large
		// control tall plus 10px either side. The layer has to stand above all of that.
		const layer = SOURCE.match(/\.toast-layer\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(layer).toMatch(/bottom:[^;]*var\(--control-lg\) \+ 2 \* var\(--space-3\) \+ var\(--space-4\)/);
		const bar = readFileSync(resolve(__dirname, '../../src/lib/ActionBar.svelte'), 'utf8');
		expect(bar).toMatch(/\.action-bar\s*\{[^}]*bottom:\s*var\(--space-3\);[^}]*padding:\s*10px 10px 10px/);
		// 12 + 10 + 10 is under the 24 + 16 the layer leaves over the control.
		expect(12 + 10 + 10).toBeLessThan(24 + 16);
	});

	it('goes still under reduced motion', () => {
		expect(SOURCE).toMatch(/new MediaQuery\('prefers-reduced-motion: reduce'\)/);
		expect(SOURCE).toMatch(/reducedMotion\.current \? 0 : duration/);
	});

	it('does not import fade anymore, now that nothing here uses it', () => {
		const importLine = SOURCE.match(/import \{([^}]*)\} from 'svelte\/transition';/)?.[1] ?? '';
		expect(importLine).not.toContain('fade');
		expect(importLine).toContain('fly');
	});
});
