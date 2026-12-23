/**
 * Phase 31C, item 1 — the checkbox's "white dot".
 *
 * Diagnosis: `.tick-dash` hides itself by setting `stroke-dashoffset` equal to its own
 * `stroke-dasharray` (visible dash length exactly zero). `.check` gives every shape
 * `stroke-linecap: round` for the box outline and the tick polyline's own sake, but a round cap
 * on a dash of zero visible length still paints a small rounded dot at the seam in every engine
 * checked — the classic dasharray/dashoffset round-linecap artifact, present on every checkbox
 * instance regardless of `indeterminate`, matching the developer's report of a dot that "appears
 * graphically" with no state tied to it. Fix: `.tick-dash` opts back to `stroke-linecap: butt`,
 * which paints nothing at zero length; the visible dash itself is unaffected, since a flat-ended
 * line reads the same as a round-ended one at this stroke width once it actually draws.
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

describe('Checkbox: no phantom dot at the indeterminate dash\'s hidden seam', () => {
	it('.check gives the box/tick shapes a round cap, same as the reference', () => {
		const check = rule('.check');
		expect(check).toMatch(/stroke-linecap:\s*round/);
	});

	it('.tick-dash overrides to a butt cap, so its zero-length hidden state paints nothing', () => {
		const dash = rule('.tick-dash');
		expect(dash).toMatch(/stroke-linecap:\s*butt/);
	});

	it('the dash still hides by exact offset, unaffected by the cap change', () => {
		const dash = rule('.tick-dash');
		const dashLength = dash.match(/stroke-dasharray:\s*(\d+)/)?.[1];
		const dashOffset = dash.match(/stroke-dashoffset:\s*(\d+)/)?.[1];
		expect(dashLength).toBeDefined();
		expect(dashOffset).toBe(dashLength);
	});
});
