import { t, tn } from './i18n/index.svelte';
import { plural } from './sentence';
import type { AutostartEntry, StartupReport, Unit, UnitState } from './types';

/**
 * Phase 61C — Applications › Startup and › Services, the rules that do not need a component.
 *
 * The shell owns the filter bar (search, and the "cannot be changed" switch), the views own the
 * rows, and both read the same answer from here — so the header's figures, the filter's hidden
 * count and the list can never disagree.
 */

/** systemd's own spelling, including states this app does not model. */
export function stateLabel(state: UnitState): string {
	return typeof state === 'string' ? state : state.other;
}

/** Only a plain enabled/disabled unit has a switch systemd will honour. */
export function isChangeable(state: UnitState): boolean {
	return state === 'enabled' || state === 'disabled';
}

/** A unit is listed by default when the user can act on it, or when it is running right now. */
function listedByDefault(unit: Unit): boolean {
	return isChangeable(unit.state) || unit.active;
}

/** The spec's rule, mirrored from `AutostartEntry::applies_to` in the Rust crate. */
export function appliesToDesktop(entry: AutostartEntry, desktop: string): boolean {
	if (desktop === '') return true;
	const matches = (list: string[]) => list.some((d) => d.toLowerCase() === desktop.toLowerCase());

	if (entry.only_show_in.length > 0 && !matches(entry.only_show_in)) return false;
	return !matches(entry.not_show_in);
}

/** Login items by name, or by what they run — the command is the part that answers "what is this". */
export function filterAutostart(entries: AutostartEntry[], search: string): AutostartEntry[] {
	const needle = search.trim().toLowerCase();
	return entries
		.filter(
			(entry) =>
				needle === '' ||
				entry.name.toLowerCase().includes(needle) ||
				entry.exec.toLowerCase().includes(needle) ||
				entry.id.toLowerCase().includes(needle)
		)
		.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Units by name or description, slowest at the last boot first.
 *
 * Units that cannot be changed are hidden by default, not omitted: a desktop has a few hundred
 * unit files and most are `static`, so showing them first would bury the handful the user can
 * act on — but dropping them would misrepresent what is on the machine.
 */
export function filterUnits(units: Unit[], search: string, showUnchangeable: boolean): Unit[] {
	const needle = search.trim().toLowerCase();
	return units
		.filter((unit) => showUnchangeable || listedByDefault(unit))
		.filter(
			(unit) =>
				needle === '' || unit.id.toLowerCase().includes(needle) || unit.description.toLowerCase().includes(needle)
		)
		.sort((a, b) => (b.activation_ms ?? -1) - (a.activation_ms ?? -1) || a.id.localeCompare(b.id));
}

/** How many units the "cannot be changed" switch is hiding, across both scopes. */
export function hiddenUnitCount(report: StartupReport | null): number {
	if (report === null) return 0;
	return [...report.user_units, ...report.system_units].filter((unit) => !listedByDefault(unit)).length;
}

/** Login items: how many there are, how many are on, how many another desktop would run. */
export function startupLineFor(report: StartupReport | null): string | null {
	if (report === null) return null;
	const entries = report.autostart;
	if (entries.length === 0) return t('Nothing starts by itself when you log in.');
	const on = entries.filter((entry) => !entry.hidden).length;
	const elsewhere = entries.filter((entry) => !appliesToDesktop(entry, report.desktop)).length;
	const line = t('{on} of {all} on.', { on, all: plural(entries.length, 'login item', 'login items') });
	return elsewhere > 0
		? `${line} ${tn(elsewhere, '{n} is for another desktop and does not run here.', '{n} are for another desktop and do not run here.')}`
		: line;
}

/** Services: how many, how many running now, and how many come back by themselves. */
export function servicesLineFor(report: StartupReport | null): string | null {
	if (report === null) return null;
	const units = [...report.user_units, ...report.system_units];
	const running = units.filter((unit) => unit.active).length;
	const enabled = units.filter((unit) => unit.state === 'enabled').length;
	return t('{all}: {running} running now, {enabled} set to start by themselves.', {
		all: plural(units.length, 'service', 'services'),
		running,
		enabled
	});
}
