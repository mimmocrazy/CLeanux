/**
 * Phase 31S — no nested scroll regions remain in the two lists this phase rebuilt.
 *
 * `UnitsList`'s systemd unit list and `CleanupView`'s per-category item list both used to cap
 * their own height and scroll internally (`max-height` + `overflow-y: auto`), independent of
 * the page around them — a scroll trap. Both are now full height: the surrounding page
 * (`.content` in `App.svelte`) is what scrolls. This is a source-regex guard against either
 * rule coming back, the same pattern `EmptyStates.test.ts` (phase-21d/22e) already uses for
 * "leaves no view with its own hand-rolled empty rule".
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Reads a component's own `<style>` block, since jsdom resolves no custom properties. */
function styleSource(name: string): string {
	const source = readFileSync(join(process.cwd(), `src/lib/${name}.svelte`), 'utf8');
	return (source.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '').replace(/\/\*[\s\S]*?\*\//g, '');
}

describe('no scroll traps remain in the rebuilt lists', () => {
	// Phase 61C: the unit list is a ruled table now, so the guard covers its whole stylesheet.
	it('UnitsList: nothing in it caps its height or scrolls on its own', () => {
		const styles = styleSource('UnitsList');
		expect(styles).not.toBe('');
		expect(styles).not.toMatch(/max-height/);
		expect(styles).not.toMatch(/overflow-y/);
	});

	// Phase 61C replaced the accordion (`.items`, `.category-body-inner`) with one grouped list;
	// the rule it guarded still holds for the list that replaced it: no rule in the Cleaner caps
	// a height and scrolls.
	it('CleanupView: no rule caps its height and scrolls internally', () => {
		const styles = styleSource('CleanupView');

		expect(styles).not.toMatch(/max-height/);
		expect(styles).not.toMatch(/overflow-y:\s*(auto|scroll)/);
	});
});
