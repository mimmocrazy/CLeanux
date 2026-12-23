/**
 * Phase 31U — `UnitsList` de-cluttering.
 *
 * Every static unit used to repeat a two-line paragraph explaining why it has no switch, plus
 * separate paragraphs for `triggered_by`/`required_by` — a wall of text once a desktop's few
 * hundred mostly-static units are shown. That prose now lives in the `title` tooltip of a
 * compact badge instead: the state badge for why a unit cannot be toggled, a dedicated
 * "system protected" badge for protected units, and "on demand"/"required" badges for the
 * trigger/dependency facts. No `<p class="note">` survives on the row.
 *
 * Phase 61C: one pill per row — the state (or enabled/disabled for a login item). The facts that
 * qualify it are quiet `.qualifier` words now, and each still carries its reason as a tooltip.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';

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

function renderCard(units: Unit[]) {
	return render(UnitsList, {
		title: 'Services at boot',
		subtitle: 'systemd system units.',
		units,
		needsAuthentication: true,
		onRequestChange: () => {}
	});
}

describe('UnitsList — badge tooltips replace note paragraphs', () => {
	it('renders no <p class="note"> anywhere on the row', () => {
		const { container } = renderCard([
			unit({ id: 'protected.service', protected: true }),
			unit({ id: 'static.service', state: 'static', active: true }),
			unit({ id: 'triggered.service', triggered_by: ['cups.socket'] }),
			unit({ id: 'required.service', required_by: ['printing.target'] })
		]);

		expect(container.querySelector('p.note')).toBeNull();
	});

	it('a static unit carries its explanation on the state badge tooltip', () => {
		renderCard([unit({ id: 'dbus.socket', state: 'static', active: true })]);

		const badge = screen.getByText('static').closest('.badge');
		expect(badge).toHaveAttribute('title', expect.stringMatching(/no \[Install\] section/i));
	});

	it('a masked unit carries its explanation on the state badge tooltip', () => {
		renderCard([unit({ id: 'masked.service', state: 'masked', active: true })]);

		const badge = screen.getByText('masked').closest('.badge');
		expect(badge).toHaveAttribute(
			'title',
			expect.stringMatching(/refuses to start it by any route/i)
		);
	});

	it('a changeable unit carries no title on its state badge', () => {
		renderCard([unit()]);

		const badge = screen.getByText('enabled').closest('.badge');
		expect(badge).not.toHaveAttribute('title');
	});

	it('a protected unit gets its own compact badge with the protection reason', () => {
		renderCard([unit({ id: 'dbus.service', protected: true })]);

		const badge = screen.getByText('system protected').closest('.qualifier');
		expect(badge).toHaveAttribute(
			'title',
			expect.stringMatching(/needs it to boot, log in or reach the network/i)
		);
	});

	it('a triggered unit gets an "on demand" badge naming the trigger', () => {
		renderCard([unit({ triggered_by: ['cups.socket'] })]);

		const badge = screen.getByText('on demand').closest('.qualifier');
		expect(badge).toHaveAttribute(
			'title',
			expect.stringMatching(/cups\.socket.*will not necessarily keep it from running/i)
		);
	});

	it('a required unit gets a "required" badge naming the dependent', () => {
		renderCard([unit({ required_by: ['printing.target'] })]);

		const badge = screen.getByText('required').closest('.qualifier');
		expect(badge).toHaveAttribute('title', 'Required by printing.target.');
	});

	it('no "on demand"/"required" badge appears without the corresponding data', () => {
		renderCard([unit()]);

		expect(screen.queryByText('on demand')).not.toBeInTheDocument();
		expect(screen.queryByText('required')).not.toBeInTheDocument();
	});
});
