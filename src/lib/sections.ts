import { t } from './i18n/index.svelte';
import AppWindow from '@lucide/svelte/icons/app-window';
import Brush from '@lucide/svelte/icons/brush';
import Container from '@lucide/svelte/icons/container';
import HardDrive from '@lucide/svelte/icons/hard-drive';
import LayoutDashboard from '@lucide/svelte/icons/layout-dashboard';
import Plug from '@lucide/svelte/icons/plug';
import RefreshCw from '@lucide/svelte/icons/refresh-cw';
import Settings from '@lucide/svelte/icons/settings';

import type { TabId } from './types';

/**
 * The seven sections, in the order they are navigated.
 *
 * One list, because two places name a section and they must agree. The rail draws all seven;
 * the page header draws the one you are standing on — same word, same glyph, same order — and
 * before Phase 22D the labels were spelled out twice, in `NavRail`'s own `TABS` and in
 * `App.svelte`'s `TITLES`. Two lists that must match are one list plus a bug waiting for
 * somebody to rename a tab in one of them.
 *
 * The order is the navigation order and nothing else reads it as a ranking: Home first because
 * it is where the app opens, then the two that answer "what is on this machine", then the three
 * that change it, then Docker, which most machines do not have.
 */
/**
 * The three sections that hold more than one view. Phase 31's tree-nav rail draws a disclosure
 * on exactly these three and nowhere else — a folder for a section that has nothing under it
 * would be furniture, not navigation. `TabId`'s other four sections (Home, Disk usage, Ports,
 * Docker) stay flat rows.
 *
 * These three arrays were the header's `InnerTabs` segmented control's own private lists before
 * this phase — `App.svelte` and `NavRail.svelte` each naming the same three sub-views was
 * exactly the "two lists that must match" bug this file's own top comment warns about, just one
 * level down. They live here now so both readers agree by construction.
 */
export type ApplicationsSubTab = 'live' | 'installed' | 'startup' | 'services';
export type CleanerSubTab = 'packages' | 'cache' | 'dev' | 'leftovers' | 'bigfiles' | 'configs';
export type DockerSubTab = 'containers' | 'space';
export type UpdatesSubTab = 'system' | 'apt' | 'snap' | 'flatpak' | 'dnf' | 'pacman' | 'brew';

export const APPLICATIONS_SUBTABS: { id: ApplicationsSubTab; label: string }[] = [
	{ id: 'live', get label() { return t('Running'); } },
	{ id: 'installed', get label() { return t('Installed'); } },
	{ id: 'startup', get label() { return t('Startup'); } },
	{ id: 'services', get label() { return t('Services'); } }
];

export const CLEANER_SUBTABS: { id: CleanerSubTab; label: string }[] = [
	{ id: 'cache', get label() { return t('System & Trash'); } },
	{ id: 'dev', get label() { return t('Dev Environments'); } },
	{ id: 'leftovers', get label() { return t('Leftovers'); } },
	{ id: 'bigfiles', get label() { return t('Large Files'); } },
	{ id: 'packages', get label() { return t('Packages'); } },
	{ id: 'configs', get label() { return t('Configs'); } }
];

export const DOCKER_SUBTABS: { id: DockerSubTab; label: string }[] = [
	{ id: 'containers', get label() { return t('Containers'); } },
	{ id: 'space', get label() { return t('Reclaimable space'); } }
];

export const UPDATES_SUBTABS: { id: UpdatesSubTab; label: string }[] = [
	{ id: 'system', get label() { return t('System'); } },
	{ id: 'apt', label: 'Apt' },
	{ id: 'dnf', label: 'Dnf' },
	{ id: 'pacman', label: 'Pacman' },
	{ id: 'snap', label: 'Snap' },
	{ id: 'flatpak', label: 'Flatpak' },
	{ id: 'brew', label: 'Homebrew' }
];

export interface Section {
	id: TabId;
	label: string;
	icon: typeof LayoutDashboard;
}

export const SECTIONS: Section[] = [
	{ id: 'home', get label() { return t('Home'); }, icon: LayoutDashboard },
	{ id: 'applications', get label() { return t('Applications'); }, icon: AppWindow },
	{ id: 'disk', get label() { return t('Disk usage'); }, icon: HardDrive },
	{ id: 'cleaner', get label() { return t('Cleaner'); }, icon: Brush },
	{ id: 'updates', get label() { return t('Updates'); }, icon: RefreshCw },
	{ id: 'ports', get label() { return t('Ports'); }, icon: Plug },
	{ id: 'docker', get label() { return t('Docker'); }, icon: Container }
];

/** Not one of the seven: it is about the app, not the computer, so it stands apart at the rail's foot. */
export const SETTINGS: Section = { id: 'settings', get label() { return t('Settings'); }, icon: Settings };

/** The section you are standing on. Every `TabId` is one of these, so this always finds one. */
export function section(id: TabId): Section {
	return SECTIONS.find((entry) => entry.id === id) ?? SETTINGS;
}
