import { groupPorts } from './portGroups';
import { formatBytes } from './format';
import { cleanupBytesFor, cleanupPartsFor, updatePartsFor } from './homeMetrics';
import { listed, plural } from './sentence';
import { isPhased, isReady } from './types';
import type {
	CleanupReport,
	ContainerListing,
	DiskScanSummary,
	Filesystem,
	InstalledApp,
	ProcessListing,
	Reclaimable,
	SocketScan,
	StartupReport,
	UpdateReport
} from './types';

/**
 * The header's figures (the line under the title, and the tab counts) from what the shared stores
 * already hold. Pure, so the rules are pinned without mounting the shell.
 *
 * The same honesty rule as the rail's figures (`railFigures.ts`): nothing is invented. A store
 * that has not answered yields no sentence at all, never a zero; a tab count of zero is left
 * blank, because "0" beside a tab reads as a to-do. Once a reading exists, "nothing" is a
 * measured fact and the sentence says it.
 */

/** What the list calls an application: the user's own, corrected by hand, not the system's. */
const appsOpen = (listing: ProcessListing, overrides: Record<string, boolean>) =>
	listing.groups.filter((group) => !(overrides[group.key] ?? group.is_system)).length;

/** Applications › Running: how much is open. What it uses is the picture's own headline. */
export function runningLineFor(listing: ProcessListing | null, overrides: Record<string, boolean> = {}): string | null {
	if (listing === null) return null;
	const processes = listing.groups.reduce((sum, group) => sum + group.processes.length, 0);
	return `${plural(appsOpen(listing, overrides), 'app', 'apps')} open, ${plural(processes, 'process', 'processes')} in all.`;
}

/**
 * Ports: how many main ports are open, then every socket there is. How many another machine could
 * reach is what the picture under it says.
 */
export function portsLineFor(scan: SocketScan | null): string | null {
	if (scan === null) return null;
	const { total } = scan.summary;
	const { main } = groupPorts(scan.sockets);
	return `${plural(main.length, 'main port', 'main ports')} open, ${plural(total, 'socket', 'sockets')} in all.`;
}

/** What the Disk view last measured, as it reports it to the shell. */
export interface DiskReport {
	summary: DiskScanSummary | null;
	complete: boolean;
}

/**
 * Disk usage: what the last walk of the chosen folder measured, then what is left on `/` — the
 * second from the mount table, which needs no scan. A walk that was cancelled says "at least"
 * rather than passing a partial total off as the whole.
 */
export function diskLineFor(filesystems: Filesystem[] | null, report: DiskReport | null): string | null {
	const said: string[] = [];
	const summary = report?.summary ?? null;
	if (summary !== null) {
		const size = `${report?.complete ? '' : 'At least '}${formatBytes(summary.disk_bytes)}`;
		said.push(`${size} measured in ${plural(summary.entries_seen, 'item', 'items')}.`);
	}
	const root = Array.isArray(filesystems) ? filesystems.find((fs) => fs.mount_point === '/') : undefined;
	const capacity = root?.capacity ?? null;
	if (capacity !== null && capacity.total_bytes > 0) {
		said.push(`${formatBytes(capacity.available_bytes)} free of ${formatBytes(capacity.total_bytes)} on this disk.`);
	}
	return said.length > 0 ? said.join(' ') : null;
}

/**
 * Docker: how many containers are running and how many are not, and what a cleanup could free. A
 * volume the daemon reported no size for is counted beside that figure, never folded into it as
 * zero.
 */
export function dockerLineFor(listing: ContainerListing | null, reclaimable: Reclaimable | null): string | null {
	const said: string[] = [];
	if (listing !== null) {
		const containers = listing.stacks.flatMap((stack) => stack.containers);
		const running = containers.filter((c) => c.state === 'running' || c.state === 'restarting').length;
		said.push(
			containers.length === 0
				? 'No containers on this machine.'
				: `${running.toLocaleString('en-US')} of ${plural(containers.length, 'container', 'containers')} running.`
		);
	}
	if (reclaimable !== null) {
		const bytes = reclaimableBytes(reclaimable);
		const unknown = reclaimable.sizes_unknown;
		said.push(
			`${formatBytes(bytes)} can be freed${unknown > 0 ? `, plus ${plural(unknown, 'item', 'items')} of unknown size` : ''}.`
		);
	}
	return said.length > 0 ? said.join(' ') : null;
}

export type UpdatesManager = 'apt' | 'snap' | 'flatpak' | 'dnf' | 'pacman';

/**
 * Updates: what the open manager's tab lists, split the way its list splits it. A manager that is
 * not installed, or whose own scan failed, says nothing here — its section says why, and "no
 * updates" would read as "up to date".
 */
export function updatesLineFor(report: UpdateReport | null, manager: UpdatesManager): string | null {
	if (report === null) return null;
	const waiting = (n: number, one: string, many: string, from: string) =>
		n === 0 ? `Nothing to update from ${from}.` : `${plural(n, one, many)} to update.`;

	if (manager === 'apt') {
		if (!report.apt_available || report.apt_error) return null;
		const ready = report.apt.filter((u) => isReady(u.status)).length;
		const phased = report.apt.filter((u) => isPhased(u.status)).length;
		const held = report.apt.length - ready - phased;
		const split = [
			ready > 0 ? `${ready.toLocaleString('en-US')} ready` : '',
			phased > 0 ? `${phased.toLocaleString('en-US')} still rolling out` : '',
			held > 0 ? `${held.toLocaleString('en-US')} held back` : ''
		].filter(Boolean);
		const total = plural(report.apt.length, 'package', 'packages');
		return report.apt.length === 0 ? waiting(0, '', '', 'apt') : `${total} to update: ${listed(split)}.`;
	}
	if (manager === 'snap') {
		if (!report.snap_available || report.snap_error) return null;
		const next = report.snap_schedule.next;
		return `${waiting(report.snaps.length, 'snap', 'snaps', 'snap')}${next ? ` snapd refreshes by itself next: ${next}.` : ''}`;
	}
	if (manager === 'flatpak') {
		if (!report.flatpak_available || report.flatpak_error) return null;
		const system = report.flatpaks.filter((u) => u.installation !== 'user').length;
		const line = waiting(report.flatpaks.length, 'Flatpak', 'Flatpaks', 'Flatpak');
		return system > 0 ? `${line} ${system.toLocaleString('en-US')} system-wide, which ${system === 1 ? 'asks' : 'ask'} for your password.` : line;
	}
	if (manager === 'dnf') {
		if (!report.dnf_available || report.dnf_error || !report.dnf) return null;
		return waiting(report.dnf.length, 'package', 'packages', 'dnf');
	}
	if (!report.pacman_available || report.pacman_error || !report.pacman) return null;
	return waiting(report.pacman.length, 'package', 'packages', 'pacman');
}

type TabCount = { count: string; countLabel: string };

/**
 * Applications sub-tabs: what each one lists, once its store has answered — running apps,
 * installed applications, login items, and systemd units.
 */
export function applicationsTabCounts(
	listing: ProcessListing | null,
	installed: InstalledApp[] | null = null,
	startup: StartupReport | null = null,
	overrides: Record<string, boolean> = {}
): Partial<Record<'live' | 'installed' | 'startup' | 'services', TabCount>> {
	const out: Partial<Record<'live' | 'installed' | 'startup' | 'services', TabCount>> = {};
	const count = (n: number, one: string, many: string): TabCount => {
		const figure = n.toLocaleString('en-US');
		return { count: figure, countLabel: `${figure} ${n === 1 ? one : many}` };
	};

	const apps = listing ? appsOpen(listing, overrides) : 0;
	if (apps > 0) out.live = count(apps, 'app running', 'apps running');
	if (installed && installed.length > 0) out.installed = count(installed.length, 'application installed', 'applications installed');
	if (startup) {
		if (startup.autostart.length > 0) out.startup = count(startup.autostart.length, 'login item', 'login items');
		const units = startup.user_units.length + startup.system_units.length;
		if (units > 0) out.services = count(units, 'service', 'services');
	}
	return out;
}

/** Updates sub-tabs: each manager's pending count, from the one updates scan. */
type UpdateCounts = Partial<Record<UpdatesManager, { count: string; countLabel: string }>>;

export function updatesTabCounts(report: UpdateReport | null): UpdateCounts {
	const counts = updatePartsFor(report);
	if (!counts) return {};
	const out: UpdateCounts = {};
	for (const id of Object.keys(counts) as UpdatesManager[]) {
		const count = counts[id] ?? 0;
		if (count > 0) out[id] = { count: String(count), countLabel: plural(count, 'update', 'updates') };
	}
	return out;
}

/** Cleaner sub-tabs: System & Trash carries what its scan found to free. */
export function cleanerTabCounts(report: CleanupReport | null): Partial<Record<'cache', { count: string; countLabel: string }>> {
	const bytes = cleanupBytesFor(cleanupPartsFor(report));
	if (bytes === null || bytes <= 0) return {};
	const value = formatBytes(bytes);
	return { cache: { count: value, countLabel: `${value} can be freed` } };
}

/** What Docker could give back, in bytes it knows of. */
function reclaimableBytes(reclaimable: Reclaimable): number {
	return (
		reclaimable.volumes.reduce((sum, volume) => sum + (volume.size_bytes ?? 0), 0) +
		reclaimable.images.reduce((sum, image) => sum + image.exclusive_bytes, 0) +
		reclaimable.build_cache.reclaimable_bytes
	);
}

/** Docker sub-tabs: how many containers there are, and what a cleanup could free. */
export function dockerTabCounts(
	listing: ContainerListing | null,
	reclaimable: Reclaimable | null
): Partial<Record<'containers' | 'space', { count: string; countLabel: string }>> {
	const out: ReturnType<typeof dockerTabCounts> = {};
	const containers = listing?.stacks.reduce((sum, stack) => sum + stack.containers.length, 0) ?? 0;
	if (containers > 0) {
		out.containers = { count: containers.toLocaleString('en-US'), countLabel: plural(containers, 'container', 'containers') };
	}
	const bytes = reclaimable ? reclaimableBytes(reclaimable) : 0;
	if (bytes > 0) out.space = { count: formatBytes(bytes), countLabel: `${formatBytes(bytes)} can be freed` };
	return out;
}

/** Lays per-tab counts over a static tab list, leaving tabs without a figure untouched. */
export function withCounts<T extends string>(
	tabs: { id: T; label: string }[],
	counts: Partial<Record<string, { count: string; countLabel: string }>>
): { id: T; label: string; count?: string; countLabel?: string }[] {
	return tabs.map((tab) => ({ ...tab, ...counts[tab.id] }));
}
