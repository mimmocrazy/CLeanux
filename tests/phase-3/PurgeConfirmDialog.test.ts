/**
 * Phase 3 — the confirmation step before anything is purged.
 *
 * The project's guiding principle in its most literal form: show what will be touched,
 * itemised, before touching it. These tests assert the dialog cannot be reduced to a
 * summary — every package and every file has to be on screen — and that the two things the
 * user could not otherwise know are stated outright: which of their own edits are about to
 * be deleted, and that dpkg will run the package's own script as root.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import PurgeConfirmDialog from '../../src/lib/PurgeConfirmDialog.svelte';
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
		onCancel: vi.fn(),
		onConfirm: vi.fn(),
		...overrides
	};
}

describe('PurgeConfirmDialog', () => {
	it('names every package that will be purged', () => {
		render(
			PurgeConfirmDialog,
			props({
				packages: [
					pkg({ name: 'first', selector: 'first:amd64' }),
					pkg({ name: 'second', selector: 'second:amd64' }),
					pkg({ name: 'third', selector: 'third:i386', architecture: 'i386' })
				]
			})
		);

		expect(screen.getByText('first')).toBeInTheDocument();
		expect(screen.getByText('second')).toBeInTheDocument();
		expect(screen.getByText('third')).toBeInTheDocument();
	});

	it('lists every file individually, not just a count', () => {
		render(
			PurgeConfirmDialog,
			props({
				packages: [
					pkg({
						conffiles: [
							conffile({ path: '/etc/alpha.conf' }),
							conffile({ path: '/etc/beta.conf' }),
							conffile({ path: '/etc/gamma.conf' })
						]
					})
				]
			})
		);

		expect(screen.getByText(/\/etc\/alpha\.conf/)).toBeInTheDocument();
		expect(screen.getByText(/\/etc\/beta\.conf/)).toBeInTheDocument();
		expect(screen.getByText(/\/etc\/gamma\.conf/)).toBeInTheDocument();
	});

	it('calls out configuration files the user edited', () => {
		render(
			PurgeConfirmDialog,
			props({
				packages: [
					pkg({
						conffiles: [
							conffile({ path: '/etc/mine.conf', state: 'locally_modified' }),
							conffile({ path: '/etc/untouched.conf' })
						]
					})
				]
			})
		);

		const alert = screen.getByRole('alert');
		expect(alert).toHaveTextContent(/purging deletes your version/i);
		expect(alert).toHaveTextContent('/etc/mine.conf');
		expect(alert).not.toHaveTextContent('/etc/untouched.conf');
	});

	it('does not raise an edited-file alert when there are none', () => {
		render(PurgeConfirmDialog, props());

		expect(screen.queryByRole('alert')).not.toBeInTheDocument();
	});

	it('states that dpkg runs the package’s own script as root', () => {
		// Inherent to how purging works. Leaving it unsaid would be the kind of quiet
		// omission this project exists to avoid.
		render(PurgeConfirmDialog, props());

		expect(screen.getByText(/runs each package.s own/i)).toHaveTextContent(/as root/i);
	});

	it('warns that authentication will be required', () => {
		render(PurgeConfirmDialog, props());

		expect(screen.getByText(/asked to authenticate/i)).toBeInTheDocument();
	});

	it('says the action cannot be undone', () => {
		render(PurgeConfirmDialog, props());

		expect(screen.getByText('This cannot be undone.')).toBeInTheDocument();
	});

	it('purges nothing until the user confirms', () => {
		const p = props();
		render(PurgeConfirmDialog, p);

		expect(p.onConfirm).not.toHaveBeenCalled();
		expect(p.onCancel).not.toHaveBeenCalled();
	});

	it('confirming calls onConfirm', async () => {
		vi.useFakeTimers();
		const p = props();
		render(PurgeConfirmDialog, p);

		const button = screen.getByRole('button', { name: 'Hold to purge' });
		await fireEvent.mouseDown(button);
		await vi.advanceTimersByTimeAsync(3500);

		expect(p.onConfirm).toHaveBeenCalled();
		vi.useRealTimers();
	});

	it('cancels without purging', async () => {
		const p = props();
		render(PurgeConfirmDialog, p);

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

		expect(p.onCancel).toHaveBeenCalled();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('cancels on Escape', async () => {
		const p = props();
		render(PurgeConfirmDialog, p);

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(p.onCancel).toHaveBeenCalled();
		expect(p.onConfirm).not.toHaveBeenCalled();
	});

	it('marks a file the user already deleted rather than claiming to remove it', () => {
		render(
			PurgeConfirmDialog,
			props({
				packages: [
					pkg({
						conffiles: [conffile({ path: '/etc/gone.conf', state: 'already_deleted' })]
					})
				]
			})
		);

		expect(screen.getByText(/\(already deleted\)/)).toBeInTheDocument();
	});

	it('says plainly when a package frees no space', () => {
		render(
			PurgeConfirmDialog,
			props({ packages: [pkg({ conffiles: [], info_files: [], bytes_on_disk: 0 })] })
		);

		expect(screen.getByText('database entry only')).toBeInTheDocument();
	});

	it('is announced as a modal dialog', () => {
		render(PurgeConfirmDialog, props());

		const dialog = screen.getByRole('dialog');
		expect(dialog).toHaveAttribute('aria-modal', 'true');
	});
});
