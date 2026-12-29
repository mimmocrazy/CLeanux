/**
 * Phase 63 — an uninstall shows everything it will remove, and sends back exactly that list.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetScanStores } from '../../src/lib/stores/scans.svelte';
import type { InstalledApp, RemovalPlan } from '../../src/lib/types';

const invoke = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const InstalledView = (await import('../../src/lib/InstalledView.svelte')).default;

function app(overrides: Partial<InstalledApp> = {}): InstalledApp {
	return {
		id: 'apt:gnome-control-center',
		name: 'Settings',
		source: 'apt',
		identifier: 'gnome-control-center',
		architecture: 'amd64',
		version: '1:50.3',
		size_bytes: 9_000_000,
		icon_data_uri: null,
		installation: null,
		manually_installed: true,
		shares_package_with: [],
		...overrides
	};
}

const YELP = app({ id: 'apt:yelp', name: 'Help', identifier: 'yelp' });

/** Answers `preview_uninstall` with whatever `preview` returns for that package. */
function answer(apps: InstalledApp[], preview: (selector: string) => Promise<RemovalPlan>) {
	invoke.mockImplementation((command: string, args?: { selector: string }) => {
		if (command === 'package_managers_available')
			return Promise.resolve({ flatpak: true, snap: true, dnf: true, pacman: true, dpkg: true });
		if (command === 'scan_installed_apps') return Promise.resolve(apps);
		if (command === 'unread_app_sources') return Promise.resolve([]);
		if (command === 'preview_uninstall') return preview(args!.selector);
		return Promise.resolve('Uninstalled');
	});
}

const plan = (packages: string[], blocked: string | null = null): RemovalPlan => ({ packages, blocked });
const sent = () => invoke.mock.calls.filter(([command]) => /^uninstall_/.test(command));
const verb = () => within(screen.getByRole('dialog')).getByRole('button', { name: /^Uninstall/ });

async function open(name: string) {
	await fireEvent.click(await screen.findByRole('button', { name: `Uninstall ${name}…` }));
	return screen.getByRole('dialog');
}

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
});

describe('the full list, before anything is confirmed', () => {
	it('names every other package, counts them on the button, and sends back the same list', async () => {
		const packages = ['gdm3', 'gnome-shell', 'gnome-control-center'];
		answer([app()], () => Promise.resolve(plan(packages)));
		render(InstalledView);

		const dialog = await open('Settings');
		const list = await within(dialog).findByRole('list', { name: 'Packages removed with it' });
		expect(within(list).getAllByRole('listitem').map((row) => row.textContent)).toEqual(['gdm3', 'gnome-shell']);
		expect(invoke).toHaveBeenCalledWith('preview_uninstall', { source: 'apt', selector: 'gnome-control-center' });

		expect(verb()).toHaveTextContent('Uninstall 3 packages');
		await fireEvent.click(verb());
		await waitFor(() =>
			expect(sent()).toEqual([['uninstall_apt_package', { selector: 'gnome-control-center', confirmedRemovals: packages }]])
		);
	});

	it('does not count the application itself as something that goes with it', async () => {
		const rpm = app({ id: 'dnf:python', source: 'dnf', identifier: 'python3.14', architecture: null });
		answer([rpm], () => Promise.resolve(plan(['python3.14.x86_64'])));
		render(InstalledView);

		await open('Settings');
		await waitFor(() => expect(verb()).toBeEnabled());
		expect(verb().textContent?.trim()).toBe('Uninstall');
		expect(screen.queryByRole('list', { name: 'Packages removed with it' })).not.toBeInTheDocument();
	});

	it.each(['snap', 'flatpak', 'pacman'] as const)('asks nothing for %s, which takes nothing else along', async (source) => {
		answer([app({ source, installation: source === 'flatpak' ? 'user' : null })], () => Promise.reject('not expected'));
		render(InstalledView);

		await open('Settings');
		expect(verb()).toBeEnabled();
		expect(invoke.mock.calls.map(([command]) => command)).not.toContain('preview_uninstall');
	});
});

describe('nothing is sent without that list', () => {
	it.each<[string, () => Promise<RemovalPlan>, RegExp]>([
		['while it is being worked out', () => new Promise(() => {}), /Checking what else would be removed/],
		['when it could not be worked out', () => Promise.reject('apt-get failed: held packages'), /held packages/],
		['when CLeanux refuses the plan', () => Promise.resolve(plan(['yelp', 'bash'], 'It would also remove bash.')), /will not uninstall this.*It would also remove bash\./s]
	])('%s', async (_when, preview, message) => {
		answer([YELP], preview);
		render(InstalledView);

		const dialog = await open('Help');
		await waitFor(() => expect(dialog).toHaveTextContent(message));
		expect(verb()).toBeDisabled();
		// Past the disabled state, straight to the handler: it must hold on its own.
		await fireEvent.click(verb());
		expect(sent()).toEqual([]);
	});

	it('ignores a late answer for an application whose dialog was closed', async () => {
		const answers = new Map<string, (value: RemovalPlan) => void>();
		answer([app(), YELP], (selector) => new Promise((resolve) => answers.set(selector, resolve)));
		render(InstalledView);

		await fireEvent.click(within(await open('Settings')).getByRole('button', { name: 'Cancel' }));
		await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
		await open('Help');
		answers.get('gnome-control-center')!(plan(['gdm3', 'gnome-control-center']));
		await Promise.resolve();

		expect(verb()).toBeDisabled();
		expect(screen.queryByText('gdm3')).not.toBeInTheDocument();

		answers.get('yelp')!(plan(['yelp']));
		await waitFor(() => expect(verb()).toBeEnabled());
	});
});
