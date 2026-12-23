/**
 * Phase 67 — a tick lives as long as its row.
 *
 * On Fedora, upgrading one chosen package worked and the package left the list, but the bar
 * under it went on saying "1 package selected". Every list that is read again after an action
 * has the same shape, so every one of them is held to the same three promises here.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import type { Component } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import AptUpdatesCard from '../../src/lib/AptUpdatesCard.svelte';
import DnfUpdatesCard from '../../src/lib/DnfUpdatesCard.svelte';
import DpkgView from '../../src/lib/DpkgView.svelte';
import SnapRevisionsList from '../../src/lib/SnapRevisionsList.svelte';
import SnapUpdatesCard from '../../src/lib/SnapUpdatesCard.svelte';

const upgrade = (name: string) => ({
	name,
	architecture: 'x86_64',
	from_version: '1.0',
	to_version: '1.1',
	origin: 'updates',
	security: false,
	status: 'ready'
});

const updates = {
	available: true,
	loading: false,
	busy: false,
	onRequestUpgradeAll: vi.fn(),
	onRequestUpgradeSelected: vi.fn()
};

const lists: {
	name: string;
	view: unknown;
	/** The props that show these rows. */
	showing: (names: string[] | null) => Record<string, unknown>;
	/** The label of the button that acts on the ticked rows, and what it then hands over. */
	verb: RegExp;
	asked: (props: Record<string, unknown>) => string[];
}[] = [
	{
		name: 'apt updates',
		view: AptUpdatesCard,
		showing: (names) => ({ ...updates, upgrades: names?.map(upgrade) ?? null }),
		verb: /^Upgrade selected/,
		asked: (props) => vi.mocked(props.onRequestUpgradeSelected as () => void).mock.lastCall![0 as never]
	},
	{
		name: 'dnf updates',
		view: DnfUpdatesCard,
		showing: (names) => ({ ...updates, upgrades: names?.map(upgrade) ?? null }),
		verb: /^Upgrade selected/,
		asked: (props) => vi.mocked(props.onRequestUpgradeSelected as () => void).mock.lastCall![0 as never]
	},
	{
		name: 'snap updates',
		view: SnapUpdatesCard,
		showing: (names) => ({
			available: true,
			loading: false,
			busy: false,
			schedule: { timer: null, last: null, next: null },
			updates:
				names?.map((name) => ({
					name,
					version: '2',
					revision: '20',
					size: '10MB',
					publisher: 'someone',
					notes: '-'
				})) ?? null,
			onRequestRefresh: updates.onRequestUpgradeSelected
		}),
		verb: /^Refresh selected/,
		asked: (props) => vi.mocked(props.onRequestRefresh as () => void).mock.lastCall![0 as never]
	},
	{
		name: 'leftover package settings',
		view: DpkgView,
		showing: (names) => ({
			loading: false,
			onScan: vi.fn(),
			onRequestPurge: updates.onRequestUpgradeSelected,
			packages:
				names?.map((name) => ({
					name,
					architecture: 'amd64',
					selector: name,
					version: '1',
					summary: 'a package',
					conffiles: [],
					info_files: [],
					bytes_on_disk: 10
				})) ?? null
		}),
		verb: /^Purge/,
		asked: (props) =>
			(vi.mocked(props.onRequestPurge as () => void).mock.lastCall![0 as never] as { selector: string }[]).map(
				(p) => p.selector
			)
	},
	{
		name: 'old snap revisions',
		view: SnapRevisionsList,
		showing: (names) => ({
			available: true,
			totalBytes: 10,
			loading: false,
			onScan: vi.fn(),
			onRequestRemove: updates.onRequestUpgradeSelected,
			revisions:
				names?.map((name) => ({
					name,
					revision: '1',
					selector: name,
					version: '1',
					channel: 'stable',
					size_bytes: 10,
					is_active: false
				})) ?? null
		}),
		verb: /^Remove…/,
		asked: (props) =>
			(vi.mocked(props.onRequestRemove as () => void).mock.lastCall![0 as never] as { selector: string }[]).map(
				(r) => r.selector
			)
	}
];

/** The tick box of the row that names `name`. */
function tickOf(name: string): HTMLInputElement {
	const box = (screen.getAllByRole('checkbox') as HTMLInputElement[]).find((input) =>
		(input.closest('li')?.textContent ?? '').includes(name)
	);
	if (!box) throw new Error(`no row for ${name}`);
	return box;
}

describe.each(lists)('$name', ({ view, showing, verb, asked }) => {
	const show = (names: string[] | null) =>
		render(view as Component<Record<string, unknown>>, showing(names));

	it('puts the bar away once the ticked row has left the list', async () => {
		const { rerender } = show(['c-ares', 'zlib']);
		await fireEvent.click(tickOf('c-ares'));
		expect(screen.getByRole('button', { name: verb })).toBeInTheDocument();

		await rerender(showing(['zlib']));
		expect(screen.queryByRole('button', { name: verb })).toBeNull();
		expect(screen.queryByText(/\b1\b.*selected/)).toBeNull();
	});

	it('acts only on rows that are still there, and keeps their ticks', async () => {
		const { rerender } = show(['c-ares', 'zlib']);
		await fireEvent.click(tickOf('c-ares'));
		await fireEvent.click(tickOf('zlib'));

		const props = showing(['zlib', 'nano']);
		await rerender(props);
		expect(tickOf('zlib').checked).toBe(true);
		await fireEvent.click(screen.getByRole('button', { name: verb }));
		expect(asked(props)).toEqual(['zlib']);
	});

	it('does not come back ticked when it returns with another version', async () => {
		const { rerender } = show(['c-ares', 'zlib']);
		await fireEvent.click(tickOf('c-ares'));
		await rerender(showing(['zlib']));
		await rerender(showing(['c-ares', 'zlib']));
		expect(tickOf('c-ares').checked).toBe(false);
	});

	it('keeps the ticks while the list has no answer yet', async () => {
		const { rerender } = show(['c-ares', 'zlib']);
		await fireEvent.click(tickOf('c-ares'));
		await rerender(showing(null));
		await rerender(showing(['c-ares', 'zlib']));
		expect(tickOf('c-ares').checked).toBe(true);
	});
});
