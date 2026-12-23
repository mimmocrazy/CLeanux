/**
 * Phase 6 — the snap and flatpak cards.
 *
 * Two honesty requirements carried by these two components: snapd refreshes on its own
 * schedule whether or not this app exists, and Flatpak's user installation needs no
 * authentication at all. Both are easy to leave out, and leaving either out would overstate
 * what pressing a button here is for.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import FlatpakUpdatesCard from '../../src/lib/FlatpakUpdatesCard.svelte';
import SnapUpdatesCard from '../../src/lib/SnapUpdatesCard.svelte';
import type { FlatpakUpdate, RefreshSchedule, SnapUpdate } from '../../src/lib/types';

const SNAP: SnapUpdate = {
	name: 'firefox',
	version: '153.0-1',
	revision: '8664',
	size: '270MB',
	publisher: 'mozilla**',
	notes: '-'
};

const SCHEDULE: RefreshSchedule = { timer: '00:00~24:00/4', last: 'today at 09:39', next: 'today at 16:41' };

function mountSnap(updates: SnapUpdate[] | null, overrides: Record<string, unknown> = {}) {
	const props = {
		available: true,
		updates,
		schedule: SCHEDULE,
		loading: false,
		busy: false,
		onRequestRefresh: vi.fn(),
		...overrides
	};
	render(SnapUpdatesCard, props);
	return props;
}

function mountFlatpak(updates: FlatpakUpdate[] | null, overrides: Record<string, unknown> = {}) {
	const props = {
		available: true,
		updates,
		loading: false,
		busy: false,
		onRequestUpdateUser: vi.fn(),
		onRequestUpdateSystem: vi.fn(),
		...overrides
	};
	render(FlatpakUpdatesCard, props);
	return props;
}

describe('SnapUpdatesCard', () => {
	it('says snapd will do this by itself, and when', () => {
		mountSnap([SNAP]);

		expect(screen.getByText(/next at today at 16:41/i)).toBeInTheDocument();
		expect(screen.getByText(/only makes it happen sooner/i)).toBeInTheDocument();
	});

	it('does not invent a schedule when snapd reports none', () => {
		mountSnap([SNAP], { schedule: { timer: null, last: null, next: null } });

		expect(screen.queryByText(/next at/i)).not.toBeInTheDocument();
		expect(screen.getByText(/on a schedule of its own/i)).toBeInTheDocument();
	});

	it('shows snapd’s own size wording rather than re-rounding it', () => {
		mountSnap([SNAP]);

		expect(screen.getByText('270MB')).toBeInTheDocument();
	});

	it('refreshes nothing itself: the parent is asked, with the selected names', async () => {
		const props = mountSnap([SNAP]);

		// Phase 31N added a master Select-All checkbox ahead of the list: index 0 is the master,
		// index 1 is firefox's own row.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		await fireEvent.click(screen.getByRole('button', { name: 'Refresh selected…' }));

		expect(props.onRequestRefresh).toHaveBeenCalledWith(['firefox']);
	});

	it('cannot refresh an empty selection', () => {
		mountSnap([SNAP]);

		// Phase 61D: the verb lives in the selection bar, which is absent at zero.
		expect(screen.queryByRole('button', { name: 'Refresh selected…' })).not.toBeInTheDocument();
	});

	it('distinguishes "not scanned" from "up to date" from "snap not installed"', () => {
		const first = render(SnapUpdatesCard, {
			available: true,
			updates: null,
			schedule: SCHEDULE,
			loading: false,
			busy: false,
			onRequestRefresh: vi.fn()
		});
		expect(screen.getByText(/nothing scanned yet/i)).toBeInTheDocument();
		first.unmount();

		const second = render(SnapUpdatesCard, {
			available: true,
			updates: [],
			schedule: SCHEDULE,
			loading: false,
			busy: false,
			onRequestRefresh: vi.fn()
		});
		expect(screen.getByText(/every snap is up to date/i)).toBeInTheDocument();
		second.unmount();

		mountSnap([], { available: false });
		expect(screen.getByText(/snap is not installed/i)).toBeInTheDocument();
	});
});

describe('FlatpakUpdatesCard', () => {
	const USER: FlatpakUpdate = {
		reference: 'com.obsproject.Studio',
		version: '32.3.0',
		branch: 'stable',
		installation: 'user'
	};
	const SYSTEM: FlatpakUpdate = {
		reference: 'org.gnome.Boxes',
		version: '49.1',
		branch: 'stable',
		installation: 'system'
	};

	it('keeps the two installations apart and says which one needs authentication', () => {
		mountFlatpak([USER, SYSTEM]);

		expect(screen.getByText(/no authentication needed/i)).toBeInTheDocument();
		expect(screen.getByText(/asks you to authenticate/i)).toBeInTheDocument();
	});

	it('offers no button for an installation with nothing to update', () => {
		mountFlatpak([USER]);

		expect(screen.getByRole('button', { name: 'Update yours…' })).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: 'Update system apps…' })).not.toBeInTheDocument();
	});

	it('updates nothing itself: each button asks the parent', async () => {
		const props = mountFlatpak([USER, SYSTEM]);

		await fireEvent.click(screen.getByRole('button', { name: 'Update yours…' }));
		expect(props.onRequestUpdateUser).toHaveBeenCalledTimes(1);
		expect(props.onRequestUpdateSystem).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Update system apps…' }));
		expect(props.onRequestUpdateSystem).toHaveBeenCalledTimes(1);
	});

	it('shows a ref with no version rather than dropping it', () => {
		mountFlatpak([{ ...USER, version: '' }]);

		expect(screen.getByText('com.obsproject.Studio')).toBeInTheDocument();
	});

	it('says flatpak is missing rather than showing an empty list', () => {
		mountFlatpak([], { available: false });

		expect(screen.getByText(/flatpak is not installed/i)).toBeInTheDocument();
	});
});
