/**
 * Phase 24D — the dev-convention badge.
 *
 * `socket.dev_service` and `socket.registered_service` are mutually exclusive by construction
 * (see `tests/phase-24d/dev_services.rs`'s `no_dev_service_port_is_also_iana_registered`), and
 * this file asserts the frontend honours that split visually: a registration keeps the existing
 * plain-text "registered for X" line, a dev convention gets a second, clearly separate badge
 * worded as a guess, and a socket with neither renders no service line at all.
 */
import { render } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';

import SocketList from '../../src/lib/SocketList.svelte';
import type { Socket } from '../../src/lib/types';

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '0.0.0.0:3000',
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

describe('the dev-convention badge is its own, separate claim', () => {
	it('renders a badge worded as a convention, not a registration', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ dev_service: 'Node/React dev server' })] })
		);
		// Phase 64: said in the same place as a registration, in different words, never as one.
		const line = container.querySelector('.port .meta .service');
		expect(line?.textContent).toBe('commonly used for Node/React dev server');
		expect(line?.textContent).not.toMatch(/registered/);
	});

	it('never appears alongside the registered-service line on the same socket', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [socket({ registered_service: 'IPP', dev_service: 'Node/React dev server' })]
			})
		);
		// A Socket carrying both is not producible by the Rust layer (mutual exclusion is
		// enforced there), but the template's own {:else if} guards it too: this asserts the
		// template picks one, not that it merges them.
		const lines = [...container.querySelectorAll('.port .meta .service')].map((line) => line.textContent);
		expect(lines).toEqual(['registered for IPP']);
	});

	it('renders no service line when neither field is set', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ registered_service: null, dev_service: null })] })
		);
		// Phase 61D: the protocol and state share the muted line, so it always exists — the service
		// part of it is what must be absent.
		expect(container.querySelector('.port .meta .service')).toBeNull();
	});

	it('carries a pointer explaining the badge is a guess, not proof', () => {
		const { container } = render(
			SocketList,
			socketProps({ sockets: [socket({ dev_service: 'Redis' })] })
		);
		const badge = container.querySelector('.port .meta .service');
		expect(badge?.getAttribute('title')).toMatch(/not.*proof/i);
	});
});
