/**
 * Phase 31D, item 7 — NavRail's background used to match the app shell's own OLED-near-black
 * canvas exactly, rather than sitting one step lighter than it.
 *
 * Phase 31P reverses this on explicit developer instruction: the rail becomes a floating island
 * again, which means it needs to read as a distinct object from the canvas behind it — back to
 * `--color-surface-1`, the shared `.surface` recipe's own material. See the Phase 31P doc
 * comment above `.rail` in `NavRail.svelte` for the full reasoning.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const SOURCE = readFileSync(join(SRC, 'lib/NavRail.svelte'), 'utf8');
const STYLE = SOURCE.slice(SOURCE.indexOf('<style>'));

function rule(selector: string): string {
	const escaped = selector.replace(/[.+*>:[\]()]/g, '\\$&');
	return STYLE.match(new RegExp(`^\\t${escaped}\\s*\\{([^}]*)\\}`, 'm'))?.[1] ?? '';
}

describe('NavRail (Phase 31P): back to the surface scale, not the OLED canvas', () => {
	it('.rail background is --color-surface-1, not the flush --color-canvas', () => {
		const rail = rule('.rail');
		expect(rail).toMatch(/background:\s*var\(--color-surface-1\)/);
		expect(rail).not.toMatch(/background:\s*var\(--color-canvas\)/);
	});

	it('.rail has a full hairline border, not just the single edge it used to meet', () => {
		const rail = rule('.rail');
		expect(rail).toMatch(/border:\s*1px solid var\(--color-hairline\)/);
		expect(rail).not.toMatch(/border-right:/);
	});
});
