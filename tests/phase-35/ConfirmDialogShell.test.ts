/**
 * Phase 35 — ConfirmDialogShell's keyboard navigation, shared by all 13 confirm dialogs built
 * on this shell (`DeleteContainerDialog`, `CleanupConfirmDialog`, `DiskDeleteConfirmDialog`,
 * `DockerCleanupConfirmDialog`, `PackageCleanupConfirmDialog`, `PurgeConfirmDialog`,
 * `FreePortDialog`, `StartupConfirmDialog`, `RamCacheConfirmDialog`, `TerminateDialog`,
 * `StackActionDialog`, `UpdateConfirmDialog`, `UninstallConfirmDialog`).
 *
 * No test file for the shell itself existed before this phase — each dialog's own test file
 * covers Escape-to-cancel (unchanged here) through its real markup. These tests exercise the
 * shell directly, using `createRawSnippet` (same technique as
 * `tests/phase-17b/ScanResultRow.test.ts`) to stand in for a dialog's real children: two plain
 * buttons are enough to prove autofocus and the Tab/Shift+Tab cycle, since in every real dialog
 * built on this shell, Cancel is always the first button in DOM order.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { createRawSnippet } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import ConfirmDialogShell from '../../src/lib/ConfirmDialogShell.svelte';

// Phase 61E: the buttons moved from the body into the shell's `actions` snippet (its foot);
// the body is plain text, so Cancel is still the first focusable element in DOM order.
function body() {
	return createRawSnippet(() => ({ render: () => `<p>What will be touched</p>` }));
}

function twoButtonActions() {
	return createRawSnippet(() => ({
		render: () =>
			`<div class="actions"><button type="button">Cancel</button><button type="button">Confirm</button></div>`
	}));
}

function oneButtonActions() {
	return createRawSnippet(() => ({
		render: () => `<div class="actions"><button type="button">Cancel</button></div>`
	}));
}

function props(overrides: Record<string, unknown> = {}) {
	return {
		title: 'Confirm this?',
		onCancel: vi.fn(),
		children: body(),
		actions: twoButtonActions(),
		...overrides
	};
}

describe('ConfirmDialogShell — keyboard navigation', () => {
	it('autofocuses the first focusable element (Cancel, in every real dialog) on open', () => {
		render(ConfirmDialogShell, props());

		expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('Tab from the last element cycles back to the first', async () => {
		render(ConfirmDialogShell, props());
		screen.getByRole('button', { name: 'Confirm' }).focus();

		await fireEvent.keyDown(window, { key: 'Tab' });

		expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('Shift+Tab from the first element cycles to the last', async () => {
		render(ConfirmDialogShell, props());
		// Autofocus already landed on Cancel, the first element — no extra .focus() call needed.

		await fireEvent.keyDown(window, { key: 'Tab', shiftKey: true });

		expect(screen.getByRole('button', { name: 'Confirm' })).toHaveFocus();
	});

	it('Tab in the middle of the dialog is left alone (browser default, no cycling)', async () => {
		render(ConfirmDialogShell, props());
		const cancel = screen.getByRole('button', { name: 'Cancel' });
		cancel.focus();

		const event = await fireEvent.keyDown(window, { key: 'Tab' });

		// Neither edge of the trap — preventDefault is not called, so the browser's own default
		// focus advance is left to happen.
		expect(event).toBe(true);
	});

	it('a single-focusable-element dialog keeps Tab from moving focus off it', async () => {
		render(ConfirmDialogShell, props({ actions: oneButtonActions() }));

		await fireEvent.keyDown(window, { key: 'Tab' });

		expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
	});

	it('Escape still calls onCancel', async () => {
		const p = props();
		render(ConfirmDialogShell, p);

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(p.onCancel).toHaveBeenCalledOnce();
	});
});
