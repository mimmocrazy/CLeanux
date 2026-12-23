/**
 * Phase 31V — Ports: "not identified" is a Badge, and radius tokens are consistent.
 *
 * `SocketList.svelte` used to render an unattributed socket's process cell as a bare
 * `<span class="unattributed">`, the one place in a table full of `Badge` components that fell
 * back to plain text. This locks in the Badge markup (neutral variant, the same conditional
 * `title` tooltip as before) and the token-hygiene fix that brought `IdentifyBanner`'s button
 * and `PortsView`'s `.unavailable` notice onto the shared `--radius-*` scale instead of a
 * hardcoded pixel literal / a mismatched smaller radius.
 */
import { render, screen } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import SocketList from '../../src/lib/SocketList.svelte';
import type { Socket } from '../../src/lib/types';

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '0.0.0.0:9998',
		remote: null,
		state: 'listen',
		inode: 1,
		uid: 0,
		user: 'root',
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
		onRequestFree: () => {},
		...overrides
	};
}

// Phase 61D reversed the Badge: in a list of ruled rows, a pill on every unattributed socket was
// a wall of chips saying the same thing. It is quiet faint text now; the tooltip is unchanged.
describe('SocketList — "not identified" is quiet text with its reason on the pointer', () => {
	it('renders faint text in the process cell, not a badge', () => {
		const { container } = render(SocketList, socketProps());

		const label = container.querySelector('.process .not-identified');
		expect(label).toBeInTheDocument();
		expect(label?.textContent?.trim()).toBe('not identified');
		expect(container.querySelector('.process .badge')).not.toBeInTheDocument();
		expect(container.querySelector('.unattributed')).not.toBeInTheDocument();
	});

	it('explains authentication for another user\'s socket', () => {
		render(SocketList, socketProps({ sockets: [socket({ uid: 0, user: 'root' })], currentUid: 1000 }));

		expect(screen.getByText('not identified')).toHaveAttribute(
			'title',
			expect.stringMatching(/needs authentication/i)
		);
	});

	it('explains an exited holder for the current user\'s own socket', () => {
		render(SocketList, socketProps({ sockets: [socket({ uid: 1000 })], currentUid: 1000 }));

		expect(screen.getByText('not identified')).toHaveAttribute(
			'title',
			expect.stringMatching(/exited between the two reads/i)
		);
	});
});
