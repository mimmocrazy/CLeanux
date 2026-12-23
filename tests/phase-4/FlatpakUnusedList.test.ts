/**
 * Phase 4 — the list of Flatpak runtimes no application still needs.
 *
 * The distinction that has to survive into the UI is user vs system: one is the user's own
 * directory and needs no authentication, the other is root-owned and does. Collapsing them
 * into a single button would hide the only thing about this feature that a user needs to
 * decide about.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import FlatpakUnusedList from '../../src/lib/FlatpakUnusedList.svelte';
import type { FlatpakReport, UnusedRef } from '../../src/lib/types';

function ref(overrides: Partial<UnusedRef> = {}): UnusedRef {
	return {
		id: 'org.kde.Platform',
		branch: '5.15-25.08',
		installation: 'system',
		size_bytes: 974_300_000,
		...overrides
	};
}

function report(overrides: Partial<FlatpakReport> = {}): FlatpakReport {
	return { user: [], system: [ref()], ...overrides };
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		available: true,
		report: report(),
		loading: false,
		onScan: vi.fn(),
		onRequestClean: vi.fn(),
		...overrides
	};
}

describe('FlatpakUnusedList', () => {
	it('does not scan on its own', () => {
		const p = props({ report: null });
		render(FlatpakUnusedList, p);

		expect(p.onScan).not.toHaveBeenCalled();
		// Phase 22E moved the sentence into the shared `EmptyState`. Same claim, one component.
		expect(screen.getByText('Nothing scanned yet')).toBeInTheDocument();
	});

	it('makes a failed first scan the list, with "Try again" to scan on request', async () => {
		// Phase 61C moved Refresh to the page header; the list keeps the retry for its own failure.
		const p = props({ report: null, error: 'flatpak is not answering' });
		render(FlatpakUnusedList, p);

		expect(screen.getByText('flatpak is not answering')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(p.onScan).toHaveBeenCalledOnce();
	});

	it('says flatpak is not installed instead of failing when it is absent', () => {
		render(FlatpakUnusedList, props({ available: false, report: null }));

		expect(screen.getByText(/Flatpak is not installed, so there are no runtimes to clean/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /clean/i })).not.toBeInTheDocument();
	});

	it('names every runtime individually', () => {
		render(
			FlatpakUnusedList,
			props({
				report: report({
					system: [
						ref(),
						ref({ id: 'org.freedesktop.Sdk', branch: '25.08', size_bytes: 1_700_000_000 })
					]
				})
			})
		);

		expect(screen.getByText('org.kde.Platform/5.15-25.08')).toBeInTheDocument();
		expect(screen.getByText('org.freedesktop.Sdk/25.08')).toBeInTheDocument();
	});

	it('keeps the two installations separate, with separate buttons', () => {
		render(
			FlatpakUnusedList,
			props({
				report: report({
					user: [ref({ id: 'org.gnome.Platform', branch: '47', installation: 'user' })],
					system: [ref()]
				})
			})
		);

		expect(screen.getByRole('button', { name: 'Clean your installation' })).toBeInTheDocument();
		expect(
			screen.getByRole('button', { name: 'Clean the system installation' })
		).toBeInTheDocument();
	});

	it('says which installation needs authentication and which does not', () => {
		render(
			FlatpakUnusedList,
			props({
				report: report({
					user: [ref({ id: 'org.gnome.Platform', installation: 'user' })],
					system: [ref()]
				})
			})
		);

		// Said in each installation's own head, beside its own verb.
		expect(screen.getByRole('region', { name: 'Your Flatpak runtimes' })).toHaveTextContent(
			'in your home folder, no authentication'
		);
		expect(screen.getByRole('region', { name: 'System Flatpak runtimes' })).toHaveTextContent(
			'shared by every account, asks to authenticate'
		);
	});

	it('cleans nothing itself — it asks the parent', async () => {
		const p = props();
		render(FlatpakUnusedList, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Clean the system installation' }));

		expect(p.onRequestClean).toHaveBeenCalledOnce();
		expect(p.onRequestClean.mock.calls[0][0]).toBe('system');
	});

	it('shows a blank rather than an invented size when none was found', () => {
		render(FlatpakUnusedList, props({ report: report({ system: [ref({ size_bytes: null })] }) }));

		expect(screen.getByText('—')).toBeInTheDocument();
	});

	it('says plainly when nothing is unused', () => {
		render(FlatpakUnusedList, props({ report: report({ user: [], system: [] }) }));

		expect(screen.getByText(/No unused runtimes: .*still needed by an application/)).toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /clean/i })).not.toBeInTheDocument();
	});
});
