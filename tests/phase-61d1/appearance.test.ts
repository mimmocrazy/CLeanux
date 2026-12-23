/**
 * Phase 61D.1 — choosing the theme.
 *
 * System follows the desktop (no `data-scheme`), Light forces paper, Dark forces night. The
 * choice survives a restart through `localStorage`, and a storage that throws falls back to
 * System rather than breaking the window.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
	appearance,
	applyAppearance,
	nextAppearance,
	readStoredAppearance,
	schemeFor,
} from '../../src/lib/stores/appearance.svelte';

const NavRail = (await import('../../src/lib/NavRail.svelte')).default;
const root = document.documentElement;

beforeEach(() => {
	localStorage.clear();
	appearance.reload();
});

afterEach(() => {
	vi.restoreAllMocks();
	localStorage.clear();
	root.removeAttribute('data-scheme');
});

describe('the mapping', () => {
	it('maps each choice to a scheme, and System to none', () => {
		expect(schemeFor('system')).toBeNull();
		expect(schemeFor('light')).toBe('paper');
		expect(schemeFor('dark')).toBe('night');
	});

	it('cycles System → Light → Dark → System', () => {
		expect(nextAppearance('system')).toBe('light');
		expect(nextAppearance('light')).toBe('dark');
		expect(nextAppearance('dark')).toBe('system');
	});

	it('puts the scheme on <html>, and System removes it', () => {
		applyAppearance('light');
		expect(root.dataset.scheme).toBe('paper');
		applyAppearance('system');
		expect(root.hasAttribute('data-scheme')).toBe(false);
	});
});

describe('persistence', () => {
	it('remembers a choice and reads it back', () => {
		appearance.set('dark');
		expect(readStoredAppearance()).toBe('dark');
		expect(root.dataset.scheme).toBe('night');
	});

	it('ignores a value it does not know', () => {
		localStorage.setItem('cleanux.appearance', 'sepia');
		expect(readStoredAppearance()).toBe('system');
	});

	it('falls back to System when storage throws', () => {
		vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
			throw new Error('denied');
		});
		expect(readStoredAppearance()).toBe('system');
	});

	it('still applies a choice when storage refuses to save it', () => {
		vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
			throw new Error('denied');
		});
		appearance.set('light');
		expect(root.dataset.scheme).toBe('paper');
	});

	it('is applied before mount, so the first frame is already the right theme', () => {
		const main = readFileSync(join(process.cwd(), 'src/main.ts'), 'utf8');
		const applied = main.indexOf('applyAppearance(readStoredAppearance())');
		expect(applied).toBeGreaterThan(-1);
		expect(applied).toBeLessThan(main.indexOf('mount(App'));
	});
});

describe('the rail switch', () => {
	it('names the current choice and cycles on press', async () => {
		render(NavRail, { tab: 'home', onSelect: () => {} });
		const button = screen.getByRole('button', { name: 'Appearance: System' });
		await fireEvent.click(button);
		expect(screen.getByRole('button', { name: 'Appearance: Light' })).toBeInTheDocument();
		expect(root.dataset.scheme).toBe('paper');
		await fireEvent.click(screen.getByRole('button', { name: 'Appearance: Light' }));
		expect(root.dataset.scheme).toBe('night');
		await fireEvent.click(screen.getByRole('button', { name: 'Appearance: Dark' }));
		expect(root.hasAttribute('data-scheme')).toBe(false);
	});
});
