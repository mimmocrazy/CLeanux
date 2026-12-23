/**
 * Phase 64: the order of the Ports list. One port of one program is one row, the main ports come
 * first, and every socket of the scan is in exactly one group.
 */
import { describe, expect, it } from 'vitest';
import { groupPorts, matchesSearch, portNumbers, reachOf, splitAddress } from '../../src/lib/portGroups';
import type { Socket } from '../../src/lib/types';

let inode = 0;
const holder = (pid: number, comm: string) => ({ pid, comm, start_time: 1, exe: null, cmdline: [] });
const socket = (protocol: string, local: string, more: Partial<Socket> = {}): Socket =>
	({ protocol, local, remote: null, state: protocol.startsWith('udp') ? 'close' : 'listen', uid: 1000, user: null, inode: (inode += 1), holders: [], registered_service: null, dev_service: null, ...more }) as Socket;

describe('an address', () => {
	it('splits at the port, brackets and scopes included', () => {
		expect(splitAddress('0.0.0.0:22')).toEqual({ host: '0.0.0.0', port: 22 });
		expect(splitAddress('[fe80::1%2]:546')).toEqual({ host: 'fe80::1%2', port: 546 });
	});

	it.each([
		[['127.0.0.1:1', '[::1]:1'], 'here', 'This computer'],
		[['127.0.0.53:53'], 'here', 'This computer'],
		[['[::ffff:127.0.0.1]:63342'], 'here', 'This computer'],
		[['127.0.0.1:1', '0.0.0.0:1'], 'network', 'Any network'],
		[['[::]:22'], 'network', 'Any network'],
		[['239.255.255.250:3702'], 'network', 'Any network'],
		[['[ff02::c]:3702'], 'network', 'Any network'],
		[['100.64.0.7:46410'], 'address', 'Via 100.64.0.7'],
		[['127.0.0.1:9', '10.0.0.2:9', '10.0.0.3:9'], 'address', 'Via 2 addresses']
	])('%j is reachable from: %s', (locals, kind, label) => {
		expect(reachOf(locals.map((local) => socket('tcp', local)))).toEqual({ kind, label });
	});
});

describe('the groups', () => {
	const node = [holder(10, 'node')];
	const wsdd = [holder(20, 'python3')];
	const scan = [
		socket('tcp6', '[::]:22', { uid: 0 }),
		socket('tcp', '0.0.0.0:22', { uid: 0 }),
		socket('tcp', '127.0.0.53:53', { uid: 991 }),
		socket('udp', '127.0.0.53:53', { uid: 991 }),
		socket('tcp', '127.0.0.1:5173', { holders: node }),
		socket('tcp', '127.0.0.1:41000', { holders: node }),
		socket('tcp', '127.0.0.1:40000', { holders: node }),
		...[1, 2, 3].map(() => socket('udp', '239.255.255.250:3702', { holders: wsdd })),
		socket('udp', '0.0.0.0:50001', { holders: wsdd }),
		socket('udp', '0.0.0.0:41641', { uid: 0 }),
		socket('tcp', '10.0.0.2:5000', { holders: node, remote: '1.1.1.1:443', state: 'established' }),
		socket('tcp', '10.0.0.2:5001', { inode: 0, uid: 0, remote: '1.1.1.1:443', state: 'time_wait' })
	];
	const groups = groupPorts(scan);

	it('puts the main ports first, in order, one row for IPv4, IPv6 and UDP together', () => {
		expect(groups.main.map(({ port, protocol, sockets }) => [port, protocol, sockets.length])).toEqual([
			[22, 'TCP', 2],
			[53, 'TCP and UDP', 2],
			[5173, 'TCP', 1]
		]);
	});

	it('gives the temporary ports and UDP one entry per program, the unnamed last', () => {
		expect(groups.temporary.map(({ name, ports }) => [name, ports.map(({ port }) => port)])).toEqual([['node', [40000, 41000]]]);
		expect(groups.udp.map(({ name, sockets, ports }) => [name, sockets.length, ports.length])).toEqual([['python3', 4, 2], [null, 1, 1]]);
	});

	it('keeps what is connected, or closing, apart from what is open', () => {
		expect(groups.connections.map(({ name, sockets }) => [name, sockets.length])).toEqual([['node', 1], [null, 1]]);
	});

	it('loses no socket and shows none twice', () => {
		const shown = [
			...groups.main.flatMap((entry) => entry.sockets),
			...[...groups.temporary, ...groups.udp].flatMap((entry) => entry.ports.flatMap((port) => port.sockets)),
			...groups.connections.flatMap((entry) => entry.sockets)
		];
		expect(shown).toHaveLength(scan.length);
		expect(new Set(shown)).toEqual(new Set(scan));
	});

	it('does not merge one number held by two programs', () => {
		const two = groupPorts([socket('tcp', '127.0.0.1:80', { holders: node }), socket('tcp', '10.0.0.2:80', { holders: wsdd })]);
		expect(two.main).toHaveLength(2);
	});

	it('counts the numbers it leaves out', () => {
		expect(portNumbers(groups.temporary[0].ports)).toBe('40000, 41000');
		expect(portNumbers(groups.temporary[0].ports, 1)).toBe('40000 and 1 more');
	});
});

describe('the search', () => {
	const one = socket('tcp', '127.0.0.1:5173', { holders: [holder(10, 'node')], dev_service: 'Vite', user: 'sam' });
	it.each([['5173', true], ['NODE', true], ['vite', true], [' sam ', true], ['127.0', true], ['', true], ['nginx', false]])('%j: %s', (text, found) => {
		expect(matchesSearch(one, text)).toBe(found);
	});
});
