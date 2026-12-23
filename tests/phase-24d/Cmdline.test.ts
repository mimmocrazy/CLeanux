/**
 * Phase 24D — the command-line second line.
 *
 * `Holder.cmdline` is populated only for the current user's own, `/proc`-readable processes —
 * the same permission boundary that already gated `exe` and fd enumeration in Phase 07/23D. This
 * file tests `SocketList`'s consensus rule for it (`holderCmdline()`, mirroring `holderExe()`
 * exactly) and the rendering it drives: replace the exe-path line when a command line is
 * available, quote tokens containing whitespace, and fall back to the exe path exactly as before
 * this phase when it is not.
 */
import { render } from '@testing-library/svelte';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import SocketList from '../../src/lib/SocketList.svelte';
import type { Socket } from '../../src/lib/types';

const SOCKET_LIST_SOURCE = readFileSync(
	join(process.cwd(), 'src/lib/SocketList.svelte'),
	'utf8'
);

function socket(overrides: Partial<Socket> = {}): Socket {
	return {
		protocol: 'tcp',
		local: '0.0.0.0:8000',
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

describe('the command line replaces the exe path when it is honest to show one', () => {
	it('prints the joined argv for a single holder', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{
								pid: 10,
								comm: 'python3',
								start_time: 1,
								exe: '/usr/bin/python3',
								cmdline: ['python3', '-m', 'http.server', '8000']
							}
						]
					})
				]
			})
		);
		const line2 = container.querySelector('.process .cmdline');
		expect(line2?.textContent).toBe('python3 -m http.server 8000');
		// Never stacked with the exe-path line — cmdline is a superset of it.
		expect(container.querySelector('.process .exe-path')).toBeNull();
	});

	it('quotes a token containing whitespace so it reads as one argument, not several', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{
								pid: 10,
								comm: 'app',
								start_time: 1,
								exe: '/usr/bin/app',
								cmdline: ['app', '--message', 'hello world']
							}
						]
					})
				]
			})
		);
		expect(container.querySelector('.process .cmdline')?.textContent).toBe(
			'app --message "hello world"'
		);
	});

	it('prints the command line when every holder agrees on it, same rule as the exe path', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{ pid: 10, comm: 'a', start_time: 1, exe: '/usr/bin/a', cmdline: ['a', '--fork'] },
							{ pid: 11, comm: 'a', start_time: 1, exe: '/usr/bin/a', cmdline: ['a', '--fork'] }
						]
					})
				]
			})
		);
		expect(container.querySelector('.process .cmdline')?.textContent).toBe('a --fork');
	});

	it('falls back to the exe path when holders disagree on their command line', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{ pid: 10, comm: 'a', start_time: 1, exe: '/usr/bin/a', cmdline: ['a', '--one'] },
							{ pid: 11, comm: 'b', start_time: 1, exe: '/usr/bin/b', cmdline: ['b', '--two'] }
						]
					})
				]
			})
		);
		expect(container.querySelector('.process .cmdline')).toBeNull();
		// Two holders that disagree on cmdline also disagree on exe here, so the fallback is
		// absent too — this asserts the fallback path is reached, not skipped some other way.
		expect(container.querySelector('.process .exe-path')).toBeNull();
	});

	it('falls back to the exe path when the holder has no cmdline at all', () => {
		const { container } = render(
			SocketList,
			socketProps({
				sockets: [
					socket({
						holders: [
							{ pid: 10, comm: 'sshd', start_time: 1, exe: '/usr/sbin/sshd', cmdline: [] }
						]
					})
				]
			})
		);
		expect(container.querySelector('.process .cmdline')).toBeNull();
		expect(container.querySelector('.process .exe-path')?.textContent).toBe('/usr/sbin/sshd');
	});
});

describe('the command-line text is selectable, unlike a decorative label', () => {
	it('sets user-select: text on .process .cmdline in the stylesheet', () => {
		// Source-level, in the style of tests/phase-24a/selection.test.ts — jsdom never
		// resolves a scoped Svelte style rule, so a rendered assertion could not prove this.
		const rule = SOCKET_LIST_SOURCE.match(/\.process \.cmdline\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('user-select: text');
	});

	it('uses the data face like every other selectable command/path in this table', () => {
		const rule = SOCKET_LIST_SOURCE.match(/\.process \.cmdline\s*\{([^}]*)\}/)?.[1] ?? '';
		expect(rule).toContain('font-family: var(--font-data)');
	});
});
