/**
 * Phase 9 — the confirmation in front of a stack-wide action.
 *
 * One button here acts on several containers, so the project's rule bites harder than usual: the
 * dialog has to show *which* containers, by name, and how many of them the action would actually
 * change. "Stop 5 containers" over a stack where two are already stopped is a number somebody is
 * about to make a decision on, and it is wrong.
 */
import { fireEvent, render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import StackActionDialog from '../../src/lib/StackActionDialog.svelte';
import type { StackAction, StackMembers } from '../../src/lib/types';

/** Text with the template's line breaks collapsed, so assertions read as the user sees it. */
function flat(element: HTMLElement): string {
	return (element.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function mount(
	members: Partial<StackMembers> = {},
	action: StackAction = 'stop',
	handlers: Partial<{ onCancel: () => void; onConfirm: () => void }> = {},
) {
	return render(StackActionDialog, {
		props: {
			members: {
				project: 'shop',
				names: ['shop-web-1', 'shop-db-1', 'shop-worker-1'],
				affected: 3,
				...members,
			},
			action,
			onCancel: handlers.onCancel ?? (() => {}),
			onConfirm: handlers.onConfirm ?? (() => {}),
		},
	});
}

describe('the stack confirmation', () => {
	it('names every container it will touch', () => {
		mount();

		for (const name of ['shop-web-1', 'shop-db-1', 'shop-worker-1']) {
			expect(screen.getByText(name)).toBeTruthy();
		}
	});

	it('counts what will change separately from what is in the stack', () => {
		mount({ affected: 2 });

		const summary = flat(screen.getByTestId('stack-action-summary'));
		expect(summary).toContain('2 of 3 containers will be stopped');
		expect(summary).toContain('The other one is already stopped and will not be touched');
	});

	it('puts the number on the button, so the last thing read is the scope', () => {
		mount({ affected: 2 });

		expect(screen.getByRole('button', { name: 'Stop 2' })).toBeTruthy();
	});

	it('warns that work in progress is interrupted by a stop', () => {
		mount({}, 'stop');

		expect(screen.getByText(/will be interrupted/)).toBeTruthy();
	});

	it('does not warn about interrupting anything when starting', () => {
		mount({}, 'start');

		expect(screen.queryByText(/will be interrupted/)).toBeNull();
	});

	it('says the daemon has no stack operation, so a failure can be partial', () => {
		// Nobody expects "stop the stack" to half-succeed. It can, because it is N requests, and
		// the dialog says so before the click rather than in the error afterwards.
		mount();

		const caution = flat(screen.getByText(/no stack operation in the Docker API/));
		expect(caution).toContain('if one fails the rest still run');
	});

	it('refuses to confirm an action that would change nothing', () => {
		mount({ affected: 0 });

		const confirm = screen.getByRole('button', {
			name: 'Nothing to do',
		}) as HTMLButtonElement;
		expect(confirm.disabled).toBe(true);
	});

	it('names the group outside a stack rather than showing an empty label', () => {
		mount({ project: null });

		expect(screen.getByText(/Stop the containers outside a stack\?/)).toBeTruthy();
	});

	it('cancels on Escape without acting', async () => {
		const onCancel = vi.fn();
		const onConfirm = vi.fn();
		mount({}, 'stop', { onCancel, onConfirm });

		await fireEvent.keyDown(window, { key: 'Escape' });

		expect(onCancel).toHaveBeenCalledOnce();
		expect(onConfirm).not.toHaveBeenCalled();
	});

	it('acts only when the confirmation is pressed', async () => {
		const onConfirm = vi.fn();
		mount({}, 'stop', { onConfirm });

		expect(onConfirm).not.toHaveBeenCalled();
		await fireEvent.click(screen.getByRole('button', { name: 'Stop 3' }));
		expect(onConfirm).toHaveBeenCalledOnce();
	});
});
