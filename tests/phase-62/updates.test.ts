import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { beforeEach, expect, it, vi } from 'vitest';
import { resetScanStores, updatesAvailability, updatesScan } from '../../src/lib/stores/scans.svelte';
import UpdatesView from '../../src/lib/UpdatesView.svelte';
import { updateReport, upgrade } from '../phase-61c/fixtures';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke }));

const plan = {
	parsed: true, install: ['editor'], remove: [], phased: [], held_back: [],
	upgraded: 1, newly_installed: 0, to_remove: 0, not_upgraded: 0
};

beforeEach(() => {
	invoke.mockReset();
	resetScanStores();
	updatesAvailability.record(true);
	updatesScan.set(updateReport({ apt: [upgrade('editor')] }));
});

it.each([
	['missing', null],
	['unreadable', { ...plan, parsed: false }],
	['empty', { ...plan, install: [], upgraded: 0 }],
	['incomplete', { ...plan, upgraded: 2 }],
	['removal in summary only', { ...plan, to_remove: 1 }],
	['named removal', { ...plan, remove: ['libeditor'] }]
] as const)('blocks APT confirmation for this preview case — %s', async (_, result) => {
	invoke.mockResolvedValue(result);
	render(UpdatesView);
	await fireEvent.click(screen.getByRole('button', { name: 'Upgrade all ready…' }));
	const dialog = within(await screen.findByRole('dialog'));
	const apply = dialog.getByRole('button', { name: 'Upgrade' });
	expect(apply).toBeDisabled();
	await fireEvent.click(apply);
	await fireEvent.click(dialog.getByRole('button', { name: 'Cancel' }));
	expect(invoke.mock.calls).toEqual([['preview_upgrade', { names: [] }]]);
});

it('does not infer automatic updates or index age from APT on an Arch machine', () => {
	updatesScan.set(updateReport({
		apt_available: false, snap_available: false, flatpak_available: false,
		pacman_available: true, pacman: []
	}));
	render(UpdatesView, { activeTab: 'pacman' });
	expect(screen.queryByText(/Automatic security updates/i)).toBeNull();
	expect(screen.queryByText(/Package index:/i)).toBeNull();
});

it('asks for one preview and ignores the result if the report changed while waiting', async () => {
	let finish!: (value: typeof plan) => void;
	invoke.mockReturnValue(new Promise<typeof plan>((resolve) => { finish = resolve; }));
	render(UpdatesView);
	const all = screen.getByRole('button', { name: 'Upgrade all ready…' });
	await fireEvent.click(all);
	await fireEvent.click(all);
	expect(invoke).toHaveBeenCalledTimes(1);
	updatesScan.set(updateReport({ apt: [upgrade('other')] }));
	finish(plan);
	await screen.findByText('other');
	expect(screen.queryByRole('dialog')).toBeNull();
});
