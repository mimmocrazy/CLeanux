import { t, tn } from './i18n/index.svelte';
import { listed } from './sentence';
import type { Holder, Socket } from './types';

/**
 * Phase 64 — the sockets of a scan, put in the order a person looks for them.
 *
 * `/proc/net` has one row per socket: a service that listens on IPv4 and IPv6 is two rows, and a
 * discovery daemon can be sixty. Here one port of one program is one row, and the rows are in four
 * groups: the main ports, the temporary ones, UDP, and the connections already open.
 *
 * Nothing is dropped. Every socket of the scan is in exactly one group, and its own row is one
 * press away.
 */

/** Where the temporary range starts on Linux (`net.ipv4.ip_local_port_range`, default 32768). */
export const TEMPORARY_FROM = 32_768;

export type Reach = { kind: 'here' | 'network' | 'address'; label: string };

/** One port of one program, whatever number of sockets it takes to hold it. */
export interface OpenPort {
	key: string;
	port: number;
	/** "TCP", "UDP" or "TCP and UDP". */
	protocol: string;
	sockets: Socket[];
	reach: Reach;
}

/** Everything one program holds in a group. */
export interface Program {
	key: string;
	/** Null when nobody could be named; the owner is still known. */
	name: string | null;
	holders: Holder[];
	sockets: Socket[];
	ports: OpenPort[];
	reach: Reach;
}

export interface PortGroups {
	main: OpenPort[];
	temporary: Program[];
	udp: Program[];
	connections: Program[];
}

/** `ADDRESS:PORT` as Rust's `SocketAddr` writes it; an IPv6 address is in brackets. */
export function splitAddress(address: string): { host: string; port: number } {
	const at = address.lastIndexOf(':');
	return { host: address.slice(0, at).replace(/^\[|\]$/g, ''), port: Number(address.slice(at + 1)) };
}

/** An IPv4 address carried by an IPv6 socket is the IPv4 address. */
const plain = (host: string) => host.replace(/^::ffff:(?=\d+\.)/i, '');
const isLoopback = (host: string) => host.startsWith('127.') || host === '::1';
/** Every address of the machine, or a multicast group any neighbour can send to. */
const isEverywhere = (host: string) => host === '0.0.0.0' || host === '::' || /^(22[4-9]|23\d)\./.test(host) || /^ff[0-9a-f]{2}:/i.test(host);

/**
 * Who can reach it, from the addresses it is bound to. It is what the program asked for: a
 * firewall can still say no, and this scan does not read one.
 */
export function reachOf(sockets: readonly Socket[]): Reach {
	const hosts = [...new Set(sockets.map((socket) => plain(splitAddress(socket.local).host)))];
	if (hosts.some(isEverywhere)) return { kind: 'network', label: t('Any network') };
	const outside = hosts.filter((host) => !isLoopback(host));
	if (outside.length === 0) return { kind: 'here', label: t('This computer') };
	return { kind: 'address', label: outside.length === 1 ? t('Via {address}', { address: outside[0] }) : t('Via {n} addresses', { n: outside.length }) };
}

const isTcp = (socket: Socket) => socket.protocol.startsWith('tcp');
const portOf = (socket: Socket) => splitAddress(socket.local).port;
/** Accepting, not connected: UDP has no listening state, so a UDP socket without a peer counts. */
const isOpen = (socket: Socket) => socket.remote === null && (!isTcp(socket) || socket.state === 'listen');
/** The processes when they are known, the owner when they are not. */
const heldBy = (socket: Socket) =>
	socket.holders.length > 0 ? socket.holders.map((holder) => holder.pid).sort((a, b) => a - b).join(',') : `uid ${socket.uid}`;
const programKey = (socket: Socket) =>
	`${socket.holders.length > 0 ? socket.holders[0].comm : socket.inode === 0 ? '?none' : '?'}/${socket.uid}`;

function collect<T>(items: readonly T[], keyOf: (item: T) => string): [string, T[]][] {
	const map = new Map<string, T[]>();
	for (const item of items) {
		const key = keyOf(item);
		const list = map.get(key);
		if (list) list.push(item);
		else map.set(key, [item]);
	}
	return [...map];
}

function openPorts(sockets: readonly Socket[]): OpenPort[] {
	return collect(sockets, (socket) => `${portOf(socket)}/${heldBy(socket)}`)
		.map(([key, held]) => {
			const kinds = [held.some(isTcp) ? 'TCP' : '', held.some((socket) => !isTcp(socket)) ? 'UDP' : ''];
			return { key, port: portOf(held[0]), protocol: listed(kinds.filter(Boolean)), sockets: held, reach: reachOf(held) };
		})
		.sort((a, b) => a.port - b.port || a.key.localeCompare(b.key));
}

export function holdersOf(sockets: readonly Socket[]): Holder[] {
	return [...new Map(sockets.flatMap((socket) => socket.holders).map((holder) => [holder.pid, holder])).values()];
}

/** One entry per program. The named ones first, by how much they hold; the rest at the end. */
function programs(sockets: readonly Socket[]): Program[] {
	return collect(sockets, programKey)
		.map(([key, held]) => ({
			key,
			name: held[0].holders[0]?.comm ?? null,
			holders: holdersOf(held),
			sockets: held,
			ports: openPorts(held),
			reach: reachOf(held)
		}))
		.sort(
			(a, b) =>
				Number(a.name === null) - Number(b.name === null) ||
				b.sockets.length - a.sockets.length ||
				a.key.localeCompare(b.key)
		);
}

export function groupPorts(sockets: readonly Socket[]): PortGroups {
	const open = sockets.filter(isOpen);
	const main = open.filter((socket) => isTcp(socket) && portOf(socket) < TEMPORARY_FROM);
	// A service that answers on the same number over UDP is one service, not two rows.
	const answered = new Set(main.map((socket) => `${portOf(socket)}/${heldBy(socket)}`));
	const both = (socket: Socket) => !isTcp(socket) && answered.has(`${portOf(socket)}/${heldBy(socket)}`);
	return {
		main: openPorts(open.filter((socket) => (isTcp(socket) ? portOf(socket) < TEMPORARY_FROM : both(socket)))),
		temporary: programs(open.filter((socket) => isTcp(socket) && portOf(socket) >= TEMPORARY_FROM)),
		udp: programs(open.filter((socket) => !isTcp(socket) && !both(socket))),
		connections: programs(sockets.filter((socket) => !isOpen(socket)))
	};
}

/** What a search looks at: the port, both addresses, the program, its command and its owner. */
export function matchesSearch(socket: Socket, search: string): boolean {
	const wanted = search.trim().toLowerCase();
	if (wanted === '') return true;
	return [
		socket.local,
		socket.remote,
		socket.protocol,
		socket.user,
		socket.registered_service,
		socket.dev_service,
		...socket.holders.flatMap((holder) => [holder.comm, String(holder.pid), holder.exe, holder.cmdline?.join(' ')])
	].some((text) => text?.toLowerCase().includes(wanted));
}

/** The first few numbers, and how many more there are: "3702, 5353 and 18 more". */
export function portNumbers(ports: readonly OpenPort[], shown = 2): string {
	const numbers = [...new Set(ports.map((port) => port.port))];
	const first = numbers.slice(0, shown).join(', ');
	return numbers.length > shown ? tn(numbers.length - shown, '{first} and {n} more|one', '{first} and {n} more|ports', { first }) : first;
}
