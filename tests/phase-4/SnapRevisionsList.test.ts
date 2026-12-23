/**
 * Phase 4 — the list of snap revisions kept on disk but no longer used.
 *
 * `snap list` hides old revisions unless `--all` is passed, and even then never says what
 * they cost, so the user has almost certainly never seen them. That is the reason for most
 * of the assertions here: showing a total and one button would be asking someone to approve
 * something they cannot evaluate.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SnapRevisionsList from '../../src/lib/SnapRevisionsList.svelte';
import type { SnapRevision } from '../../src/lib/types';

function revision(overrides: Partial<SnapRevision> = {}): SnapRevision {
	return {
		name: 'brave',
		revision: '658',
		selector: 'brave:658',
		version: '1.92.143',
		channel: 'latest/stable',
		size_bytes: 211_050_496,
		is_active: false,
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		available: true,
		revisions: [revision()],
		totalBytes: 211_050_496,
		loading: false,
		onScan: vi.fn(),
		onRequestRemove: vi.fn(),
		...overrides
	};
}

describe('SnapRevisionsList', () => {
	it('does not scan on its own', () => {
		const p = props({ revisions: null });
		render(SnapRevisionsList, p);

		expect(p.onScan).not.toHaveBeenCalled();
		// Phase 22E moved the sentence into the shared `EmptyState`, which sets the state as a
		// heading and the cost of the scan below it. The claim is unchanged: the card has not
		// scanned, and it says so.
		expect(screen.getByText('Nothing scanned yet')).toBeInTheDocument();
	});

	it('makes a failed first scan the list, with "Try again" to scan on request', async () => {
		// Phase 61C moved Refresh to the page header; the list keeps the retry for its own failure.
		const p = props({ revisions: null, error: 'snapd is not answering' });
		render(SnapRevisionsList, p);

		expect(screen.getByText('snapd is not answering')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(p.onScan).toHaveBeenCalledOnce();
	});

	it('says snap is not installed instead of failing when it is absent', () => {
		render(SnapRevisionsList, props({ available: false, revisions: null }));

		expect(screen.getByText(/Snap is not installed, so there are no old revisions to clean/)).toBeInTheDocument();
		expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
		expect(screen.queryByText(/asks to authenticate/)).not.toBeInTheDocument();
	});

	it('names every revision individually, with its size', () => {
		render(
			SnapRevisionsList,
			props({
				revisions: [
					revision(),
					revision({ name: 'code', revision: '252', selector: 'code:252', size_bytes: 498_073_600 })
				],
				totalBytes: 709_124_096
			})
		);

		expect(screen.getByText('brave')).toBeInTheDocument();
		expect(screen.getByText('revision 658')).toBeInTheDocument();
		expect(screen.getByText('code')).toBeInTheDocument();
		expect(screen.getByText('revision 252')).toBeInTheDocument();
		// Sizes are per revision, not only as a total.
		expect(screen.getAllByText(/MB$/).length).toBeGreaterThanOrEqual(2);
	});

	it('has no "remove all" button', () => {
		// The whole point of the card. A single button acting on a list nobody has read is
		// exactly what this project exists not to do.
		render(SnapRevisionsList, props());

		for (const label of [/remove all/i, /clean all/i, /remove everything/i]) {
			expect(screen.queryByRole('button', { name: label })).not.toBeInTheDocument();
		}
	});

	it('removes nothing until a revision is selected', async () => {
		// Phase 61C: the verb is the selection bar's, and the bar exists only once something is
		// ticked — there is no remove to press with an empty selection.
		const p = props();
		render(SnapRevisionsList, p);

		expect(screen.queryByRole('button', { name: /remove/i })).not.toBeInTheDocument();
		expect(p.onRequestRemove).not.toHaveBeenCalled();
	});

	it('hands only the selected revisions to the parent, and removes nothing itself', async () => {
		const p = props({
			revisions: [
				revision(),
				revision({ name: 'code', revision: '252', selector: 'code:252' })
			]
		});
		render(SnapRevisionsList, p);

		// Index 0 is the Phase 31T master Select-All checkbox in the accordion header — index 1
		// is the first revision's own checkbox.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		expect(screen.getByRole('region', { name: 'Selection' })).toHaveTextContent('1 revision selected');
		await fireEvent.click(screen.getByRole('button', { name: 'Remove…' }));

		expect(p.onRequestRemove).toHaveBeenCalledOnce();
		const handed = p.onRequestRemove.mock.calls[0][0] as SnapRevision[];
		expect(handed.map((r) => r.selector)).toEqual(['brave:658']);
	});

	it('says the running version and the app data are untouched', () => {
		render(SnapRevisionsList, props());

		expect(
			screen.getByText(/leaves the version you run, and its data, untouched/)
		).toBeInTheDocument();
	});

	it('states the download-cache caveat rather than promising the space back', () => {
		// The .snap file is hardlinked into snapd's root-only cache, so removal does not
		// necessarily free the bytes immediately. Claiming otherwise would be a small lie in
		// the one place this project cannot afford one.
		render(SnapRevisionsList, props());

		expect(screen.getByText(/download cache until it prunes it/)).toBeInTheDocument();
	});

	it('says plainly when nothing is being kept', () => {
		render(SnapRevisionsList, props({ revisions: [], totalBytes: 0 }));

		expect(screen.getByText(/No old revisions: .*versions you actually run/)).toBeInTheDocument();
	});

	it('says, before anything is selected, that removing asks to authenticate', () => {
		render(SnapRevisionsList, props());

		expect(screen.getByRole('region', { name: 'Old snap revisions' })).toHaveTextContent('asks to authenticate');
	});
});
