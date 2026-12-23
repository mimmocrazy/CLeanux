/**
 * Phase 31D, item 2 — the checkbox's white dot survived Phase 31C's fix.
 *
 * Diagnosis: `.tick-dash` was not the only shape hiding itself via
 * `stroke-dasharray`/`stroke-dashoffset` — the tick itself (`.check polyline`) uses the same
 * technique (dasharray `22` approximating its own ~20.6-unit real path length, offset `66`
 * shifting the visible dash phase past it), but it inherits `.check`'s shared `round` cap.
 * A round cap paints a full circle of `stroke-width` diameter at any dash boundary, even one
 * intended to fall entirely outside the drawn path, because the hand-picked `22` is a few
 * hundredths off the browser's own measured length — a sliver of "dash" peeks out at the
 * polyline's tip and renders as a dot. This is the load-bearing shape (drawn on every
 * checkbox, unlike `.tick-dash`, which only exists for `indeterminate`), matching the
 * developer's report that the dot is "still there at rest" even after 31C's `.tick-dash`-only
 * fix. Fix: `.check polyline` also opts to `stroke-linecap: butt`.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/Checkbox.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('Checkbox (Phase 31D): the tick polyline no longer inherits a round cap', () => {
	it('.check polyline overrides to a butt cap', () => {
		const polyline = rule('.check polyline');
		expect(polyline).toMatch(/stroke-linecap:\s*butt/);
	});

	it('the polyline still hides by dashoffset pushing the dash phase past its own length', () => {
		const polyline = rule('.check polyline');
		const dashLength = polyline.match(/stroke-dasharray:\s*(\d+)/)?.[1];
		const dashOffset = polyline.match(/stroke-dashoffset:\s*(\d+)/)?.[1];
		expect(dashLength).toBeDefined();
		expect(dashOffset).toBeDefined();
		expect(Number(dashOffset)).toBeGreaterThan(Number(dashLength));
	});

	it('.check itself keeps its shared round cap — the box outline path has a closed `Z`, so a round cap there is still correct', () => {
		const check = rule('.check');
		expect(check).toMatch(/stroke-linecap:\s*round/);
	});

	it('the drawn checkmark itself is unaffected: checked state still animates the polyline open', () => {
		const checked = rule('input:checked:not(:indeterminate) + .check polyline');
		expect(checked).toMatch(/stroke-dashoffset:\s*42/);
	});
});
