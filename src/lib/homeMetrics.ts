/**
 * The Home dashboard's pure computations, kept out of `HomeView.svelte` on purpose.
 *
 * Every function here reads only its arguments — no `$state`, no store, no `invoke` — so each
 * one is testable with a plain `expect(...)`, the same way `format.ts`'s functions are. The
 * component still owns *when* these run (as `$derived` bindings) and where their inputs come
 * from (raw `$state` for the CPU history and filesystem list, the shared scan stores for the
 * cleanup/update reports); this module only ever receives values, never reaches for them.
 */

import { t, number } from './i18n/index.svelte';
import { packageFilesFor } from './cleanerItems';
import type { CleanupReport, Filesystem, UpdateReport } from './types';

/**
 * A flat SVG polyline over the CPU history, 0–100 on each axis: `x` spread evenly across the
 * window, `y` the usage clamped into range and flipped (SVG's origin is top-left). Not a
 * smoothed curve — this is measured data, not an illustration.
 */
export function graphPointsFor(cpuHistory: number[]): string {
	if (cpuHistory.length <= 1) {
		return '';
	}
	return cpuHistory
		.map((value, index) => {
			const x = (index / (cpuHistory.length - 1)) * 100;
			const y = 30 - (Math.min(100, Math.max(0, value)) / 100) * 30;
			return `${x.toFixed(1)},${y.toFixed(1)}`;
		})
		.join(' ');
}

/**
 * `graphPointsFor`'s polyline, closed down to the baseline so the sparkline can carry a faint
 * area fill under it.
 *
 * Takes `points`, not `cpuHistory` — derived from `graphPointsFor`'s own output rather than
 * recomputed from the same history, so the two can never disagree about where the line is.
 */
export function graphAreaFor(points: string): string {
	return points ? `0,30 ${points} 100,30` : '';
}

/**
 * The newest sample's coordinates, marked with a dot: on a scrolling graph, "now" is the point
 * that matters and the eye should not have to find the right-hand edge to locate it.
 */
export function graphEndFor(cpuHistory: number[]): { x: number; y: number } | null {
	if (cpuHistory.length < 2) {
		return null;
	}
	const value = Math.min(100, Math.max(0, cpuHistory[cpuHistory.length - 1]));
	return { x: 100, y: 30 - (value / 100) * 30 };
}

/** Bytes per cleanup category, so the card can break the total down instead of asserting it. */
export interface CleanupParts {
	cache: number;
	trash: number;
	packages: number;
}

export function cleanupPartsFor(report: CleanupReport | null): CleanupParts | null {
	if (report === null) {
		return null;
	}
	const total = (items: { size_bytes: number }[]) =>
		items.reduce((sum, item) => sum + item.size_bytes, 0);
	return {
		cache: total(report.cache),
		trash: total(report.trash),
		packages: total(packageFilesFor(report))
	};
}

export function cleanupBytesFor(parts: CleanupParts | null): number | null {
	return parts === null ? null : parts.cache + parts.trash + parts.packages;
}

/** Each category's bytes as a fraction of the total, for the hub card's stacked bar. `null`
 *  when there is nothing to show a proportion of. */
export function cleanupSegmentsFor(
	parts: CleanupParts | null,
	bytes: number | null
): CleanupParts | null {
	if (parts === null || bytes === null || bytes <= 0) {
		return null;
	}
	return {
		cache: parts.cache / bytes,
		trash: parts.trash / bytes,
		packages: parts.packages / bytes
	};
}

/** Shared by the Home breakdown, navigation counts and exported report. */
export const UPDATE_MANAGERS = [
	{ key: 'system', get name() { return t('System'); }, items: 'system' },
	{ key: 'apt', name: 'APT', items: 'apt' },
	{ key: 'dnf', name: 'DNF', items: 'dnf' },
	{ key: 'pacman', name: 'Pacman', items: 'pacman' },
	{ key: 'snap', name: 'Snap', items: 'snaps' },
	{ key: 'flatpak', name: 'Flatpak', items: 'flatpaks' },
	{ key: 'brew', name: 'Homebrew', items: 'brew' }
] as const;

type Manager = (typeof UPDATE_MANAGERS)[number]['key'];
export type UpdateParts = Partial<Record<Manager, number>>;

export function updatePartsFor(report: UpdateReport | null): UpdateParts | null {
	if (report === null) return null;
	const counts: UpdateParts = {};
	for (const { key, items } of UPDATE_MANAGERS) {
		if (report[`${key}_error`]) continue;
		if (items === 'system') {
			// One image: there is one thing to do, or nothing.
			const image = report.system;
			if (image) counts.system = image.ready !== null || image.offered !== null ? 1 : 0;
			continue;
		}
		// A pinned package stays at its version on purpose: it is not waiting for anything.
		const entries = items === 'brew' ? report.brew?.filter((u) => !u.pinned) : report[items];
		// Older reports omit newer sources. A non-empty listing is itself evidence of a source.
		if (entries?.length || (entries && report[`${key}_available`] !== false)) {
			counts[key] = entries.length;
		}
	}
	return counts;
}

export function failedUpdateManagers(report: UpdateReport | null): string[] {
	return UPDATE_MANAGERS.filter(({ key }) => report?.[`${key}_error`]).map(({ name }) => name);
}

export function updatesCountFor(parts: UpdateParts | null): number | null {
	return parts === null ? null : Object.values(parts).reduce((total, count) => total + count, 0);
}

/** Each manager's share of pending updates, for the hub card's stacked bar. */
export function updateSegmentsFor(parts: UpdateParts | null, count: number | null): UpdateParts | null {
	if (parts === null || count === null || count <= 0) return null;
	return Object.fromEntries(Object.entries(parts).map(([key, value]) => [key, value / count]));
}

/**
 * Which mounted filesystem the Disk card leads with: `/`, else `/home`, else `/var`, which is what
 * the disk of an image-based system is called, else the largest one that was actually measured.
 * `null` when nothing on the machine reported a size at all.
 */
export function primaryFilesystemFor(filesystems: Filesystem[] | null): Filesystem | null {
	const measured = (filesystems ?? []).filter((fs) => fs.capacity !== null);
	if (measured.length === 0) {
		return null;
	}
	return (
		measured.find((fs) => fs.mount_point === '/') ??
		measured.find((fs) => fs.mount_point === '/home') ??
		measured.find((fs) => fs.mount_point === '/var') ??
		[...measured].sort(
			(a, b) => (b.capacity?.total_bytes ?? 0) - (a.capacity?.total_bytes ?? 0)
		)[0]
	);
}

/** Why the Disk card has nothing to show, for the three ways that can happen. */
export function diskEmptyReasonFor(filesystems: Filesystem[] | null): string {
	if (filesystems === null) {
		return t('Could not read the mount table.');
	}
	if (filesystems.length === 0) {
		return t('No ordinary filesystem to report.');
	}
	return t('No filesystem reported its size. The Disk tab lists them.');
}

/**
 * Phase 61D.3 — how far back a history chart reaches, for the label under its left edge.
 *
 * Derived from the samples actually held and the interval they were taken at, never a fixed
 * "60 s": a window of 12 readings five seconds apart spans 55 seconds, not 60, and claiming
 * more would be claiming readings nobody took. `null` below two samples (no span to speak of);
 * while paused there is no interval to multiply by, so it counts readings instead.
 */
export function historySpanLabel(samples: number, intervalMs: number): string | null {
	if (samples < 2) return null;
	if (intervalMs <= 0) return t('{n} readings ago', { n: samples });
	const seconds = Math.round(((samples - 1) * intervalMs) / 1000);
	if (seconds < 120) return t('{n} s ago', { n: seconds });
	return t('{n} min ago', { n: Math.round(seconds / 60) });
}

/** The polling interval as the Home card's "Interval" stat prints it. */
export function intervalLabel(intervalMs: number): string {
	if (intervalMs <= 0) return t('Paused');
	const seconds = intervalMs / 1000;
	return seconds < 60 ? `${number(Number(seconds.toFixed(1)))} s` : `${number(Number((seconds / 60).toFixed(1)))} min`;
}

/**
 * Columns for the per-core chart: one per core, folded onto a second row past 24 so a
 * 64-thread machine still draws columns wide enough to read.
 */
export function coreColumnsFor(count: number): number {
	if (count <= 0) return 1;
	return count > 24 ? Math.ceil(count / 2) : count;
}

/** The busiest core's load, ignoring cores with no reading; `null` when none has one. */
export function busiestCoreFor(perCore: readonly (number | null)[]): number | null {
	let busiest: number | null = null;
	for (const value of perCore) {
		if (value !== null && Number.isFinite(value) && (busiest === null || value > busiest)) busiest = value;
	}
	return busiest;
}

/**
 * Where memory goes, in kilobytes, for the Memory card's three-part bar: in use, page cache the
 * kernel hands back on demand, and untouched.
 *
 * All three come from `/proc/meminfo` figures already in the summary, and they add up to the
 * total by construction: in use is `total − available` (the figure the card headlines), cache
 * is `available − free`, free is `free`. The cache share is clamped at zero, because a summary
 * where free exceeds available is a torn read, not negative cache. `null` with no total.
 */
export interface MemoryComposition {
	usedKb: number;
	cacheKb: number;
	freeKb: number;
	totalKb: number;
}

export function memoryCompositionFor(
	totalKb: number,
	availableKb: number,
	freeKb: number
): MemoryComposition | null {
	if (!(totalKb > 0)) return null;
	const available = Math.min(Math.max(availableKb, 0), totalKb);
	const free = Math.min(Math.max(freeKb, 0), available);
	return {
		usedKb: totalKb - available,
		cacheKb: Math.max(0, available - free),
		freeKb: free,
		totalKb
	};
}
