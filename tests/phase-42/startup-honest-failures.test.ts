/**
 * Phase 42 (round 2) — the Startup tab's UI half of the honest-failure fix.
 *
 * `startup_honest_failures.rs` proves `StartupReport` keeps a failed source distinguishable
 * from a genuinely empty one. This file proves the two cards that read those fields actually
 * show the difference: an empty list with an error renders "scan failed", not "nothing here" —
 * and an empty list with no error still renders the plain, honest "nothing here" it always did.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import AutostartList from '../../src/lib/AutostartList.svelte';
import UnitsList from '../../src/lib/UnitsList.svelte';
import type { AutostartEntry, Unit } from '../../src/lib/types';

function renderAutostart(entries: AutostartEntry[], error: string | null = null) {
	render(AutostartList, {
		entries,
		error,
		desktop: 'GNOME',
		onRequestChange: vi.fn()
	});
}

function renderUnits(units: Unit[], error: string | null = null) {
	render(UnitsList, {
		title: 'Services at boot',
		subtitle: 'systemd system units.',
		units,
		error,
		needsAuthentication: true,
		onRequestChange: vi.fn()
	});
}

describe('AutostartList — honest failure', () => {
	it('shows a scan-failed state, not "nothing here", when autostart_error is set', () => {
		renderAutostart([], 'permission denied reading ~/.config/autostart');

		expect(screen.getByText('The login items scan failed')).toBeInTheDocument();
		expect(
			screen.getByText('permission denied reading ~/.config/autostart')
		).toBeInTheDocument();
		expect(screen.queryByText(/Nothing runs at login/i)).not.toBeInTheDocument();
	});

	it('still says nothing runs at login when the list is genuinely empty', () => {
		renderAutostart([], null);

		expect(screen.getByText(/Nothing runs at login/i)).toBeInTheDocument();
		expect(screen.queryByText('The login items scan failed')).not.toBeInTheDocument();
	});

	it('does not let a stale error hide entries the scan actually found', () => {
		renderAutostart(
			[
				{
					id: 'nextcloud.desktop',
					name: 'Nextcloud',
					exec: '/usr/bin/nextcloud --background',
					icon: null,
					icon_data_uri: null,
					source: 'system',
					hidden: false,
					no_display: false,
					only_show_in: [],
					not_show_in: []
				}
			],
			'ignored because entries is non-empty'
		);

		expect(screen.getByText('Nextcloud')).toBeInTheDocument();
		expect(screen.queryByText('The login items scan failed')).not.toBeInTheDocument();
	});
});

describe('UnitsList — honest failure', () => {
	it('shows a scan-failed state, not the filter UI, when its scan error is set', () => {
		renderUnits([], 'systemctl list-unit-files: connection refused');

		expect(screen.getByText('The unit scan failed')).toBeInTheDocument();
		expect(
			screen.getByText('systemctl list-unit-files: connection refused')
		).toBeInTheDocument();
		expect(screen.queryByText('Nothing matches.')).not.toBeInTheDocument();
		expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
	});

	it('still shows the ordinary empty-filter UI when there is no error', () => {
		renderUnits([], null);

		// Phase 61C: the search box moved to the page header; the empty answer stays the list's.
		expect(screen.getByText('Nothing matches.')).toBeInTheDocument();
		expect(screen.queryByText('The unit scan failed')).not.toBeInTheDocument();
	});

	it('does not let a stale error hide units the scan actually found', () => {
		renderUnits(
			[
				{
					id: 'cups.service',
					description: 'CUPS Scheduler',
					scope: 'system',
					state: 'enabled',
					active: false,
					fragment_path: '/usr/lib/systemd/system/cups.service',
					activation_ms: 412,
					triggered_by: [],
					required_by: [],
					protected: false
				}
			],
			'ignored because units is non-empty'
		);

		expect(screen.getByText('cups.service')).toBeInTheDocument();
		expect(screen.queryByText('The unit scan failed')).not.toBeInTheDocument();
	});
});
