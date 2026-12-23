/**
 * Phase 5 — one systemd scope's units.
 *
 * The card's job is to be honest about three things a switch alone would misrepresent: a
 * unit that cannot be changed, a unit something else still triggers, and a measurement that
 * is not a verdict.
 *
 * Phase 31U moved these explanations off the row as `<p class="note">` paragraphs and onto the
 * relevant badge's native tooltip (`title` attribute), to keep a list of a few hundred mostly-
 * static units scannable. The assertions below query those tooltips via `getByTitle` rather than
 * `getByText`.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import UnitsList from '../../src/lib/UnitsList.svelte';
import type { Unit } from '../../src/lib/types';

function unit(overrides: Partial<Unit> = {}): Unit {
	return {
		id: 'cups.service',
		description: 'CUPS Scheduler',
		scope: 'system',
		state: 'enabled',
		active: false,
		fragment_path: '/usr/lib/systemd/system/cups.service',
		activation_ms: 412,
		triggered_by: [],
		required_by: [],
		protected: false,
		...overrides
	};
}

function renderCard(units: Unit[], onRequestChange = vi.fn(), extra: { search?: string; showUnchangeable?: boolean } = {}) {
	const view = render(UnitsList, {
		title: 'At boot',
		subtitle: 'systemd system units.',
		units,
		needsAuthentication: true,
		onRequestChange,
		...extra
	});
	return Object.assign(onRequestChange, { rerender: view.rerender });
}

describe('UnitsList', () => {
	it('offers a switch for a changeable unit and asks the parent rather than acting', async () => {
		const onRequestChange = renderCard([unit()]);

		await fireEvent.click(screen.getByRole('button', { name: 'Disable cups.service…' }));

		expect(onRequestChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'cups.service' }),
			false
		);
	});

	it('offers no switch for a protected unit, and says why in its badge tooltip', () => {
		renderCard([unit({ id: 'dbus.service', description: 'D-Bus', protected: true })]);

		expect(screen.queryByRole('button', { name: /^Disable/ })).not.toBeInTheDocument();
		expect(screen.getByText('system protected')).toBeInTheDocument();
		expect(screen.getByTitle(/will not change this one from a list/i)).toBeInTheDocument();
	});

	it('explains a static unit instead of silently omitting the button', () => {
		renderCard([unit({ id: 'dbus.socket', state: 'static', active: true })]);

		expect(screen.queryByRole('button', { name: /^Disable/ })).not.toBeInTheDocument();
		expect(screen.getByTitle(/no \[Install\] section/i)).toBeInTheDocument();
	});

	it('reports a state it does not model verbatim rather than guessing', () => {
		renderCard([unit({ id: 'odd.service', state: { other: 'transient' }, active: true })]);

		expect(screen.getByText('transient')).toBeInTheDocument();
		expect(screen.getByTitle(/does not know how to change safely/i)).toBeInTheDocument();
	});

	it('warns that a triggered unit will still start on demand', () => {
		renderCard([unit({ triggered_by: ['cups.socket'] })]);

		expect(screen.getByText('on demand')).toBeInTheDocument();
		expect(screen.getByTitle(/cups\.socket.*will not necessarily keep it from running/i)).toBeInTheDocument();
	});

	it('names what would break when something requires the unit', () => {
		renderCard([unit({ required_by: ['printing.target'] })]);

		expect(screen.getByText('required')).toBeInTheDocument();
		expect(screen.getByTitle(/Required by printing\.target/)).toBeInTheDocument();
	});

	it('shows an unmeasured activation time as a blank, never as zero', () => {
		renderCard([unit({ activation_ms: null })]);

		expect(screen.getByText('—')).toBeInTheDocument();
		expect(screen.queryByText('0 ms')).not.toBeInTheDocument();
	});

	// Phase 61C: what the measurement is and is not became the page's footnote (StartupView) —
	// asserted in tests/phase-61c/Startup.test.ts. The row still shows the figure and no verdict.
	it('shows the measurement, and badges no impact', () => {
		renderCard([unit()]);

		expect(screen.getByText('412 ms')).toBeInTheDocument();
		expect(screen.queryByText(/impact/i)).not.toBeInTheDocument();
	});

	// Phase 19C made this filter a `Switch`; Phase 61C moved it, with the search, into the page
	// header, so the list takes both as props. What it hides, and that nothing is dropped, is
	// unchanged — the hidden count it labels itself with is `hiddenUnitCount`, in phase-61c.
	it('hides unchangeable units until the header says to show them, rather than dropping them', async () => {
		const view = renderCard([unit(), unit({ id: 'other.service', state: 'static' })]);

		expect(screen.queryByText('other.service')).not.toBeInTheDocument();

		await view.rerender({ showUnchangeable: true });

		expect(screen.getByText('other.service')).toBeInTheDocument();
	});

	it('filters by name and by description', () => {
		renderCard([unit(), unit({ id: 'ssh.service', description: 'OpenBSD Secure Shell' })], vi.fn(), { search: 'secure shell' });

		expect(screen.getByText('ssh.service')).toBeInTheDocument();
		expect(screen.queryByText('cups.service')).not.toBeInTheDocument();
	});

	it('states that changing a system unit needs authentication', () => {
		renderCard([unit()]);

		expect(screen.getByText(/asks you to authenticate/i)).toBeInTheDocument();
	});
});
