/**
 * Phase 24F — the Applications table's row hover, and the token architecture that keeps it from
 * reopening the guarded NavRail-only rule.
 *
 * `tests/phase-17c/accent-cascade-audit.test.ts` guards `--color-section-theme` against a tab's
 * colour bleeding into its own content. Phase 24F met that with an independent
 * `--metric-applications-tint`; Phase 61C replaced the tint with the Running mockup's neutral
 * ink wash, the same hover every ruled list in the Spec Sheet grammar uses. What survives here
 * is the half that was always the point: the hover is a quiet wash, and it never reads the
 * section colour.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/ProcessList.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('the row hover wash', () => {
	it('is a low-weight ink wash, not a surface step or a hue', () => {
		const hover = rule('tbody tr:hover td,\n\ttbody tr.hot td,\n\ttbody tr.menu-open td');
		expect(hover).toContain('var(--color-row-wash)');
		// Phase 64 named the wash, so every list in the app answers the pointer the same way.
		const css = readFileSync(join(SRC, 'app.css'), 'utf8');
		expect(css).toMatch(/--color-row-wash:\s*color-mix\(in srgb, var\(--color-ink\) \d%, transparent\)/);
	});
});

describe('the hover stays independent of the guarded NavRail-only variable', () => {
	it('never references --color-section-theme anywhere in this file', () => {
		expect(SOURCE).not.toContain('--color-section-theme');
	});
});
