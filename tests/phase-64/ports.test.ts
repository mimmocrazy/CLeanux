/**
 * Phase 64 — the Ports list as it is read: the main ports first, then everything else in groups,
 * with the open connections folded away until somebody asks for them.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import SocketList from '../../src/lib/SocketList.svelte';
import type { Socket } from '../../src/lib/types';

let inode = 100;
const holder = (pid: number, comm: string) => ({ pid, comm, start_time: 1, exe: null, cmdline: [] });
const socket = (protocol: string, local: string, more: Partial<Socket> = {}): Socket =>
	({ protocol, local, remote: null, state: protocol.startsWith('udp') ? 'close' : 'listen', uid: 1000, user: 'me', inode: (inode += 1), holders: [], registered_service: null, dev_service: null, ...more }) as Socket;

const node = [holder(10, 'node')];
const firefox = [holder(30, 'firefox')];
const SCAN = [
	socket('tcp', '127.0.0.1:40000', { holders: node }),
	socket('tcp', '127.0.0.1:41000', { holders: node }),
	socket('udp', '0.0.0.0:5353', { holders: firefox }),
	socket('tcp', '127.0.0.1:5173', { holders: node }),
	socket('tcp', '0.0.0.0:22', { uid: 0, user: 'root', registered_service: 'ssh' }),
	socket('tcp', '10.0.0.2:5000', { holders: firefox, remote: '1.1.1.1:443', state: 'established' }),
	socket('tcp', '10.0.0.2:5001', { holders: firefox, remote: '9.9.9.9:443', state: 'established' })
];

const mount = (props = {}) => render(SocketList, { sockets: SCAN, currentUid: 1000, onRequestFree: vi.fn(), ...props });
const group = (name: string) => screen.getByRole('region', { name });

describe('the Ports list', () => {
	it('goes from the main ports to the connections, one open and the others a line each', () => {
		const { container } = mount();

		expect(container.querySelectorAll('.headers')).toHaveLength(1);
		expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual(['Main ports', 'Temporary ports', 'UDP ports', 'Open connections']);
		expect([...group('Main ports').querySelectorAll('.port .line1')].map((cell) => cell.textContent?.trim())).toEqual(['22', '5173']);
	});

	it('keeps the connections closed, and says how many there are', async () => {
		mount();
		const opener = within(group('Open connections')).getByRole('button', { name: 'Open connections' });

		expect(opener).toHaveAttribute('aria-expanded', 'false');
		expect(group('Open connections').querySelector('.fold-count')?.textContent).toBe('2');
		expect(within(group('Open connections')).queryByRole('listitem')).toBeNull();

		await fireEvent.click(opener);
		expect(opener).toHaveAttribute('aria-expanded', 'true');
		expect(within(group('Open connections')).getAllByRole('listitem')).toHaveLength(1);
	});

	it('says who is in a closed section, and stops saying it once the rows do', async () => {
		mount();
		const section = group('Temporary ports');

		expect(section.querySelector('.fold-note')?.textContent).toBe('node');
		await fireEvent.click(within(section).getByRole('button', { name: 'Temporary ports' }));
		expect(section.querySelector('.fold-note')).toBeNull();
		expect(section.querySelectorAll('.headers')).toHaveLength(1);
	});

	it('gives a program with several ports one row, which opens to each of them', async () => {
		mount();
		const temporary = group('Temporary ports');
		await fireEvent.click(within(temporary).getByRole('button', { name: 'Temporary ports' }));
		expect(within(temporary).getAllByRole('listitem')).toHaveLength(1);

		await fireEvent.click(within(temporary).getByRole('button', { expanded: false }));
		expect(temporary.textContent).toContain('40000');
		expect(temporary.textContent).toContain('41000');
		expect(temporary.querySelectorAll('.row.nested')).toHaveLength(2);
	});

	it('opens what a search finds, and drops the groups it does not', () => {
		mount({ search: '9.9.9.9' });

		expect(screen.getAllByRole('region').map((region) => region.getAttribute('aria-label'))).toEqual(['Open connections']);
		expect(group('Open connections').textContent).toContain('9.9.9.9');
		expect(group('Open connections').textContent).not.toContain('1.1.1.1');
	});

	it('says so when a search finds nothing', () => {
		mount({ search: 'nothing-like-this' });

		expect(screen.getByText('Nothing matches “nothing-like-this”.')).toBeInTheDocument();
	});
});
