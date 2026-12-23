/**
 * Phase 29 — `Loader.svelte`, the replacement for the blank screen the Applications tab showed
 * before its first `list_applications` round trip resolved.
 *
 * Phase 64 gave it the wordmark of the loading screen: the app's name, with coloured waves in its
 * letters. The label still carries what is really happening, to assistive technology.
 */
import { render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import Loader from '../../src/lib/Loader.svelte';

const SOURCE = readFileSync(join(process.cwd(), 'src/lib/Loader.svelte'), 'utf8');
const STYLE = SOURCE.match(/<style>([\s\S]*)<\/style>/)?.[1] ?? '';

describe('Loader: a truthful placeholder, not a splash screen', () => {
	it('exposes role="status" with the label as its accessible name', () => {
		render(Loader, { props: { label: 'Reading your applications' } });
		expect(screen.getByRole('status', { name: 'Reading your applications' })).toBeInTheDocument();
	});

	it('defaults to a label that names no specific claim about cleaning', () => {
		render(Loader);
		expect(screen.getByRole('status').getAttribute('aria-label')?.toLowerCase()).not.toContain('clean');
	});

	it('claims no work in progress anywhere on screen', () => {
		expect(SOURCE.toLowerCase()).not.toContain('cleaning');
		const { container } = render(Loader);
		expect(container.textContent?.trim()).toBe('');
	});

	it('hides the drawing from assistive technology', () => {
		const { container } = render(Loader);
		expect(container.querySelector('.loader-word')?.getAttribute('aria-hidden')).toBe('true');
	});

	it('does not reach for --color-signature-glow — that token is reserved for the onboarding brand moment', () => {
		expect(SOURCE).not.toContain('--color-signature-glow');
	});

	it('stands still under reduced motion', () => {
		const reduced = STYLE.slice(STYLE.indexOf('@media (prefers-reduced-motion: reduce)'));
		expect(reduced).toMatch(/\.wave\s*\{\s*animation:\s*none;/);
	});
});
