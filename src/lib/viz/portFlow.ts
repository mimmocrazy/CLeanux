import { t } from '../i18n/index.svelte';
import { holdersOf, type OpenPort, type Reach } from '../portGroups';
import { REST } from './appMosaic';

/**
 * Phase 64 — who has the main ports open, and who can reach them, as ribbons. Pure model and
 * geometry; `PortsFlow.svelte` draws it.
 *
 * One lane per program and reach, as thick as the number of ports in it. Programs are on the left,
 * the ones reachable from outside first, so the lanes hardly cross.
 */
export const PROGRAM_LIMIT = 7;

export interface FlowProgram {
	key: string;
	/** The program, or the owner when nobody could be named. */
	name: string;
	identified: boolean;
	ports: number;
	/** How many programs this stands for: more than one only for the last, folded one. */
	count: number;
}

export interface FlowReach {
	key: string;
	kind: Reach['kind'];
	ports: number;
}

export interface Lane {
	key: string;
	program: string;
	reach: string;
	ports: OpenPort[];
}

export interface PortFlow {
	programs: FlowProgram[];
	reaches: FlowReach[];
	lanes: Lane[];
}

const ORDER: Record<Reach['kind'], number> = { network: 0, address: 1, here: 2 };

/** One program whatever its processes; a port nobody could be named for goes by its owner. */
export function programOf(port: OpenPort): string {
	const [holder] = holdersOf(port.sockets);
	return holder ? holder.comm : `?${port.sockets[0].uid}`;
}

function ownerOf(port: OpenPort): string {
	const { user, uid } = port.sockets[0];
	return user ?? (uid === 0 ? 'root' : `uid ${uid}`);
}

export function portFlowFor(main: readonly OpenPort[], limit = PROGRAM_LIMIT): PortFlow {
	const held = new Map<string, OpenPort[]>();
	for (const port of main) held.set(programOf(port), [...(held.get(programOf(port)) ?? []), port]);
	const outward = (ports: readonly OpenPort[]) => Math.min(...ports.map((port) => ORDER[port.reach.kind]));
	const bySize = [...held].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
	// One program left over is not "1 more": it keeps its name.
	const kept = bySize.length > limit + 1 ? bySize.slice(0, limit) : bySize;
	const folded = bySize.slice(kept.length);

	const entries = kept
		.sort((a, b) => outward(a[1]) - outward(b[1]) || b[1].length - a[1].length || a[0].localeCompare(b[0]))
		.map(([key, ports]) => {
			const identified = !key.startsWith('?');
			return { key, ports, name: identified ? key : ownerOf(ports[0]), identified, count: 1 };
		});
	if (folded.length > 0) {
		const ports = folded.flatMap(([, list]) => list);
		entries.push({ key: REST, ports, name: t('{n} more', { n: folded.length }), identified: true, count: folded.length });
	}

	const reaches = new Map<string, FlowReach>();
	const lanes = new Map<string, Lane>();
	for (const { key, ports } of entries) {
		for (const port of [...ports].sort((a, b) => ORDER[a.reach.kind] - ORDER[b.reach.kind] || a.port - b.port)) {
			const { kind, label } = port.reach;
			const reach = reaches.get(label) ?? { key: label, kind, ports: 0 };
			reach.ports++;
			reaches.set(label, reach);
			const id = `${key}→${label}`;
			const lane = lanes.get(id) ?? { key: id, program: key, reach: label, ports: [] };
			lane.ports.push(port);
			lanes.set(id, lane);
		}
	}
	return {
		programs: entries.map(({ key, name, identified, count, ports }) => ({ key, name, identified, count, ports: ports.length })),
		reaches: [...reaches.values()].sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.key.localeCompare(b.key)),
		lanes: [...lanes.values()]
	};
}

export interface Span {
	y: number;
	h: number;
}

export interface FlowLayout {
	height: number;
	programs: Map<string, Span>;
	reaches: Map<string, Span>;
	/** Where each lane starts on the left and lands on the right; it is `h` thick all the way. */
	lanes: Map<string, { from: number; to: number; h: number }>;
}

/** Thin enough for many, never too thin for its numbers. */
const THINNEST = 28;
/** Room for two lines beside it: the owner, and that the program is not identified. */
const UNNAMED = 34;
const PER_PORT = 20;
const BETWEEN = 12;
const PLATE = 56;
/** The two-pixel seam between two colours that touch. */
export const SEAM = 2;

export function layPortFlow({ programs, reaches, lanes }: PortFlow): FlowLayout {
	const unnamed = new Set(programs.filter(({ identified }) => !identified).map(({ key }) => key));
	const thick = (lane: Lane) => Math.max(unnamed.has(lane.program) ? UNNAMED : THINNEST, Math.min(5, lane.ports.length) * PER_PORT);
	const stack = (list: Lane[]) => list.reduce((sum, lane) => sum + thick(lane), 0) + Math.max(0, list.length - 1) * SEAM;
	const left = programs.map(({ key }) => lanes.filter((lane) => lane.program === key));
	const right = reaches.map(({ key }) => lanes.filter((lane) => lane.reach === key));
	const plates = right.map((list) => Math.max(PLATE, stack(list)));
	const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);
	const leftHeight = sum(left.map(stack)) + Math.max(0, left.length - 1) * BETWEEN;
	const rightHeight = sum(plates) + Math.max(0, plates.length - 1) * BETWEEN;
	const height = Math.max(leftHeight, rightHeight);

	const layout: FlowLayout = { height, programs: new Map(), reaches: new Map(), lanes: new Map() };
	// The shorter side is spread over the height of the other: that is what bends the ribbons.
	const spread = (free: number, n: number) => (n > 1 ? BETWEEN + free / (n - 1) : 0);
	const leftGap = spread(height - leftHeight, left.length);
	let y = left.length === 1 ? (height - leftHeight) / 2 : 0;
	left.forEach((list, i) => {
		layout.programs.set(programs[i].key, { y, h: stack(list) });
		for (const lane of list) {
			layout.lanes.set(lane.key, { from: y, to: 0, h: thick(lane) });
			y += thick(lane) + SEAM;
		}
		y += leftGap - SEAM;
	});
	const rightGap = spread(height - rightHeight, right.length);
	y = right.length === 1 ? (height - rightHeight) / 2 : 0;
	right.forEach((list, i) => {
		layout.reaches.set(reaches[i].key, { y, h: plates[i] });
		let at = y + (plates[i] - stack(list)) / 2;
		for (const lane of list) {
			layout.lanes.get(lane.key)!.to = at;
			at += thick(lane) + SEAM;
		}
		y += plates[i] + rightGap;
	});
	return layout;
}

/** The numbers of a lane, as many as `fits` allows, then how many are left out. */
export function laneNumbers(ports: readonly OpenPort[], fits: (text: string) => boolean): string {
	const numbers = [...new Set(ports.map((port) => port.port))];
	for (let shown = numbers.length; shown > 0; shown--) {
		const text = numbers.slice(0, shown).join('  ') + (shown < numbers.length ? `  +${numbers.length - shown}` : '');
		if (fits(text)) return text;
	}
	return '';
}
