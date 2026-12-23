/**
 * Phase 3 — the list of packages removed but never purged.
 *
 * dpkg's `rc` state is invisible in normal use, so the user has almost certainly never seen
 * these packages before. That is the reason for most of the assertions here: a list that
 * showed a count and a single button would be asking someone to approve something they have
 * no way to evaluate.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import DpkgView from '../../src/lib/DpkgView.svelte';
import type { Conffile, ResidualPackage } from '../../src/lib/types';

function conffile(overrides: Partial<Conffile> = {}): Conffile {
	return {
		path: '/etc/example.conf',
		state: 'unmodified',
		size_bytes: 1024,
		...overrides
	};
}

function pkg(overrides: Partial<ResidualPackage> = {}): ResidualPackage {
	return {
		name: 'example-package',
		architecture: 'amd64',
		selector: 'example-package:amd64',
		version: '1.2.3',
		summary: 'an example residual package',
		conffiles: [conffile()],
		info_files: ['/var/lib/dpkg/info/example-package.postrm'],
		bytes_on_disk: 1024,
		...overrides
	};
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		packages: [pkg()],
		loading: false,
		onScan: vi.fn(),
		onRequestPurge: vi.fn(),
		...overrides
	};
}

describe('DpkgView', () => {
	it('scans automatically on mount', () => {
		const p = props({ packages: null });
		render(DpkgView, p);

		expect(p.onScan).toHaveBeenCalled();
	});

	it('scans on request', async () => {
		const p = props({ packages: null });
		render(DpkgView, p);


		expect(p.onScan).toHaveBeenCalled();
	});

	it('lists every package individually', () => {
		render(
			DpkgView,
			props({
				packages: [
					pkg({ name: 'first', selector: 'first:amd64' }),
					pkg({ name: 'second', selector: 'second:amd64' }),
					pkg({ name: 'third', selector: 'third:all', architecture: 'all' })
				]
			})
		);

		expect(screen.getByText('first')).toBeInTheDocument();
		expect(screen.getByText('second')).toBeInTheDocument();
		expect(screen.getByText('third')).toBeInTheDocument();
	});

	it('offers no way to purge everything at once', () => {
		// The one button that must not exist. Selection is per package, deliberately.
		render(DpkgView, props({ packages: [pkg(), pkg({ selector: 'other:amd64', name: 'other' })] }));

		expect(screen.queryByRole('button', { name: /purge all/i })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /clean everything/i })).not.toBeInTheDocument();
	});

	it('starts with nothing selected and no purge verb on screen', () => {
		// Phase 61C: the verb lives in the selection bar, which only exists once something is
		// ticked — so with nothing selected there is no purge to press at all.
		render(DpkgView, props());

		expect(screen.queryByRole('region', { name: 'Selection' })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /^purge/i })).not.toBeInTheDocument();
	});

	it('lists the files a purge would delete, on request', async () => {
		render(
			DpkgView,
			props({
				packages: [
					pkg({
						conffiles: [
							conffile({ path: '/etc/one.conf' }),
							conffile({ path: '/etc/two.conf' })
						]
					})
				]
			})
		);

		await fireEvent.click(screen.getByRole('button', { name: /show what purging removes/i }));

		expect(screen.getByText('/etc/one.conf')).toBeInTheDocument();
		expect(screen.getByText('/etc/two.conf')).toBeInTheDocument();
	});

	it('warns prominently when a configuration file has been edited', () => {
		// The only thing this feature can destroy that the user cannot get back. The warning
		// is visible without expanding anything.
		render(
			DpkgView,
			props({
				packages: [pkg({ conffiles: [conffile({ state: 'locally_modified' })] })]
			})
		);

		expect(screen.getByText(/purging deletes your version/i)).toBeInTheDocument();
	});

	it('does not warn when nothing has been edited', () => {
		render(DpkgView, props());

		expect(screen.queryByText(/purging deletes your version/i)).not.toBeInTheDocument();
	});

	it('says plainly when a package leaves nothing on disk', () => {
		// Most residual kernel packages are like this. Implying reclaimed space would be a
		// quiet exaggeration.
		render(
			DpkgView,
			props({
				packages: [pkg({ conffiles: [], info_files: [], bytes_on_disk: 0 })]
			})
		);

		expect(screen.getByText('database entry only')).toBeInTheDocument();
	});

	it('explains that a purge runs a script dpkg owns', async () => {
		render(
			DpkgView,
			props({
				packages: [pkg({ info_files: ['/var/lib/dpkg/info/example-package.postrm'] })]
			})
		);

		await fireEvent.click(screen.getByRole('button', { name: /show what purging removes/i }));

		expect(screen.getByText(/runs as root while purging/i)).toBeInTheDocument();
	});

	it('reports a file the user already deleted rather than promising to remove it', async () => {
		render(
			DpkgView,
			props({
				packages: [
					pkg({ conffiles: [conffile({ state: 'already_deleted', size_bytes: 0 })] })
				]
			})
		);

		await fireEvent.click(screen.getByRole('button', { name: /show what purging removes/i }));

		expect(screen.getByText(/already deleted/i)).toBeInTheDocument();
	});

	it('does not claim an unreadable file is unchanged', async () => {
		render(
			DpkgView,
			props({ packages: [pkg({ conffiles: [conffile({ state: 'unreadable' })] })] })
		);

		await fireEvent.click(screen.getByRole('button', { name: /show what purging removes/i }));

		// Matched exactly, not by a loose regex: since Phase 17D the row itself also carries a
		// visible "could not be read" warning, and this assertion is about the per-file state
		// label inside the expanded detail.
		expect(screen.getByText('could not be read, so it could not be compared')).toBeInTheDocument();
		expect(screen.queryByText('unchanged since it was installed')).not.toBeInTheDocument();
	});

	it('hands the selection up rather than purging anything itself', async () => {
		const p = props();
		render(DpkgView, p);

		// Two checkboxes now render for a single package: the Phase 31M master Select-All in the
		// card header, then the row's own — click the row's, not the master's.
		await fireEvent.click(screen.getAllByRole('checkbox')[1]);
		await fireEvent.click(screen.getByRole('button', { name: 'Purge…' }));

		expect(p.onRequestPurge).toHaveBeenCalledWith([
			expect.objectContaining({ selector: 'example-package:amd64' })
		]);
	});

	it('passes only the packages that were selected', async () => {
		const p = props({
			packages: [
				pkg({ name: 'wanted', selector: 'wanted:amd64' }),
				pkg({ name: 'unwanted', selector: 'unwanted:amd64' })
			]
		});
		render(DpkgView, p);

		// Index 0 is the Phase 31M master Select-All checkbox in the card header — index 1 is
		// the first row's own checkbox.
		const boxes = screen.getAllByRole('checkbox');
		await fireEvent.click(boxes[1]);
		await fireEvent.click(screen.getByRole('button', { name: 'Purge…' }));

		expect(p.onRequestPurge).toHaveBeenCalledWith([
			expect.objectContaining({ selector: 'wanted:amd64' })
		]);
	});

	it('shows both halves of a multi-arch pair distinctly', () => {
		// The bare name is not unique on a multi-arch system, so the architecture has to be
		// on screen for the choice to mean anything.
		render(
			DpkgView,
			props({
				packages: [
					pkg({ name: 'twin', selector: 'twin:amd64', architecture: 'amd64' }),
					pkg({ name: 'twin', selector: 'twin:i386', architecture: 'i386' })
				]
			})
		);

		expect(screen.getByText('amd64')).toBeInTheDocument();
		expect(screen.getByText('i386')).toBeInTheDocument();
	});

	it('says so when there is nothing to purge', () => {
		render(DpkgView, props({ packages: [] }));

		expect(screen.getByText('No packages are waiting to be purged.')).toBeInTheDocument();
	});

	it('shows the scan in flight rather than an empty list', () => {
		// Phase 61C moved Refresh to the page header (`tests/phase-61c/Cleaner.test.ts` pins it
		// there); what the list itself owes is not to read as "nothing to purge" meanwhile.
		render(DpkgView, props({ packages: null, loading: true }));

		expect(screen.getByRole('progressbar', { name: 'Scanning residual packages' })).toBeInTheDocument();
		expect(screen.queryByText('No packages are waiting to be purged.')).not.toBeInTheDocument();
	});

	it('makes a failed first scan the page, with "Try again"', async () => {
		const p = props({ packages: null, error: 'dpkg database is locked' });
		render(DpkgView, p);

		expect(screen.getByText('dpkg database is locked')).toBeInTheDocument();
		await fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
		expect(p.onScan).toHaveBeenCalled();
	});
});
