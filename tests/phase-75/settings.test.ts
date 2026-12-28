/**
 * Phase 75 — the Settings screen: every answer in sight, applied where you stand.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { invoke } from '@tauri-apps/api/core';
import { readFileSync } from 'node:fs';
import { tick } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import pkg from '../../package.json';
import NavRail from '../../src/lib/NavRail.svelte';
import SettingsView from '../../src/lib/SettingsView.svelte';
import { LANGUAGE_KEY, locale } from '../../src/lib/i18n/index.svelte';
import { SECTIONS, SETTINGS } from '../../src/lib/sections';
import { appearance } from '../../src/lib/stores/appearance.svelte';
import { UI_SCALE_STEPS, uiScale } from '../../src/lib/stores/uiScale.svelte';
import { toasts } from '../../src/lib/toasts.svelte';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

const reset = () => {
	localStorage.clear();
	locale.reload();
	appearance.reload();
	uiScale.adopt(1);
	document.documentElement.removeAttribute('data-scheme');
};
beforeEach(reset);
afterEach(reset);

const choices = (name: string) => within(screen.getByRole('radiogroup', { name }));

describe('the Settings screen', () => {
	it('offers three themes, and the one chosen is on at once', async () => {
		render(SettingsView, { onScaleChange: () => {} });
		await fireEvent.click(choices('Theme').getByText('Dark'));
		expect(document.documentElement.getAttribute('data-scheme')).toBe('night');
		expect(appearance.current).toBe('dark');
	});

	it('changes language where you stand, and names each one in itself', async () => {
		render(SettingsView, { onScaleChange: () => {} });
		await fireEvent.click(choices('Language').getByText('Italiano'));
		expect(localStorage.getItem(LANGUAGE_KEY)).toBe('it');
		expect(choices('Lingua').getByText('English')).toBeInTheDocument();
		expect(choices('Tema').getByText('Scuro')).toBeInTheDocument();
		await fireEvent.click(choices('Lingua').getByText('English'));
		expect(choices('Language').getByText('Italiano')).toBeInTheDocument();
	});

	it('has every size the keyboard has, and hands the choice over to be saved', async () => {
		const onScaleChange = vi.fn();
		render(SettingsView, { onScaleChange });
		const sizes = choices('Interface size');
		for (const step of UI_SCALE_STEPS) expect(sizes.getByText(`${Math.round(step * 100)}%`)).toBeInTheDocument();
		await fireEvent.click(sizes.getByText('125%'));
		expect(onScaleChange).toHaveBeenCalledWith(1.25);
		expect(uiScale.scale).toBe(1.25);
	});

	it('says which version this is', () => {
		render(SettingsView, { onScaleChange: () => {} });
		expect(screen.getByText(pkg.version)).toBeInTheDocument();
	});

	it.each([
		['website', 'cleanux.pages.dev'],
		['repository', 'github.com/mimmocrazy/CLeanux']
	])('opens the %s, at the address it shows', async (link, address) => {
		vi.mocked(invoke).mockResolvedValue(true);
		const error = vi.spyOn(toasts, 'error');
		render(SettingsView, { onScaleChange: () => {} });
		await fireEvent.click(screen.getByRole('button', { name: address }));
		expect(invoke).toHaveBeenLastCalledWith('open_link', { link });
		expect(readFileSync('src-tauri/src/links.rs', 'utf8')).toContain(`"https://${address}"`);
		await tick();
		expect(error).not.toHaveBeenCalled();
	});

	it.each([
		['found no browser', () => Promise.resolve(false)],
		['never answered', () => Promise.reject(new Error('gone'))]
	])('gives the address when the system %s', async (_, answer) => {
		vi.mocked(invoke).mockImplementation(answer);
		const error = vi.spyOn(toasts, 'error').mockImplementation(() => 0 as never);
		render(SettingsView, { onScaleChange: () => {} });
		await fireEvent.click(screen.getByRole('button', { name: 'cleanux.pages.dev' }));
		await vi.waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining('cleanux.pages.dev')));
		error.mockRestore();
	});
});

describe('Settings in the rail', () => {
	it('is one row apart from the sections', async () => {
		const onSelect = vi.fn();
		render(NavRail, { tab: 'home', onSelect });
		expect(SECTIONS.map((section) => section.id)).not.toContain(SETTINGS.id);
		await fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
		expect(onSelect).toHaveBeenCalledWith('settings');
	});

	it('is the gear alone, with its name for the tooltip and the screen reader', () => {
		render(NavRail, { tab: 'home', onSelect: () => {} });
		const gear = screen.getByRole('button', { name: 'Settings' });
		expect(gear.textContent?.trim()).toBe('');
		expect(gear.querySelector('svg')).not.toBeNull();
		expect(gear).toHaveAttribute('title', 'Settings');
	});

	it('is marked as the page shown', () => {
		render(NavRail, { tab: 'settings', onSelect: () => {} });
		expect(document.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
		expect(screen.getByRole('button', { name: 'Settings' })).toHaveAttribute('aria-current', 'page');
	});

	it('changes language with everything else, without being mounted again', async () => {
		render(NavRail, { tab: 'home', onSelect: () => {} });
		locale.set('it');
		await tick();
		for (const name of ['Impostazioni', 'Pulizia', 'Porte', 'Aggiornamenti']) {
			expect(screen.getByRole('button', { name })).toBeInTheDocument();
		}
	});
});
