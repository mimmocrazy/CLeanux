import { t, tn } from './i18n/index.svelte';
import type { Plain } from './i18n/index.svelte';
import { formatBytes } from './format';
import { listed, plural } from './sentence';
import type {
	CleanupCategory,
	CleanupItem,
	CleanupReport,
	DevCacheItem,
	DevCacheReport,
	BrewCleanup,
	BrewCleanupItem,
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
	get cache() { return t('Application cache'); },
	get trash() { return t('Trash'); },
	get apt_archives() { return t('Downloaded package files (apt)'); },
	get dnf_cache() { return t('Downloaded package files (dnf)'); },
	get pacman_cache() { return t('Downloaded package files (pacman)'); },
	get dev_cache() { return t('Developer environments'); },
	get leftover_app_data() { return t('Leftover app data'); },
	get large_files() { return t('Large files'); }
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
	if (total === 0) return t('Nothing to free here.');
	return freedLine(t('{size} can be freed', { size: formatBytes(total) }), [
		[sum(report.cache), t('cache')],
		[sum(report.trash), t('trash')],
		[sum(packages), t('package files')]
	]);
}

/** Developer environments: what the walk found, ecosystem by ecosystem. */
export function devLineFor(report: DevCacheReport | null): string | null {
	if (report === null) return null;
	const all = [...report.rust, ...report.node, ...report.python];
	if (all.length === 0) return t('No build folders found.');
	return freedLine(t('{size} in {items}', { size: formatBytes(sum(all)), items: plural(all.length, 'build folder', 'build folders') }), [
		[sum(report.rust), 'Rust'],
		[sum(report.node), 'Node.js'],
		[sum(report.python), 'Python']
	]);
}

/** Leftover app data: what no installed Snap or Flatpak claims. */
export function leftoversLineFor(report: LeftoverReport | null): string | null {
	if (report === null) return null;
	const all = [...report.snap, ...report.flatpak];
	if (all.length === 0) {
		// With a source left unread, "no leftovers" is more than is known.
		return report.unread?.length ? null : t('No leftovers from uninstalled apps.');
	}
	const from = report.snap.length === 0 ? 'Flatpak' : report.flatpak.length === 0 ? 'Snap' : t('Snap and Flatpak');
	return t('{size} left behind by {apps} from {from}.', {
		size: formatBytes(sum(all)),
		apps: plural(all.length, 'uninstalled app', 'uninstalled apps'),
		from
	});
}

/** Large files: how much, how many, and the threshold they were found at. */
export function largeFilesLineFor(files: LargeFileItem[] | null, minSizeBytes: number): string | null {
	if (files === null) return null;
	const least = formatBytes(minSizeBytes);
	if (files.length === 0) return t('No files over {least}.', { least });
	return t('{size} in {files} over {least}.', { size: formatBytes(sum(files)), files: plural(files.length, 'file', 'files'), least });
}

/**
 * Packages: what snapd, flatpak and Homebrew keep after an update. A manager that has not answered yet is
 * left out rather than counted as nothing kept, and a runtime flatpak could not size makes the
 * figure a floor, which the sentence says.
 */
export function packagesLineFor(
	snap: SnapReport | null,
	flatpak: FlatpakReport | null,
	available: { snap: boolean; flatpak: boolean; brew?: boolean },
	brew: BrewCleanup | null = null
): string | null {
	const said: string[] = [];
	let kept = false;
	if (available.snap && snap !== null) {
		const n = snap.revisions.length;
		kept ||= n > 0;
		if (n > 0) said.push(t('{size} in {items}', { size: formatBytes(snap.total_bytes), items: plural(n, 'old snap revision', 'old snap revisions') }));
	}
	if (available.flatpak && flatpak !== null) {
		const refs = [...flatpak.user, ...flatpak.system];
		const sized = refs.filter((ref) => ref.size_bytes !== null) as { size_bytes: number }[];
		kept ||= refs.length > 0;
		if (refs.length > 0) {
			const figures = { size: formatBytes(sum(sized)), items: plural(refs.length, 'unused runtime', 'unused runtimes') };
			said.push(sized.length < refs.length ? t('at least {size} in {items}', figures) : t('{size} in {items}', figures));
		}
	}
	if (available.brew && brew !== null) {
		const sized = brew.items.filter((item) => item.size_bytes !== null) as { size_bytes: number }[];
		kept ||= brew.items.length > 0;
		if (brew.items.length > 0) {
			const figures = { size: formatBytes(sum(sized)), items: plural(brew.items.length, 'Homebrew leftover', 'Homebrew leftovers') };
			said.push(sized.length < brew.items.length ? t('at least {size} in {items}', figures) : t('{size} in {items}', figures));
		}
	}
	if (kept) {
		const line = listed(said);
		return `${line.charAt(0).toUpperCase()}${line.slice(1)}.`;
	}
	const answered = (available.snap && snap !== null) || (available.flatpak && flatpak !== null) || (available.brew === true && brew !== null);
	return answered ? t('Nothing old kept after an update.') : null;
}

/** Configs: what dpkg still holds for removed packages, and how many of them hold your edits. */
export function configsLineFor(packages: ResidualPackage[] | null): string | null {
	if (packages === null) return null;
	if (packages.length === 0) return t('No settings left behind by removed packages.');
	const bytes = packages.reduce((total, pkg) => total + pkg.bytes_on_disk, 0);
	const edited = packages.filter((pkg) => pkg.conffiles.some((file) => file.state === 'locally_modified')).length;
	const line = t('{size} of settings from {packages}.', {
		size: formatBytes(bytes),
		packages: plural(packages.length, 'removed package', 'removed packages')
	});
	if (edited === 0) return line;
	return `${line} ${packages.length === 1 ? t('You edited them, so look before purging.') : tn(edited, 'You edited {n} of them, so look before purging.|one', 'You edited {n} of them, so look before purging.')}`;
}

/**
 * Phase 64 — what happens after one of these caches is deleted, for the ones whose owner is
 * known by the folder's name. A folder that is not here gets no note: guessing would be a promise.
 */
const AFTER_DELETING = {
	'Downloaded again when needed': ['uv', 'pip', 'npm', 'yarn', 'pnpm', 'pypoetry', 'puppeteer', 'ms-playwright', 'Cypress', 'electron', 'electron-builder', 'node-gyp', 'huggingface', 'winetricks'],
	'Rebuilt as you browse': ['mozilla', 'firefox', 'google-chrome', 'chromium', 'BraveSoftware', 'microsoft-edge', 'vivaldi', 'opera', 'epiphany'],
	'Rebuilt as you build': ['go-build', 'ccache', 'sccache'],
	'Redrawn when you open a folder': ['thumbnails'],
	'Rebuilt when an app starts': ['fontconfig', 'mesa_shader_cache', 'mesa_shader_cache_db', 'gstreamer-1.0', 'babl', 'gegl-0.4']
} satisfies Partial<Record<Plain, readonly string[]>>;
const NOTE_BY_NAME = new Map(
	Object.entries(AFTER_DELETING).flatMap(([note, names]) => names.map((n) => [n, note as keyof typeof AFTER_DELETING] as const))
);
export function afterDeleting(cacheName: string): string | undefined {
	const note = NOTE_BY_NAME.get(cacheName);
	return note && t(note);
}

const BREW_KINDS: Record<BrewCleanupItem['kind'], () => string> = {
	oldVersion: () => t('Old version'),
	download: () => t('Download'),
	log: () => t('Log'),
	brokenLink: () => t('Broken link'),
	emptyFolder: () => t('Empty folder'),
	other: () => t('Other')
};

export const brewKindLabel = (item: BrewCleanupItem): string => BREW_KINDS[item.kind]();

/** What a person calls it: `jq 1.7` for a version, the file's own name without brew's hash. */
export function brewItemName(item: BrewCleanupItem): string {
	const parts = item.path.split('/').filter(Boolean);
	if (item.kind === 'oldVersion' && parts.length > 1) return parts.slice(-2).join(' ');
	const last = parts.at(-1) ?? item.path;
	return last.replace(/^[0-9a-f]{64}--/, '');
}
