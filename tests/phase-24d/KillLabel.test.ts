/**
 * Phase 24D — the kill action, cosmetic pass only.
 *
 * Requirement 3 of the brief was already fully implemented before this phase: `SocketList`'s
 * button, `PortsView`'s `requestFree`/`confirmFree`, and `FreePortDialog` already name the
 * exact port, protocol, process and pid, warn irreversibility, and require an explicit click.
 * The user confirmed a cosmetic pass only — this file asserts the visible label changed and
 * that `canFree()`'s gating did not, as a regression guard rather than new-behaviour coverage.
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import SocketList from '../../src/lib/SocketList.svelte';
import type { Socket } from '../../src/lib/types';

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '0.0.0.0:8000',
		remote: null,
		state: 'listen',
		uid: 1000,
		user: 'dev',
		inode: 100,
		holders: [{ pid: 10, comm: 'python3', start_time: 1, exe: '/usr/bin/python3', cmdline: [] }],
		registered_service: null,
		dev_service: null,
		...overrides
	};
}

function socketProps(overrides: Record<string, unknown> = {}) {
	return {
		sockets: [socket()],
		currentUid: 1000,
		showConnections: false,
		onRequestFree: vi.fn(),
		...overrides
	};
}

// Phase 61D: the row verb is a quiet ghost "Free port…" that opens FreePortDialog — the ellipsis
// says a dialog follows, and the red terminate lives only inside that dialog.
describe('the row verb reads "Free port…"', () => {
	it('shows the label for a freeable socket', () => {
		const { container } = render(SocketList, socketProps());
		const button = container.querySelector('.free-port');
		expect(button?.textContent?.trim()).toBe('Free port…');
	});

	it('keeps a descriptive aria-label naming the port', () => {
		const { container } = render(SocketList, socketProps({ sockets: [socket({ local: '0.0.0.0:8000' })] }));
		const button = container.querySelector('.free-port');
		expect(button?.getAttribute('aria-label')).toBe('Free port 0.0.0.0:8000');
	});

	it('is never painted as a danger button on the row', () => {
		const { container } = render(SocketList, socketProps());
		expect(container.querySelector('.free-port')?.classList.contains('btn-danger')).toBe(false);
	});
});

describe('canFree() gating is unchanged by this phase', () => {
	it('offers the button for the current user\'s own attributed socket', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 1000 })], currentUid: 1000 })
		);
		expect(container.querySelector('.free-port')).not.toBeNull();
	});

	it('withholds the button for another user\'s socket', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 0, user: 'root' })], currentUid: 1000 })
		);
		expect(container.querySelector('.free-port')).toBeNull();
	});

	it('withholds the button for an unattributed socket, even the user\'s own', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ uid: 1000, holders: [] })], currentUid: 1000 })
		);
		expect(container.querySelector('.free-port')).toBeNull();
	});

	it('invokes onRequestFree with the socket and its first holder, unchanged', () => {
		const onRequestFree = vi.fn();
		const testSocket = socket({ uid: 1000 });
		const { container } = render(
			SocketList,
			socketProps({ sockets: [testSocket], currentUid: 1000, onRequestFree })
		);
		(container.querySelector('.free-port') as HTMLButtonElement).click();
		expect(onRequestFree).toHaveBeenCalledWith(testSocket, testSocket.holders[0]);
	});
});
