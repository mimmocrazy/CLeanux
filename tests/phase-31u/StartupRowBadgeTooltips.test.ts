/**
 * Phase 31U — `AutostartList` de-cluttering.
 *
 * Every entry restricted to a different desktop or running windowless used to repeat a
 * paragraph explaining why. That prose now lives in the `title` tooltip of the badge that
 * already reported the same fact — "other desktop" (renamed from "only for {list}") and
 * "no window" — so no `<p class="note">` survives on the row.
 *
 * Phase 61C: one pill per row — the state (or enabled/disabled for a login item). The facts that
 * qualify it are quiet `.qualifier` words now, and each still carries its reason as a tooltip.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';

import AutostartList from '../../src/lib/AutostartList.svelte';
import type { AutostartEntry } from '../../src/lib/types';

function entry(overrides: Partial<AutostartEntry> = {}): AutostartEntry {
	return {
		id: 'nextcloud.desktop',
		name: 'Nextcloud',
		exec: '/usr/bin/nextcloud --background',
		icon: null,
		icon_data_uri: null,
		source: 'system',
		hidden: false,
		no_display: false,
		only_show_in: [],
		not_show_in: [],
		...overrides
	};
}

function renderCard(entries: AutostartEntry[], desktop = 'GNOME') {
	return render(AutostartList, { entries, desktop, onRequestChange: () => {} });
}

describe('AutostartList — badge tooltips replace note paragraphs', () => {
	it('renders no <p class="note"> anywhere on the row', () => {
		const { container } = renderCard([
			entry({ id: 'kde-only.desktop', only_show_in: ['KDE'] }),
			entry({ id: 'tray.desktop', no_display: true })
		]);

		expect(container.querySelector('p.note')).toBeNull();
	});

	it('an entry restricted to another desktop gets a fixed "other desktop" badge naming it in the tooltip', () => {
		renderCard([
			entry({ id: 'kde-only.desktop', name: 'KDE thing', only_show_in: ['KDE'] })
		]);

		const badge = screen.getByText('other desktop').closest('.qualifier');
		expect(badge).toHaveAttribute('title', expect.stringMatching(/only runs in kde/i));
		expect(badge).toHaveAttribute('title', expect.stringMatching(/reports itself as gnome/i));
	});

	it('an entry that runs windowless gets a "no window" badge naming NoDisplay=true', () => {
		renderCard([entry({ no_display: true })]);

		const badge = screen.getByText('no window').closest('.qualifier');
		expect(badge).toHaveAttribute(
			'title',
			expect.stringMatching(/runs without showing a window \(NoDisplay=true\)/i)
		);
	});

	it('an entry that applies to this desktop gets no "other desktop" badge', () => {
		renderCard([entry()]);

		expect(screen.queryByText('other desktop')).not.toBeInTheDocument();
	});
});
