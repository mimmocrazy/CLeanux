import { t, tn, number } from './i18n/index.svelte';
import { formatBytes } from './format';
import { plural } from './sentence';
import type { AppSource, InstalledApp } from './types';

/**
 * Phase 61C — Applications › Installed, the rules that do not need a component: which sources
 * the filter offers, what a search matches, and the page's headline figures. The shell owns
 * the filter bar (search and source live in the page header), the view owns the rows, and both
 * read the same answer from here so the "12 of 1,284" hint can never disagree with the list.
 */

export type SourceFilter = AppSource | 'all';

/** The order sources are offered in: the system's own package manager first. */
const SOURCES: AppSource[] = ['apt', 'dnf', 'pacman', 'snap', 'flatpak', 'brew'];

/** The name a person recognises, not the tool's. */
export function sourceLabel(source: AppSource): string {
	switch (source) {
		case 'apt':
			return 'APT';
		case 'snap':
			return 'Snap';
		case 'flatpak':
			return 'Flatpak';
		case 'dnf':
			return 'DNF';
		case 'pacman':
			return 'Pacman';
		case 'brew':
			return 'Homebrew';
	}
}

/** How many apps each source contributed — only the sources that contributed any. */
export function sourceCounts(apps: InstalledApp[]): { source: AppSource; count: number }[] {
	return SOURCES.map((source) => ({ source, count: apps.filter((app) => app.source === source).length })).filter(
		(entry) => entry.count > 0
	);
}

/**
 * The filter's options: "All sources" plus each source that is actually on this machine's list.
 * A source with nothing installed is not offered — a filter that can only ever show an empty
 * list is a dead end, the same reason Updates folds the managers a machine lacks.
 */
export function sourceOptions(apps: InstalledApp[]): { value: SourceFilter; label: string }[] {
	return [
		{ value: 'all', label: t('All sources') },
		...sourceCounts(apps).map(({ source, count }) => ({
			value: source,
			label: `${sourceLabel(source)} (${number(count)})`
		}))
	];
}

/** Search matches the name, what the uninstaller acts on (a package or app id), and what Homebrew says it is for. */
export function filterInstalled(apps: InstalledApp[], search: string, source: SourceFilter): InstalledApp[] {
	const needle = search.trim().toLowerCase();
	return apps.filter(
		(app) =>
			(source === 'all' || app.source === source) &&
			[app.name, app.identifier, app.brew?.description ?? ''].some((text) => text.toLowerCase().includes(needle))
	);
}

/**
 * The page's own sentence: how many apps, the space they take, and where they came from. Not every
 * source reports a size (a figure the backend could not read is `null`, never zero), so the total
 * says how many apps it covers when it does not cover all of them, and that Homebrew is still
 * being read while it is.
 */
export function installedLineFor(apps: InstalledApp[] | null, readingBrew = false): string | null {
	if (apps === null) return null;
	const more = readingBrew ? ` ${t('Reading Homebrew…')}` : '';
	if (apps.length === 0 && readingBrew) return more.trim();
	const total = plural(apps.length, 'application', 'applications');
	if (apps.length === 0) return `${total}.`;
	const sized = apps.filter((app) => app.size_bytes !== null);
	const bytes = formatBytes(sized.reduce((sum, app) => sum + (app.size_bytes ?? 0), 0));
	const size =
		sized.length === 0
			? ''
			: sized.length === apps.length
				? `, ${bytes}`
				: `, ${tn(sized.length, '{size} for the {n} that report a size|one', '{size} for the {n} that report a size', { size: bytes })}`;
	const from = sourceCounts(apps).map(({ source, count }) => `${number(count)} ${sourceLabel(source)}`);
	return `${total}${size}: ${from.join(', ')}.${more}`;
}

/** apt and dnf also remove whatever depends on a package, so what goes has to be asked first. */
export function needsRemovalCheck(app: InstalledApp): boolean {
	return app.source === 'apt' || app.source === 'dnf';
}

/** Why a Homebrew package cannot be uninstalled from here, by what brew already said about it. */
export function brewRefusal(app: InstalledApp): string | null {
	if (!app.brew) return null;
	if (app.brew.own) {
		return t('Homebrew needs your password to remove CLeanux, and can ask for it only in a terminal: {command}', {
			command: 'brew uninstall --cask cleanux'
		});
	}
	if (app.brew.needed_by.length > 0) {
		return t('Other packages need it: {names}.', { names: app.brew.needed_by.join(', ') });
	}
	if (app.brew.pinned) {
		return t('You pinned it in Homebrew. To let it go, run this in a terminal: {command}', {
			command: `brew unpin ${app.identifier}`
		});
	}
	return null;
}
