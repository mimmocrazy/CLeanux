/**
 * Phase 31G, item 3 — the Docker table's last column, Actions, had an `auto` track in
 * `--container-row-columns`. `.headers` and `.row` are two separate CSS Grid instances (one in
 * `StackList.svelte`, one in `ContainerRow.svelte`) that only share the token, not a layout — so
 * `auto` resolved independently in each: near-zero in the header (nothing sizes it), ~220px in
 * the row (the action buttons do). Giving Actions a fixed width makes both instances agree.
 *
 * `tests/phase-21b/TableAlignment.test.ts` already covers the token's existence and that neither
 * component restates the track list; this file only pins the specific value that fixes the
 * misalignment.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const CSS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');

describe('the Docker Actions column is a fixed width, not auto', () => {
	it('gives --container-row-columns an explicit last track', () => {
		const declaration = CSS.match(/--container-row-columns:\s*([^;]+);/)?.[1] ?? '';

		expect(declaration).not.toMatch(/\bauto\b/);
		expect(declaration.trim()).toMatch(/9\.5rem\s*$/);
	});

	it('keeps one track for each of Container, State, Ports, CPU and Memory', () => {
		// Phase 59 prepended a leading track for the per-row selection checkbox. Phase 64 sized the
		// tracks to what they hold, folded Age into State, and kept two verbs and a menu in the row.
		const declaration = CSS.match(/--container-row-columns:\s*([^;]+);/)?.[1] ?? '';
		const tracks = declaration.trim().replace(/\s+/g, ' ').split(' ');

		expect(tracks).toEqual([
			'1.25rem',
			'minmax(9rem,',
			'1.5fr)',
			'minmax(8rem,',
			'1fr)',
			'minmax(7rem,',
			'1fr)',
			'4.5rem',
			'8.5rem',
			'9.5rem'
		]);
	});
});
