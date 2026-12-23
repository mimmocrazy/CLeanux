/**
 * Phase 31E, item 2 — the checkbox's stray dot, reported still visible after Phase 31D's
 * `stroke-linecap: butt` fix.
 *
 * Root cause: `stroke-linecap: butt` only stops a round cap from *painting* a dot at a
 * zero-length dash boundary — it does nothing about the boundary not actually being at zero.
 * `stroke-dasharray: 22` is a hand-picked approximation of the polyline's own ~20.6-unit real
 * path length, and browsers disagree with each other (and with that guess) in the hundredths,
 * so a sliver of stroke can still peek out and render regardless of cap style. This phase stops
 * fighting the geometry: `.check polyline` and `.tick-dash` are `opacity: 0` by default — a
 * real, total, engine-independent hide — and only turn `opacity: 1` under the exact
 * `:checked`/`:indeterminate` pseudo-class each one draws for. `stroke-dashoffset` still
 * animates underneath for the reveal motion; `opacity` is what makes the *rest* state actually
 * empty, no matter what the dash geometry is doing.
 *
 * jsdom resolves no cascade, so these read the source directly — the same convention
 * `tests/phase-19a/tokens.test.ts` and the checkbox's own prior-phase tests already use.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/Checkbox.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('Checkbox (Phase 31E): the dot is hidden by opacity, not by geometry', () => {
	it('.check polyline is opacity: 0 at rest, with a transition so it can fade', () => {
		const polyline = rule('.check polyline');
		expect(polyline).toMatch(/opacity:\s*0/);
		expect(polyline).toMatch(/transition:[^;]*opacity var\(--motion-base\) var\(--ease-standard\)/);
	});

	it('.tick-dash is opacity: 0 at rest, with a transition so it can fade', () => {
		const tickDash = rule('.tick-dash');
		expect(tickDash).toMatch(/opacity:\s*0/);
		expect(tickDash).toMatch(/transition:[^;]*opacity var\(--motion-base\) var\(--ease-standard\)/);
	});

	it('the polyline only reaches opacity: 1 when checked and not indeterminate', () => {
		const checked = rule('input:checked:not(:indeterminate) + .check polyline');
		expect(checked).toMatch(/opacity:\s*1/);
	});

	it('the tick-dash only reaches opacity: 1 when indeterminate', () => {
		const indeterminate = rule('input:indeterminate + .check .tick-dash');
		expect(indeterminate).toMatch(/opacity:\s*1/);
	});

	it('the polyline never reaches opacity: 1 outside the checked-not-indeterminate rule', () => {
		// Every rule mentioning `.check polyline` other than the two already asserted above
		// (the resting `opacity: 0` rule and the checked reveal) must not itself declare
		// `opacity: 1` — otherwise some other state (e.g. hover, indeterminate) could leak the
		// shape back in.
		const allPolylineRules = [
			...STYLE.matchAll(/([^{}]*\.check polyline[^{}]*)\{([^}]*)\}/g)
		].filter(([, selector]) => !/input:checked:not\(:indeterminate\)/.test(selector));

		for (const [, , body] of allPolylineRules) {
			expect(body).not.toMatch(/opacity:\s*1/);
		}
	});

	it('stroke-linecap: butt is kept on both shapes — still the correct cap, just not load-bearing for hiding', () => {
		expect(rule('.check polyline')).toMatch(/stroke-linecap:\s*butt/);
		expect(rule('.tick-dash')).toMatch(/stroke-linecap:\s*butt/);
	});

	it('reduced motion still silences every transition on these shapes', () => {
		const reduced = STYLE.slice(STYLE.indexOf('prefers-reduced-motion'));
		expect(reduced).toMatch(/\.check,\s*\n\s*\.check path,\s*\n\s*\.check polyline,\s*\n\s*\.tick-dash\s*\{\s*\n\s*transition:\s*none;/);
	});
});
