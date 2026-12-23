import type { Container, StatsSample } from '../types';
import { rowsOf, type TileRow } from './treemap';

/**
 * Phase 64 — the running containers as crates in a yard, each as large as the memory or the
 * processor it uses, in the colour of its image. Pure model; `ContainerYard.svelte` draws it.
 */
export type YardMetric = 'memory' | 'cpu';

export interface Crate {
	id: string;
	name: string;
	image: string;
	/** Null until it has been measured. */
	value: number | null;
	/** The room it takes in the picture. */
	size: number;
}

export interface Yard {
	crates: Crate[];
	total: number;
	/** How many have a figure for this metric. */
	measured: number;
}

/** A crate that uses next to nothing is still there: it never takes less than this. */
const SMALLEST_SHARE = 0.004;

const valueOf = (sample: StatsSample | undefined, metric: YardMetric) =>
	(metric === 'memory' ? sample?.memory_bytes : sample?.cpu_percent) ?? null;

/** `level`: the figures are still coming in, so every crate is equal and none carries one. */
export function yardFor(running: readonly Container[], samples: Readonly<Record<string, StatsSample>>, metric: YardMetric, level = false): Yard {
	const values = running.map((container) => (level ? null : valueOf(samples[container.id], metric)));
	const total = values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
	const least = total * SMALLEST_SHARE;
	return {
		crates: running.map(({ id, name, image }, i) => ({
			id,
			name,
			image,
			value: values[i],
			size: total > 0 ? Math.max(values[i] ?? 0, least) : 1
		})),
		total,
		measured: values.filter((value) => value !== null).length
	};
}

/** The images, the most used first: those get a colour of their own, up to `limit`. */
export function imagesOf(containers: readonly Container[], limit = 7): string[] {
	const seen = new Map<string, number>();
	for (const { image } of containers) seen.set(image, (seen.get(image) ?? 0) + 1);
	return [...seen].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([image]) => image);
}

/** What a name starts with in every crate says nothing: "shop-api", "shop-db" are "api", "db". */
export function shortNames(names: readonly string[]): string[] {
	if (names.length < 2) return [...names];
	let common = names.reduce((a, b) => {
		let i = 0;
		while (i < a.length && a[i] === b[i]) i++;
		return a.slice(0, i);
	});
	common = common.slice(0, Math.max(common.lastIndexOf('-'), common.lastIndexOf('_')) + 1);
	return names.map((name) => name.slice(common.length) || name);
}

/** A name that does not fit loses its replica number, then its first parts, which its neighbours
    share, then its end. It never comes down to a bare number, which names nothing. */
export function fitName(name: string, fits: (text: string) => boolean): string {
	if (fits(name)) return name;
	const plain = name.replace(/[-_]\d+$/, '');
	if (plain !== name && plain !== '') return fitName(plain, fits);
	const cut = name.search(/[-_](?=.)/);
	if (cut >= 0) return fitName(name.slice(cut + 1), fits);
	for (let n = name.length - 1; n > 3; n--) {
		const short = `${name.slice(0, n)}…`;
		if (fits(short)) return short;
	}
	return '';
}

/** How far the longest-drawn large crate is from a square. */
function stretch(rows: readonly TileRow[], sizes: readonly number[], w: number, h: number): number {
	const total = sizes.reduce((sum, size) => sum + size, 0) || 1;
	let rest = total;
	let worst = 1;
	for (const { down, ids } of rows) {
		const sum = ids.reduce((all, i) => all + sizes[i], 0);
		const part = rest > 0 ? sum / rest : 0;
		for (const i of ids) {
			const share = sum > 0 ? sizes[i] / sum : 0;
			const [a, b] = down ? [w * part, h * share] : [w * share, h * part];
			if (sizes[i] / total > 0.04 && a > 0 && b > 0) worst = Math.max(worst, a / b, b / a);
		}
		if (down) w -= w * part;
		else h -= h * part;
		rest -= sum;
	}
	return worst;
}

/** Keeps the rows it has while they still make readable crates, so nothing reshuffles each second. */
export function steadyRows(before: TileRow[] | null, sizes: readonly number[], w: number, h: number): TileRow[] {
	const fresh = rowsOf(sizes, w, h);
	if (!before || before.reduce((n, row) => n + row.ids.length, 0) !== sizes.length) return fresh;
	return stretch(before, sizes, w, h) > Math.max(4, stretch(fresh, sizes, w, h) * 2) ? fresh : before;
}
