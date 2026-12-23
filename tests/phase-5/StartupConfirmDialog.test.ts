/**
 * Phase 5 — the confirmation before anything changes.
 *
 * Nothing here is deleted, so what the dialog owes the user is different: it has to correct
 * the assumptions a switch would otherwise leave in place — that disabling stops what is
 * running, that a disabled unit cannot start, and that nothing else depends on it.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import StartupConfirmDialog from '../../src/lib/StartupConfirmDialog.svelte';
import type { StartupChange } from '../../src/lib/types';

function change(overrides: Partial<StartupChange> = {}): StartupChange {
	return {
		kind: 'system_unit',
		id: 'cups.service',
		label: 'CUPS Scheduler',
		enable: false,
		triggeredBy: [],
		requiredBy: [],
		active: false,
		...overrides
	};
}

function renderDialog(overrides: Partial<StartupChange> = {}) {
	const onCancel = vi.fn();
	const onConfirm = vi.fn();
	render(StartupConfirmDialog, { change: change(overrides), onCancel, onConfirm });
	return { onCancel, onConfirm };
}

describe('StartupConfirmDialog', () => {
	it('names the unit and what will happen to it', () => {
		renderDialog();

		expect(screen.getByRole('dialog')).toBeInTheDocument();
		expect(screen.getByText('Disable CUPS Scheduler?')).toBeInTheDocument();
		expect(screen.getByText(/systemd system service · cups\.service/)).toBeInTheDocument();
		expect(screen.getByText(/will not start at your next login/i)).toBeInTheDocument();
	});

	it('says plainly that nothing is uninstalled', () => {
		renderDialog();

		expect(screen.getByText(/Nothing is removed or uninstalled/i)).toBeInTheDocument();
	});

	it('warns that disabling does not stop what is already running', () => {
		renderDialog({ active: true });

		expect(screen.getByText(/keeps running until you log out/i)).toBeInTheDocument();
	});

	it('warns that a socket can still start it on demand', () => {
		renderDialog({ triggeredBy: ['cups.socket'] });

		expect(screen.getByText(/cups\.socket can still start it on demand/i)).toBeInTheDocument();
	});

	it('names what requires it and may fail without it', () => {
		renderDialog({ requiredBy: ['printing.target'] });

		expect(screen.getByText(/printing\.target requires/i)).toBeInTheDocument();
	});

	it('names the mechanism, so the user can check the work', () => {
		renderDialog();

		expect(screen.getByText(/systemctl disable cups\.service/)).toBeInTheDocument();
	});

	it('names the file an autostart change writes', () => {
		renderDialog({ kind: 'autostart', id: 'nextcloud.desktop', label: 'Nextcloud' });

		expect(screen.getByText(/~\/\.config\/autostart\/nextcloud\.desktop/)).toBeInTheDocument();
		expect(screen.getByText(/is not touched/i)).toBeInTheDocument();
	});

	it('says a system change authenticates and a user change does not', () => {
		const { unmount } = render(StartupConfirmDialog, {
			change: change(),
			onCancel: vi.fn(),
			onConfirm: vi.fn()
		});
		expect(screen.getByText(/you will be asked to authenticate/i)).toBeInTheDocument();
		unmount();

		renderDialog({ kind: 'user_unit', id: 'syncthing.service' });
		expect(screen.queryByText(/you will be asked to authenticate/i)).not.toBeInTheDocument();
		expect(screen.getByText(/No authentication/i)).toBeInTheDocument();
	});

	it('does nothing on cancel, and only then confirms', async () => {
		const { onCancel, onConfirm } = renderDialog();

		await fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
		expect(onCancel).toHaveBeenCalledTimes(1);
		expect(onConfirm).not.toHaveBeenCalled();

		await fireEvent.click(screen.getByRole('button', { name: 'Disable' }));
		expect(onConfirm).toHaveBeenCalledTimes(1);
	});

	it('cancels on Escape', async () => {
		const { onCancel, onConfirm } = renderDialog();

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(onCancel).toHaveBeenCalledTimes(1);
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('does not warn about stopping or triggers when the change is an enable', () => {
		renderDialog({ enable: true, active: true, triggeredBy: ['cups.socket'] });

		expect(screen.getByText(/will start again from your next login/i)).toBeInTheDocument();
		expect(screen.queryByText(/keeps running until you log out/i)).not.toBeInTheDocument();
	});
});
