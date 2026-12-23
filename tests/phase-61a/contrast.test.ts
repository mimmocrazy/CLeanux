/**
 * Phase 61A — WCAG contrast, computed from the token sheet, in both themes.
 *
 * The pre-61 filled danger button set ink on `#f87171`: 2.47:1, below every WCAG threshold, and
 * nothing caught it because no test computed a ratio. These pairs are the promises the sheet
 * makes. Text pairs need 4.5:1 (AA, normal text); data marks and the focus ring
 * are non-text and need 3:1 (WCAG 1.4.11).
 */
import { describe, expect, it } from 'vitest';
import { contrast, resolveHex, type Theme } from './tokenSheet';

const TEXT: [string, string][] = [
	['--color-ink', '--color-canvas'],
	['--color-ink', '--color-surface-1'],
	['--color-ink', '--color-surface-2'],
	['--color-ink', '--color-surface-3'],
	['--color-ink-muted', '--color-canvas'],
	['--color-ink-muted', '--color-surface-1'],
	['--color-ink-muted', '--color-surface-2'],
	['--color-ink-faint', '--color-canvas'],
	['--color-ink-faint', '--color-surface-1'],
	['--color-ink-faint', '--color-surface-2'],
	['--color-on-primary', '--color-primary'],
	['--color-on-danger', '--color-danger'],
	['--color-scan-accent-ink', '--color-scan-accent'],
	['--color-scan-accent', '--color-surface-1'],
	['--color-danger', '--color-canvas'],
	['--color-danger', '--color-surface-1'],
	['--color-danger', '--color-danger-bg'],
	['--color-safe-text', '--color-canvas'],
	['--color-safe-text', '--color-safe-bg'],
	['--color-check-text', '--color-canvas'],
	['--color-check-text', '--color-check-bg'],
	['--color-warning', '--color-canvas'],
	['--color-info', '--color-canvas'],
	['--color-info', '--color-info-bg'],
];

const NON_TEXT: [string, string][] = [
	['--color-focus', '--color-canvas'],
	['--color-focus', '--color-surface-1'],
	...['open', 'active', 'transient', 'stream', 'datagram'].map((s): [string, string] => [`--state-${s}`, '--color-canvas']),
	...['cpu', 'memory', 'network', 'disk', 'updates', 'cleanup'].map((m): [string, string] => [`--metric-${m}`, '--color-canvas']),
	['--load-critical', '--color-canvas'],
];

const THEMES: Theme[] = ['night', 'paper'];

describe.each(THEMES)('%s theme', (theme) => {
	it.each(TEXT)('text %s on %s reaches 4.5:1', (fg, bg) => {
		const ratio = contrast(resolveHex(fg, theme), resolveHex(bg, theme));
		expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
	});

	it.each(NON_TEXT)('mark %s on %s reaches 3:1', (fg, bg) => {
		const ratio = contrast(resolveHex(fg, theme), resolveHex(bg, theme));
		expect(ratio, `${fg} on ${bg} = ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3);
	});

	it('the three ink tiers are three distinct steps, brightest first', () => {
		const bg = resolveHex('--color-canvas', theme);
		const [ink, muted, faint] = ['--color-ink', '--color-ink-muted', '--color-ink-faint'].map((t) => contrast(resolveHex(t, theme), bg));
		expect(ink).toBeGreaterThan(muted);
		expect(muted).toBeGreaterThan(faint);
	});

	it('the surfaces step away from the canvas in one direction', () => {
		const canvas = resolveHex('--color-canvas', theme);
		const steps = ['--color-surface-2', '--color-surface-3'].map((t) => contrast(resolveHex(t, theme), canvas));
		expect(steps[1]).toBeGreaterThan(steps[0]);
		expect(steps[0]).toBeGreaterThan(1);
	});
});

describe('the regression this test exists for', () => {
	it.each(THEMES)('%s: the filled danger button text is not ink', (theme) => {
		expect(resolveHex('--color-on-danger', theme)).not.toBe(resolveHex('--color-ink', theme));
	});
});
