/**
 * Phase 30 — Task 1a: a deeper, OLED-dark read.
 *
 * The four neutral tokens the whole dark theme is built from — canvas, the two surface steps,
 * and the hairline that separates them — moved toward near-black. jsdom cannot render a colour,
 * so what is checkable here is the two things the request actually asked for: the values
 * themselves, and that the *step* between them survived the move rather than being compressed
 * into one flat black. `DESIGN.md` is the project's binding source of truth for the palette
 * (`CLAUDE.md`), so it has to agree with `app.css` exactly, not just be in the same neighbourhood.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const APP_CSS = readFileSync(join(process.cwd(), 'src/app.css'), 'utf8');
const DESIGN_MD = readFileSync(join(process.cwd(), 'DESIGN.md'), 'utf8');

/** The hex value of a `:root`-level custom property, from its first (dark-mode) declaration. */
function darkToken(name: string): string {
	const match = APP_CSS.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`));
	if (!match) throw new Error(`no declaration found for --${name}`);
	return match[1];
}

function luminance(hex: string): number {
	// Not perceptual — just sum of channels, enough to order these four swatches by how dark
	// they read, which is all "deeper" needs to mean here.
	const n = Number.parseInt(hex.slice(1), 16);
	return ((n >> 16) & 0xff) + ((n >> 8) & 0xff) + (n & 0xff);
}

describe('the four neutral tokens moved to an OLED-dark near-black', () => {
	it('darkened canvas below the Phase 16C value, and stayed off pure black', () => {
		const canvas = darkToken('color-canvas');
		expect(luminance(canvas)).toBeLessThan(luminance('#15161A'));
		expect(canvas).not.toBe('#000000');
	});

	it('darkened surface-1 (NavRail\'s own background) below its Phase 16C value', () => {
		expect(luminance(darkToken('color-surface-1'))).toBeLessThan(luminance('#1C1D22'));
	});

	it('darkened surface-2 below its Phase 16C value', () => {
		expect(luminance(darkToken('color-surface-2'))).toBeLessThan(luminance('#23242B'));
	});

	it('darkened the hairline below its Phase 16C value', () => {
		expect(luminance(darkToken('color-hairline'))).toBeLessThan(luminance('#2E2F37'));
	});

	it('keeps every step strictly darker than the one above it — a gradient of depth, not one flat black', () => {
		const steps = ['color-canvas', 'color-surface-1', 'color-surface-2', 'color-hairline'].map(
			(name) => luminance(darkToken(name))
		);
		for (let i = 1; i < steps.length; i++) {
			expect(steps[i]).toBeGreaterThan(steps[i - 1]);
		}
	});
});

describe('DESIGN.md — the binding source of truth — was kept in lockstep', () => {
	it.each(['color-canvas', 'color-surface-1', 'color-surface-2', 'color-hairline'])(
		'%s matches between app.css and DESIGN.md',
		(name) => {
			const fromCss = darkToken(name);
			expect(DESIGN_MD).toContain(fromCss);
		}
	);
});
