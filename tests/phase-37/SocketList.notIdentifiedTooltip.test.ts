/**
 * Phase 37 — the "not identified" badge's tooltip must say why honestly, per row.
 *
 * The badge used to explain an empty `holders` array with one of two reasons — "the process
 * exited" (own uid) or "needs authentication" (another uid) — and neither is true of a socket
 * whose `/proc/net` inode is 0: the kernel never associated it with a process at all, whoever
 * owns it.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import SocketList from '../../src/lib/SocketList.svelte';
import type { Socket } from '../../src/lib/types';

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '127.0.0.1:9998',
		remote: null,
		state: 'listen',
		uid: 1000,
		user: 'dev',
		inode: 100,
		holders: [],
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

describe('SocketList — not-identified tooltip (Phase 37)', () => {
	it('explains a same-uid gap as the process having exited', () => {
		render(SocketList, socketProps({ sockets: [socket({ uid: 1000, inode: 100 })] }));

		expect(screen.getByTitle(/exited between the two reads/)).toBeTruthy();
	});

	it('explains an other-uid gap as needing authentication', () => {
		render(SocketList, socketProps({ sockets: [socket({ uid: 0, inode: 100 })] }));

		expect(screen.getByTitle(/needs authentication/)).toBeTruthy();
	});

	it('explains an inode-0 gap as the kernel never naming a process, regardless of uid', () => {
		render(SocketList, socketProps({ sockets: [socket({ uid: 0, inode: 0 })] }));

		expect(screen.getByTitle(/does not associate this socket with a process/)).toBeTruthy();
		expect(screen.queryByTitle(/needs authentication/)).toBeNull();
	});
});
