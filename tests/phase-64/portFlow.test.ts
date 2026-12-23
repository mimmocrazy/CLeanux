/**
 * Phase 64 — the picture of Ports: which program has a main port open, and who can reach it.
 */
import { fireEvent, render, screen, within } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import PortsFlow from '../../src/lib/PortsFlow.svelte';
import SocketList from '../../src/lib/SocketList.svelte';
import { groupPorts } from '../../src/lib/portGroups';
import type { Socket } from '../../src/lib/types';
import { REST } from '../../src/lib/viz/appMosaic';
import { SEAM, laneNumbers, layPortFlow, portFlowFor } from '../../src/lib/viz/portFlow';

let inode = 100;
const socket = (local: string, comm: string | null, uid = 1000): Socket =>
	({
		protocol: 'tcp', local, remote: null, state: 'listen', uid, user: uid === 0 ? 'root' : 'me', inode: (inode += 1),
		holders: comm ? [{ pid: inode, comm, start_time: 1, exe: null, cmdline: [] }] : [], registered_service: null, dev_service: null
	}) as Socket;
const SCAN = [
	socket('0.0.0.0:22', null, 0),
	socket('127.0.0.1:631', null, 0),
	socket('127.0.0.1:4321', 'node'),
	socket('0.0.0.0:5173', 'node'),
	socket('127.0.0.1:8000', 'python3')
];
const main = groupPorts(SCAN).main;
const many = (n: number) => groupPorts(Array.from({ length: n }, (_, i) => socket(`127.0.0.1:${3000 + i}`, `app${i}`))).main;

describe('the model', () => {
	it('has one lane per program and reach, and every main port in exactly one of them', () => {
		const flow = portFlowFor(main);
		const drawn = flow.lanes.flatMap((lane) => lane.ports.map((port) => port.port));
		expect(drawn.sort((a, b) => a - b)).toEqual([22, 631, 4321, 5173, 8000]);
		expect(flow.lanes).toHaveLength(5);
		expect(flow.programs.reduce((sum, { ports }) => sum + ports, 0)).toBe(main.length);
		expect(flow.reaches.reduce((sum, { ports }) => sum + ports, 0)).toBe(main.length);
	});

	it('puts what can be reached from outside first, on both sides', () => {
		const flow = portFlowFor(main);
		expect(flow.reaches.map(({ kind }) => kind)).toEqual(['network', 'here']);
		expect(flow.programs.at(-1)?.name).toBe('python3');
	});

	it('never guesses a program: a port nobody could be named for goes by its owner', () => {
		const root = portFlowFor(main).programs.find(({ name }) => name === 'root');
		expect(root).toMatchObject({ identified: false, ports: 2 });
	});

	it('folds what does not fit into one last ribbon, but never folds a single program', () => {
		expect(portFlowFor(many(8)).programs.map(({ key }) => key)).not.toContain(REST);
		const flow = portFlowFor(many(12));
		expect(flow.programs).toHaveLength(8);
		expect(flow.programs.at(-1)).toMatchObject({ key: REST, name: '5 more', count: 5, ports: 5 });
	});
});

describe('the geometry', () => {
	const inside = (h: number, spans: Iterable<{ y: number; h: number }>) => {
		let end = -Infinity;
		for (const span of spans) {
			expect(span.y).toBeGreaterThan(end);
			end = span.y + span.h;
		}
		expect(end).toBeLessThanOrEqual(h + 0.001);
	};

	it.each([1, 2, 5, 12, 40])('keeps the ends of %i programs apart and inside the picture', (n) => {
		const layout = layPortFlow(portFlowFor(many(n)));
		inside(layout.height, layout.programs.values());
		inside(layout.height, layout.reaches.values());
	});

	it('lands lanes beside each other with a seam, never on top of each other', () => {
		const flow = portFlowFor(main);
		const layout = layPortFlow(flow);
		for (const reach of flow.reaches) {
			const landed = flow.lanes.filter((lane) => lane.reach === reach.key).map((lane) => layout.lanes.get(lane.key)!);
			landed.slice(1).forEach((lane, i) => expect(lane.to).toBeCloseTo(landed[i].to + landed[i].h + SEAM));
		}
	});

	it('writes as many numbers as fit, then how many are left out', () => {
		const ports = many(4);
		expect(laneNumbers(ports, () => true)).toBe('3000  3001  3002  3003');
		expect(laneNumbers(ports, (text) => text.length < 17)).toBe('3000  3001  +2');
		expect(laneNumbers(ports, () => false)).toBe('');
	});
});

describe('the picture', () => {
	const mount = (props = {}) => render(PortsFlow, { main, tones: new Map(), ...props });

	it('answers first what can be reached from outside', () => {
		mount();
		expect(screen.getByRole('heading')).toHaveTextContent('2 of 5 main ports can be reached from outside');
	});

	it('says so when nothing can', () => {
		mount({ main: many(3) });
		expect(screen.getByRole('heading')).toHaveTextContent('All 3 main ports answer this computer only');
	});

	it('reads the program under the pointer, with its numbers and from where', () => {
		const { container } = mount({ hot: 'node' });
		expect(screen.getByRole('heading')).toHaveTextContent('node: 2 ports');
		expect(container).toHaveTextContent('5173 from any network; 4321 from this computer only');
	});

	it('does not pass an owner off as a program', () => {
		mount({ hot: '?0' });
		expect(screen.getByRole('heading')).toHaveTextContent('Not identified, run by root: 2 ports');
	});

	it('is hidden from assistive technology, which has the same facts in the list', () => {
		mount();
		expect(screen.getByTestId('ports-flow')).toHaveAttribute('aria-hidden', 'true');
	});
});

describe('the picture and the list', () => {
	it('light each other up, in the same colour', async () => {
		render(SocketList, { sockets: SCAN, currentUid: 1000, onRequestFree: vi.fn() });
		const list = within(screen.getByRole('region', { name: 'Main ports' }));
		const row = list.getByText('5173').closest<HTMLElement>('[data-program]')!;
		expect(row.dataset.program).toBe('node');
		expect(row.querySelector('.swatch')).not.toBeNull();

		await fireEvent.pointerEnter(row);
		expect(screen.getByRole('heading', { name: 'node: 2 ports' })).toBeInTheDocument();
		expect(list.getByText('4321').closest('[data-program]')).toHaveClass('hot');
		expect(list.getByText('8000').closest('[data-program]')).not.toHaveClass('hot');
	});

	it('go away together when a search leaves no main port', () => {
		render(SocketList, { sockets: SCAN, currentUid: 1000, onRequestFree: vi.fn(), search: 'nothing-like-this' });
		expect(screen.queryByTestId('ports-flow')).toBeNull();
	});
});
