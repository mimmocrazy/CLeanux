/**
 * Phase 5 — the login items card.
 *
 * The point of this card is that it shows what really runs, so the tests hold it to that:
 * the literal `Exec=` line, entries that do not apply to this desktop kept visible, and no
 * claim that disabling uninstalls anything.
 *
 * Phase 31U moved the "does not run here"/"no window" explanations off the row as
 * `<p class="note">` paragraphs and onto the relevant badge's native tooltip (`title`
 * attribute). The assertions below query those tooltips via `getByTitle` rather than
 * `getByText`.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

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

function renderCard(entries: AutostartEntry[], desktop = 'GNOME', onRequestChange = vi.fn()) {
	render(AutostartList, { entries, desktop, onRequestChange });
	return onRequestChange;
}

describe('AutostartList', () => {
	it('shows the command that will actually run, verbatim', () => {
		renderCard([entry()]);

		expect(screen.getByText('/usr/bin/nextcloud --background')).toBeInTheDocument();
	});

	it('asks the parent to disable rather than acting itself', async () => {
		const onRequestChange = renderCard([entry()]);

		await fireEvent.click(screen.getByRole('button', { name: 'Disable Nextcloud…' }));

		expect(onRequestChange).toHaveBeenCalledWith(
			expect.objectContaining({ id: 'nextcloud.desktop' }),
			false
		);
	});

	it('offers to re-enable an entry already hidden', async () => {
		const onRequestChange = renderCard([entry({ hidden: true })]);

		expect(screen.getByText('disabled')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Enable Nextcloud…' }));

		expect(onRequestChange).toHaveBeenCalledWith(expect.anything(), true);
	});

	it('lists an entry for another desktop, marked, instead of dropping it', () => {
		renderCard([entry({ id: 'kde-only.desktop', name: 'KDE thing', only_show_in: ['KDE'] })]);

		expect(screen.getByText('KDE thing')).toBeInTheDocument();
		expect(screen.getByText('other desktop')).toBeInTheDocument();
		expect(screen.getByTitle(/only runs in kde/i)).toBeInTheDocument();
	});

	it('points out an entry that runs without showing a window', () => {
		renderCard([entry({ no_display: true })]);

		expect(screen.getByText('no window')).toBeInTheDocument();
		expect(screen.getByTitle(/without showing a window/i)).toBeInTheDocument();
	});

	// Phase 61C: which file disabling writes is the page's footnote now (StartupView), and is
	// asserted there — tests/phase-61c/Startup.test.ts.

	it('says nothing runs at login when the list is empty', () => {
		renderCard([]);

		expect(screen.getByText(/Nothing runs at login/i)).toBeInTheDocument();
	});
});
