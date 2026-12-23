/**
 * Phase 29 — the checkbox tick draws in instead of popping into place.
 *
 * `tests/phase-19c/controls.test.ts` already covers the primitive's role, keyboard behaviour
 * and focus; those assertions are untouched by this phase and stay in that file. This file
 * originally covered the delta introduced here: the two lucide icons replaced by one inline SVG
 * that reveals itself via `stroke-dashoffset`.
 *
 * Phase 31B rewrote the SVG and the CSS in this file's assertions again — the developer's
 * instruction was to stop translating the Uiverse reference through the Inverted Fill Rule and
 * use its own stroke-outline box and dash-draw tick verbatim (`Desktop/uiverse_components`,
 * "Per le checkbox"). `DESIGN.md` records this as a second explicit exception to the Inverted
 * Fill Rule. jsdom resolves no cascade, so this is asserted at the source level, the same
 * limitation `tests/phase-21b` and `tests/phase-28` already document for CSS-only behaviour.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Checkbox from '../../src/lib/Checkbox.svelte';

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/Checkbox.svelte'), 'utf8');
const STYLE = SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';

function rule(selector: string): string {
	// Anchored to the start of a line (a tab-indented top-level rule) so a selector that is also
	// a substring of a compound one elsewhere (".check" inside "input:focus-visible + .check")
	// can't shadow the rule actually being asked for.
	const escaped = selector.replace(/[.+*>:[\]()~]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('Checkbox: the Uiverse reference restored verbatim', () => {
	it('renders the reference path (box outline) and polyline (tick), plus the added indeterminate dash', () => {
		render(Checkbox, { props: { checked: false, ariaLabel: 'Select cache' } });

		const svg = document.querySelector('.checkbox svg.check');
		expect(svg).not.toBeNull();
		expect(svg?.querySelector('path')?.getAttribute('d')).toBe(
			'M1,9 L1,3.5 C1,2 2,1 3.5,1 L14.5,1 C16,1 17,2 17,3.5 L17,14.5 C17,16 16,17 14.5,17 L3.5,17 C2,17 1,16 1,14.5 L1,9 Z'
		);
		expect(svg?.querySelector('polyline')?.getAttribute('points')).toBe('1 9 7 14 15 4');
		expect(svg?.querySelector('.tick-dash')).not.toBeNull();
	});

	it('is inert to the pointer, same as the icon it replaced', () => {
		render(Checkbox, { props: { checked: false, ariaLabel: 'Select cache' } });

		expect(rule('.check')).toContain('pointer-events: none');
	});

	it('carries the reference dasharray/dashoffset values on the box and the tick', () => {
		const path = rule('.check path');
		expect(path).toMatch(/stroke-dasharray:\s*60/);
		expect(path).toMatch(/stroke-dashoffset:\s*0/);

		const polyline = rule('.check polyline');
		expect(polyline).toMatch(/stroke-dasharray:\s*22/);
		expect(polyline).toMatch(/stroke-dashoffset:\s*66/);
	});

	it('gives the added indeterminate dash a dasharray equal to its own dashoffset — hidden by the distance it draws', () => {
		const dash = rule('.tick-dash');
		const dashLength = dash.match(/stroke-dasharray:\s*(\d+)/)?.[1];
		const dashOffset = dash.match(/stroke-dashoffset:\s*(\d+)/)?.[1];
		expect(dashLength).toBeDefined();
		expect(dashOffset).toBe(dashLength);
	});

	it('reveals the tick only once checked and not indeterminate, and the dash only while indeterminate', () => {
		expect(STYLE).toMatch(
			/input:checked:not\(:indeterminate\)\s*\+\s*\.check polyline\s*\{\s*stroke-dashoffset:\s*42;/
		);
		expect(STYLE).toMatch(
			/input:indeterminate\s*\+\s*\.check\s*\.tick-dash\s*\{\s*stroke-dashoffset:\s*0;/
		);
	});

	it('the invisible hover halo matches the reference exactly: -15px offset, 48px circle, 3% haze', () => {
		const before = rule('.checkbox::before');
		expect(before).toMatch(/top:\s*-15px/);
		expect(before).toMatch(/left:\s*-15px/);
		expect(before).toMatch(/width:\s*48px/);
		expect(before).toMatch(/height:\s*48px/);
		// The source's literal `rgba(255, 255, 255, 0.03)` — a fixed white haze — becomes a
		// palette-relative one (see tokens.test.ts's "colour comes from the palette" rule): same
		// 3% strength, expressed as a percentage of the foreground ink so it still reads as a
		// haze, not a wash, once the light theme flips which colour "foreground" is.
		expect(before).toMatch(/color-mix\(in srgb, var\(--color-ink\) 3%, transparent\)/);

		const hover = rule('.checkbox:hover::before');
		expect(hover).toMatch(/opacity:\s*1/);
	});

	it('reads ink through stroke, never a hardcoded #c8ccd4/#ffffff/rgba() — the only substitutions the source allows', () => {
		expect(STYLE).not.toMatch(/#c8ccd4|#ffffff/i);
		expect(STYLE).not.toMatch(/rgba\(/);
		expect(rule('.check')).toContain('var(--color-ink-faint)');
	});

	it('is silent under reduced motion instead of leaving the draw half-finished', () => {
		const reducedBlock = STYLE.slice(STYLE.indexOf('@media (prefers-reduced-motion: reduce)'));
		expect(reducedBlock).toContain('.check path');
		expect(reducedBlock).toContain('.check polyline');
		expect(reducedBlock).toContain('.tick-dash');
	});

	it('checking it still fires onCheckedChange — the interaction contract is unchanged', async () => {
		const { fireEvent } = await import('@testing-library/dom');
		let value: boolean | undefined;
		render(Checkbox, {
			props: {
				checked: false,
				ariaLabel: 'Select cache',
				onCheckedChange: (v: boolean) => (value = v)
			}
		});

		await fireEvent.click(screen.getByRole('checkbox'));

		expect(value).toBe(true);
	});
});
