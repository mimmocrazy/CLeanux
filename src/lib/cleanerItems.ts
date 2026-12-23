import { formatBytes } from './format';
import { listed, plural } from './sentence';
import type {
	CleanupCategory,
	CleanupItem,
	CleanupReport,
	DevCacheItem,
	DevCacheReport,
	FlatpakReport,
	LargeFileItem,
	LeftoverItem,
	LeftoverReport,
	ResidualPackage,
	SnapReport
} from './types';

/**
 * Phase 61C — Cleaner, the rules that do not need a component.
 *
 * The Cleaner's four scanned sub-tabs share one selection and one preview: a person ticks what
 * they want gone wherever they found it, and reviews all of it at once. What a delete is, though,
 * is still per category — each one is its own request, validated on its own by the backend. A
 * selection is therefore handed over as groups, one per category, and this module decides the
 * order they run in and what the preview has to say about them.
 */

export type CleanupSelectionItems = CleanupItem[] | DevCacheItem[] | LeftoverItem[] | LargeFileItem[];

/** One category's share of a selection: exactly the items ticked, nothing inferred. */
export interface CleanupGroup {
	category: CleanupCategory;
	items: CleanupSelectionItems;
}

/** The sentence-case name of each category, as the preview and its outcome messages say it. */
export const CATEGORY_TITLES: Record<CleanupCategory, string> = {
	cache: 'Application cache',
	trash: 'Trash',
	apt_archives: 'Downloaded package files (apt)',
	dnf_cache: 'Downloaded package files (dnf)',
	pacman_cache: 'Downloaded package files (pacman)',
	dev_cache: 'Developer environments',
	leftover_app_data: 'Leftover app data',
	large_files: 'Large files'
};

/** Only the package managers' own caches are owned by root, so only they go through polkit. */
export function needsAuthentication(category: CleanupCategory): boolean {
	return category === 'apt_archives' || category === 'dnf_cache' || category === 'pacman_cache';
}

/**
 * The order the preview lists the groups in and the deletes run in: everything the user owns
 * first, the categories that ask for a password last. A refused or cancelled authentication then
 * cannot stand between the user and the part of the selection that never needed one.
 */
export function deleteOrder(groups: CleanupGroup[]): CleanupGroup[] {
	return [...groups]
		.filter((group) => group.items.length > 0)
		.sort((a, b) => Number(needsAuthentication(a.category)) - Number(needsAuthentication(b.category)));
}

const sum = (items: { size_bytes: number }[]) => items.reduce((total, item) => total + item.size_bytes, 0);

export function packageFilesFor(report: CleanupReport): CleanupItem[] {
	return [...report.apt_archives, ...(report.dnf_cache ?? []), ...(report.pacman_cache ?? [])];
}

/*
 * Phase 64: a Cleaner tab's figures as one sentence under its title — "6.9 GB can be freed: 4.8 GB
 * cache and 1.2 GB trash." — because the slab beneath it already draws their proportions. `null`
 * until the tab's own scan has answered; a part that measured nothing is left out of the split.
 */
type Part = readonly [bytes: number, name: string];
const split = (parts: readonly Part[]) =>
	listed(parts.filter(([bytes]) => bytes > 0).map(([bytes, name]) => `${formatBytes(bytes)} ${name}`));

function freedLine(what: string, parts: readonly Part[]): string {
	const some = parts.filter(([bytes]) => bytes > 0);
	return some.length > 1 ? `${what}: ${split(some)}.` : `${what}.`;
}

/** System & Trash: what can be freed, by what it is. */
export function cacheLineFor(report: CleanupReport | null): string | null {
	if (report === null) return null;
	const packages = packageFilesFor(report);
	const total = sum([...report.cache, ...report.trash, ...packages]);
	if (total === 0) return 'Nothing to free here.';
	return freedLine(`${formatBytes(total)} can be freed`, [
		[sum(report.cache), 'cache'],
		[sum(report.trash), 'trash'],
		[sum(packages), 'package files']
	]);
}

/** Developer environments: what the walk found, ecosystem by ecosystem. */
export function devLineFor(report: DevCacheReport | null): string | null {
	if (report === null) return null;
	const all = [...report.rust, ...report.node, ...report.python];
	if (all.length === 0) return 'No build folders found.';
	return freedLine(`${formatBytes(sum(all))} in ${plural(all.length, 'build folder', 'build folders')}`, [
		[sum(report.rust), 'Rust'],
		[sum(report.node), 'Node.js'],
		[sum(report.python), 'Python']
	]);
}

/** Leftover app data: what no installed Snap or Flatpak claims. */
export function leftoversLineFor(report: LeftoverReport | null): string | null {
	if (report === null) return null;
	const all = [...report.snap, ...report.flatpak];
	if (all.length === 0) return 'No leftovers from uninstalled apps.';
	const from = report.snap.length === 0 ? 'Flatpak' : report.flatpak.length === 0 ? 'Snap' : 'Snap and Flatpak';
	return `${formatBytes(sum(all))} left behind by ${plural(all.length, 'uninstalled app', 'uninstalled apps')} from ${from}.`;
}

/** Large files: how much, how many, and the threshold they were found at. */
export function largeFilesLineFor(files: LargeFileItem[] | null, minSizeBytes: number): string | null {
	if (files === null) return null;
	const over = `over ${formatBytes(minSizeBytes)}`;
	if (files.length === 0) return `No files ${over}.`;
	return `${formatBytes(sum(files))} in ${plural(files.length, 'file', 'files')} ${over}.`;
}

/**
 * Packages: what snapd and flatpak keep after an update. A manager that has not answered yet is
 * left out rather than counted as nothing kept, and a runtime flatpak could not size makes the
 * figure a floor, which the sentence says.
 */
export function packagesLineFor(
	snap: SnapReport | null,
	flatpak: FlatpakReport | null,
	available: { snap: boolean; flatpak: boolean }
): string | null {
	const said: string[] = [];
	let kept = false;
	if (available.snap && snap !== null) {
		const n = snap.revisions.length;
		kept ||= n > 0;
		if (n > 0) said.push(`${formatBytes(snap.total_bytes)} in ${plural(n, 'old snap revision', 'old snap revisions')}`);
	}
	if (available.flatpak && flatpak !== null) {
		const refs = [...flatpak.user, ...flatpak.system];
		const sized = refs.filter((ref) => ref.size_bytes !== null) as { size_bytes: number }[];
		kept ||= refs.length > 0;
		if (refs.length > 0) {
			const floor = sized.length < refs.length ? 'at least ' : '';
			said.push(`${floor}${formatBytes(sum(sized))} in ${plural(refs.length, 'unused runtime', 'unused runtimes')}`);
		}
	}
	if (kept) {
		const line = listed(said);
		return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
	}
	const answered = (available.snap && snap !== null) || (available.flatpak && flatpak !== null);
	return answered ? 'Nothing old kept after an update.' : null;
}

/** Configs: what dpkg still holds for removed packages, and how many of them hold your edits. */
export function configsLineFor(packages: ResidualPackage[] | null): string | null {
	if (packages === null) return null;
	if (packages.length === 0) return 'No settings left behind by removed packages.';
	const bytes = packages.reduce((total, pkg) => total + pkg.bytes_on_disk, 0);
	const edited = packages.filter((pkg) => pkg.conffiles.some((file) => file.state === 'locally_modified')).length;
	const line = `${formatBytes(bytes)} of settings from ${plural(packages.length, 'removed package', 'removed packages')}.`;
	if (edited === 0) return line;
	return `${line} You edited ${packages.length === 1 ? 'them' : `${edited.toLocaleString('en-US')} of them`}, so look before purging.`;
}

/**
 * Phase 64 — what happens after one of these caches is deleted, for the ones whose owner is
 * known by the folder's name. A folder that is not here gets no note: guessing would be a promise.
 */
const AFTER_DELETING: Record<string, readonly string[]> = {
	'Downloaded again when needed': ['uv', 'pip', 'npm', 'yarn', 'pnpm', 'pypoetry', 'puppeteer', 'ms-playwright', 'Cypress', 'electron', 'electron-builder', 'node-gyp', 'huggingface', 'winetricks'],
	'Rebuilt as you browse': ['mozilla', 'firefox', 'google-chrome', 'chromium', 'BraveSoftware', 'microsoft-edge', 'vivaldi', 'opera', 'epiphany'],
	'Rebuilt as you build': ['go-build', 'ccache', 'sccache'],
	'Redrawn when you open a folder': ['thumbnails'],
	'Rebuilt when an app starts': ['fontconfig', 'mesa_shader_cache', 'mesa_shader_cache_db', 'gstreamer-1.0', 'babl', 'gegl-0.4']
};
const NOTE_BY_NAME = new Map(Object.entries(AFTER_DELETING).flatMap(([note, names]) => names.map((n) => [n, note] as const)));
export const afterDeleting = (cacheName: string): string | undefined => NOTE_BY_NAME.get(cacheName);
