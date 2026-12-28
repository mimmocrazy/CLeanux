<script lang="ts">
	import { t } from './lib/i18n/index.svelte';
	import { onMount, untrack } from 'svelte';
	import { fade } from 'svelte/transition';
	import { Construction, Download } from '@lucide/svelte';
	import { invoke } from '@tauri-apps/api/core';
	import CleanupConfirmDialog from './lib/CleanupConfirmDialog.svelte';
	import CleanerStage from './lib/CleanerStage.svelte';
	import CleanupView from './lib/CleanupView.svelte';
	import { rememberSlab } from './lib/DiskSlab.svelte';
	import DiskView, { type DiskViewReport } from './lib/DiskView.svelte';
	import DockerView from './lib/DockerView.svelte';
	import DpkgView from './lib/DpkgView.svelte';
	import EmptyState from './lib/EmptyState.svelte';
	import HomeView from './lib/HomeView.svelte';
	import InnerTabs from './lib/InnerTabs.svelte';
	import InstalledView from './lib/InstalledView.svelte';
	import Loader from './lib/Loader.svelte';
	import NavRail from './lib/NavRail.svelte';
	import PageHeader from './lib/PageHeader.svelte';
	import ProcessList from './lib/ProcessList.svelte';
	import Titlebar from './lib/Titlebar.svelte';
	import PackagesView from './lib/PackagesView.svelte';
	import PortsView from './lib/PortsView.svelte';
	import PurgeConfirmDialog from './lib/PurgeConfirmDialog.svelte';
	import ResizeHandles from './lib/ResizeHandles.svelte';
	import SettingsView from './lib/SettingsView.svelte';
	import StartupView from './lib/StartupView.svelte';
	import UpdatesView from './lib/UpdatesView.svelte';
	import FilterBar from './lib/FilterBar.svelte';
	import Select from './lib/Select.svelte';
	import RefreshInterval from './lib/RefreshInterval.svelte';
	import Switch from './lib/Switch.svelte';
	import WelcomeModal from './lib/WelcomeModal.svelte';
	import ToastProvider from './lib/ToastProvider.svelte';
	import {
		APPLICATIONS_SUBTABS,
		CLEANER_SUBTABS,
		DOCKER_SUBTABS,
		UPDATES_SUBTABS,
		section,
		type ApplicationsSubTab,
		type CleanerSubTab,
		type DockerSubTab,
		type UpdatesSubTab
	} from './lib/sections';
	import { cleanupOrchestration } from './lib/stores/cleanupOrchestration.svelte';
	import { preferences } from './lib/stores/preferences.svelte';
	import { appHistory } from './lib/stores/appHistory.svelte';
	import { processRefresh } from './lib/stores/processRefresh.svelte';
	import { railFiguresFor } from './lib/railFigures';
	import {
		applicationsTabCounts,
		cleanerTabCounts,
		diskLineFor,
		runningLineFor,
		portsLineFor,
		updatesAskFirst,
		updatesLineFor,
		dockerLineFor,
		dockerTabCounts,
		updatesTabCounts,
		withCounts
	} from './lib/headerFigures';
	import {
		cleanupScan,
		devCacheScan,
		largeFilesScan,
		leftoversScan,
		distro,
		dockerListing,
		dockerReclaimable,
		dockerStatus,
		filesystemsScan,
		flatpakScan,
		brewCleanupScan,
		brewAppsScan,
		installedAppsScan,
		installedAppsSoFar,
		packageManagers,
		portsScan,
		resetScanStores,
		snapScan,
		startupAvailability,
		startupScan,
		updatesAvailability,
		updatesScan
	} from './lib/stores/scans.svelte';
	import { filterInstalled, installedLineFor, sourceOptions, type SourceFilter } from './lib/installedApps';
	import { filterAutostart, filterUnits, hiddenUnitCount, servicesLineFor, startupLineFor } from './lib/startupItems';
	import {
		cacheLineFor,
		configsLineFor,
		devLineFor,
		largeFilesLineFor,
		leftoversLineFor,
		packagesLineFor
	} from './lib/cleanerItems';
	import SizeThresholdFilter from './lib/SizeThresholdFilter.svelte';
	import { leaveBoot } from './lib/boot';
	import { handleZoomKey, uiScale } from './lib/stores/uiScale.svelte';
	import { windowChrome } from './lib/stores/windowChrome.svelte';
	import { exportSystemReport } from './lib/systemReport';
	import { toasts } from './lib/toasts.svelte';
	import type { Distro, ManagerAvailability, Preferences, SortColumn, TabId } from './lib/types';
	import ScreenFailure from './lib/ScreenFailure.svelte';

	let tab = $state<TabId>('home');

	/**
	 * The section you are standing on: its word and its glyph, from the one list the rail also
	 * draws from. `TITLES` used to be spelled out here and the same seven labels again inside
	 * `NavRail`, which is two places to rename a tab and one place to forget.
	 */
	const current = $derived(section(tab));

	/**
	 * The Configs tab's residual-config purge is dpkg-specific. Gated on the three families
	 * *confirmed* unsupported (Fedora/Arch/openSUSE) rather than on "not Debian", on purpose:
	 * `Unknown` means this crate didn't recognise the machine's `ID`/`ID_LIKE`, which is not
	 * the same claim as "this machine has no dpkg" — a Debian derivative this parser doesn't
	 * yet know about should still get the real view, which degrades to an honest scan error
	 * (Phase 42) if dpkg genuinely isn't there, rather than a blanket "coming soon" that would
	 * misinform a dpkg-based user. Before the first `detect_distro` probe resolves this also
	 * renders the real view — swapping to "coming soon" and back on the common case would
	 * flash and reflow for most users on every launch.
	 */
	const configsUnsupported = $derived(
		distro.probed &&
			(distro.distro.family === 'Fedora' ||
				distro.distro.family === 'Arch' ||
				distro.distro.family === 'OpenSuse')
	);

	let applicationsTab = $state<ApplicationsSubTab>('live');
	/** Running: one row per app, or one per process. Per session — a view, not a preference. */
	let groupByApp = $state(true);
	/** Installed: the header's search and source filter, kept apart from Running's search. */
	let installedSearch = $state('');
	let installedSource = $state<SourceFilter>('all');
	let startupSearch = $state('');
	let servicesSearch = $state('');
	let showUnchangeable = $state(false);
	let cleanerTab = $state<CleanerSubTab>('cache');
	let updatesTab = $state<UpdatesSubTab>('apt');
	let dockerTab = $state<DockerSubTab>('containers');

	/**
	 * One lookup beside `SECTIONS`, rather than the 25-line `{#if tab === …}` chain this
	 * replaces. Every one is a function: two sections say something different depending on which
	 * inner tab is open, and all of them follow the language, which can change while this is mounted.
	 */
	const SUBTITLES: Record<TabId, () => string> = {
		home: () => '',
		applications: () => {
			if (applicationsTab === 'live') {
				return t('What is running now, grouped by app. Nothing is quit until you choose to.');
			}
			if (applicationsTab === 'installed') {
				return t('Every application your package managers know about. Nothing is uninstalled until you confirm.');
			}
			if (applicationsTab === 'startup') {
				return t('What runs at login. Reading this list needs no authentication.');
			}
			return t('systemd units in your session and at boot. Reading this list needs no authentication.');
		},
		cleaner: () => {
			switch (cleanerTab) {
				case 'packages':
					return t('What your package managers keep after an update. Nothing is removed without your confirmation.');
				case 'cache':
					return t('Nothing is deleted without a preview and your confirmation.');
				case 'dev':
					return t('Build and cache directories left behind by Node.js, Rust and Python projects. Nothing is deleted without a preview and your confirmation.');
				case 'leftovers':
					return t('Per-app data left behind by Snap and Flatpak apps you removed. Nothing is deleted without a preview and your confirmation.');
				case 'bigfiles':
					return t('Your own files at or above the selected size. Nothing is deleted without a preview and your confirmation.');
				default:
					return t('Packages you removed but never purged. Nothing is purged without your confirmation.');
			}
		},
		updates: () =>
			t('Check for updates across your package managers. Installing system updates requires authentication.'),
		ports: () =>
			t("What is listening, and which process holds it. Looking needs no authentication; naming another user's process does."),
		disk: () => t('Where the space actually went. Measuring reads only what you can already read; deleting is limited to your home folder.'),
		docker: () =>
			t('Containers, live CPU and memory, and what Docker is holding on to. Nothing is removed without a preview and your confirmation.'),
		settings: () => t('How CLeanux looks and which language it speaks. Every choice applies at once.')
	};

	// Before the screen changes and while the outgoing slab is still laid out: Home and the Cleaner
	// draw the same slab, and the one that opens carries on from where the other one was.
	$effect.pre(() => {
		void tab;
		untrack(rememberSlab);
	});

	/** What the open section holds, measured; `null` until its own scan has answered. */
	const figures = $derived.by(() => {
		if (tab === 'cleaner') return cleanerLine;
		if (tab === 'disk') return diskLineFor(filesystemsScan.result, diskReport);
		if (tab === 'ports') return portsLineFor(portsScan.result);
		if (tab === 'updates') return updatesLineFor(updatesScan.result, updatesTab);
		if (tab === 'docker') return dockerLineFor(dockerListing.result, dockerReclaimable.result);
		if (tab !== 'applications') return null;
		if (applicationsTab === 'live') return runningLineFor(processRefresh.listing, preferences.current.system_overrides);
		if (applicationsTab === 'installed') return installedLineFor(installedAppsSoFar(), brewAppsScan.result === null && brewAppsScan.pending);
		if (applicationsTab === 'startup') return startupLineFor(startupScan.result);
		return servicesLineFor(startupScan.result);
	});
	/** What the section will never do behind your back, said after its figures. */
	const promise = $derived.by(() => {
		if (tab === 'cleaner') return cleanerTab === 'configs' ? t('Nothing is purged until you confirm.') : t('Nothing is deleted until you confirm.');
		if (tab === 'disk') return t('Deleting is limited to your home folder.');
		if (tab === 'updates') return updatesAskFirst(updatesScan.result, updatesTab) ? t('Nothing is installed until you confirm.') : '';
		if (tab === 'docker') return t('Nothing is removed until you confirm.');
		if (tab === 'applications' && applicationsTab === 'live') return t('Nothing is closed until you confirm.');
		if (tab === 'applications' && applicationsTab === 'installed') return t('Nothing is uninstalled until you confirm.');
		return '';
	});
	const subtitle = $derived.by(() => {
		if (figures) return promise ? `${figures} ${promise}` : figures;
		return SUBTITLES[tab]();
	});

	/** Which sections put a segmented control in the header's second row. */
	const hasInnerTabs = $derived(
		tab === 'applications' ||
			tab === 'cleaner' ||
			tab === 'updates' ||
			(tab === 'docker' && dockerStatus.result?.availability === 'ready')
	);
	const hasFilters = $derived(
		tab === 'applications' ||
			tab === 'ports' ||
			(tab === 'cleaner' && cleanerTab === 'bigfiles')
	);

	/** Phase 61B: what the rail shows beside its rows — only what a scan already found. */
	const railFigures = $derived(
		railFiguresFor({
			cleanup: cleanupScan.result,
			updates: updatesScan.result,
			docker: dockerListing.result
		})
	);

	/**
	 * Phase 61B: the Updates tabs a machine can use come first; the managers it does not have
	 * fold under "not on this system" instead of five tabs where three say "not installed".
	 * Until the probe answers every tab stays in the row — folding them and then unfolding most
	 * of them a moment later would be a flash on every launch. Apt reads dpkg's answer: apt is
	 * the front end of the dpkg database the probe looks for.
	 */
	/** The system tab exists only where the system is one image, and there dnf manages nothing. */
	const updatesTabs = $derived(
		UPDATES_SUBTABS.filter(({ id }) => id !== (packageManagers.systemImage ? 'dnf' : 'system'))
	);
	const updatesPresent = $derived.by(() => {
		if (!packageManagers.probed) return updatesTabs;
		const present: Record<UpdatesSubTab, boolean> = {
			system: packageManagers.systemImage,
			apt: packageManagers.dpkg,
			dnf: packageManagers.dnf,
			pacman: packageManagers.pacman,
			snap: packageManagers.snap,
			flatpak: packageManagers.flatpak,
			brew: packageManagers.brew
		};
		return withCounts(
			updatesTabs.filter((entry) => present[entry.id]),
			updatesTabCounts(updatesScan.result)
		);
	});
	const updatesAbsent = $derived(
		updatesTabs.filter((entry) => !updatesPresent.some((shown) => shown.id === entry.id))
	);

	// The default Updates tab is Apt. On a machine without it, the probe's answer moves that
	// default to the first manager it does have — once, so a tab the user picks afterwards from
	// "not on this system" stays picked.
	$effect(() => {
		if (!packageManagers.probed) return;
		untrack(() => {
			const first = updatesPresent[0];
			if (first && !updatesPresent.some((entry) => entry.id === updatesTab)) updatesTab = first.id;
		});
	});

	/**
	 * Phase 61B: the header's figures, from the stores the views already fill. The strip shows
	 * on Applications › Running only, where the shell owns the reading (`processRefresh`); the
	 * other screens gain theirs in their own sub-phase. Tab counts follow the rail's rule —
	 * blank until known, blank at zero.
	 */
	const applicationsTabs = $derived(
		withCounts(
			APPLICATIONS_SUBTABS,
			applicationsTabCounts(processRefresh.listing, installedAppsSoFar(), startupScan.result, preferences.current.system_overrides)
		)
	);
	const cleanerTabs = $derived(withCounts(CLEANER_SUBTABS, cleanerTabCounts(cleanupScan.result)));
	const dockerTabs = $derived(
		withCounts(DOCKER_SUBTABS, dockerTabCounts(dockerListing.result, dockerReclaimable.result))
	);
	const cleanerLine = $derived.by(() => {
		if (cleanerTab === 'cache') return cacheLineFor(cleanupScan.result);
		if (cleanerTab === 'dev') return devLineFor(devCacheScan.result);
		if (cleanerTab === 'leftovers') return leftoversLineFor(leftoversScan.result);
		if (cleanerTab === 'bigfiles') {
			return largeFilesLineFor(largeFilesScan.result, preferences.current.big_files_min_size_bytes);
		}
		if (cleanerTab === 'packages') return packagesLineFor(snapScan.result, flatpakScan.result, packageManagers, brewCleanupScan.result);
		return configsUnsupported ? null : configsLineFor(cleanupOrchestration.residualPackages);
	});
	const installedApps = $derived(installedAppsSoFar() ?? []);
	const installedShown = $derived(filterInstalled(installedApps, installedSearch, installedSource).length);
	/** "12 of 40" beside a search, counted by the same rules the lists use. */
	const startupHint = $derived.by(() => {
		const report = startupScan.result;
		if (report === null || startupSearch.trim() === '') return undefined;
		return t('{n} of {total}', { n: filterAutostart(report.autostart, startupSearch).length, total: report.autostart.length });
	});
	const servicesHint = $derived.by(() => {
		const report = startupScan.result;
		if (report === null || servicesSearch.trim() === '') return undefined;
		const units = [...report.user_units, ...report.system_units];
		const shown = filterUnits(units, servicesSearch, showUnchangeable).length;
		const listed = filterUnits(units, '', showUnchangeable).length;
		return t('{n} of {total}', { n: shown, total: listed });
	});
	const hiddenUnits = $derived(hiddenUnitCount(startupScan.result));

	/** The header's Refresh and "updated" time: whichever store the open screen reads. */
	const headerRefresh = $derived.by(() => {
		if (tab === 'home') {
			return { run: () => homeView?.rescan(), busy: homeScanning, at: cleanupScan.updatedAt };
		}
		if (tab === 'applications' && applicationsTab === 'live') {
			return { run: () => processRefresh.refresh(), busy: processRefresh.loading, at: processRefresh.updatedAt };
		}
		if (tab === 'applications' && applicationsTab === 'installed') {
			return { run: () => installedView?.rescan(), busy: installedAppsScan.pending || brewAppsScan.pending, at: installedAppsScan.updatedAt };
		}
		if (tab === 'applications' && startupAvailability.available) {
			return { run: () => startupView?.rescan(), busy: startupScan.pending, at: startupScan.updatedAt };
		}
		if (tab === 'ports') {
			return { run: () => portsView?.rescan(), busy: portsScan.pending, at: portsScan.updatedAt };
		}
		if (tab === 'updates' && updatesAvailability.available) {
			return { run: () => updatesView?.rescan(), busy: updatesScan.pending, at: updatesScan.updatedAt };
		}
		if (tab === 'docker' && dockerStatus.result?.availability === 'ready') {
			return {
				run: () => dockerView?.rescan(),
				busy: dockerView?.refreshing() ?? false,
				at: dockerListing.updatedAt
			};
		}
		if (tab === 'disk' && diskReport?.canRescan) {
			return { run: () => diskView?.rescan(), busy: diskReport.scanning, at: diskReport.at };
		}
		if (tab === 'cleaner' && cleanerTab === 'cache') {
			return { run: () => cleanupOrchestration.scanCleanup(), busy: cleanupScan.pending, at: cleanupScan.updatedAt };
		}
		if (tab === 'cleaner' && cleanerTab === 'dev') {
			return { run: () => cleanupOrchestration.scanDevCaches(), busy: devCacheScan.pending, at: devCacheScan.updatedAt };
		}
		if (tab === 'cleaner' && cleanerTab === 'leftovers') {
			return { run: () => cleanupOrchestration.scanLeftovers(), busy: leftoversScan.pending, at: leftoversScan.updatedAt };
		}
		if (tab === 'cleaner' && cleanerTab === 'bigfiles') {
			return { run: rescanLargeFiles, busy: largeFilesScan.pending, at: largeFilesScan.updatedAt };
		}
		if (tab === 'cleaner' && cleanerTab === 'packages' && (packageManagers.snap || packageManagers.flatpak || packageManagers.brew)) {
			// One page over several stores: busy while any is reading, "updated" from the oldest.
			const at = [snapScan.updatedAt, flatpakScan.updatedAt, brewCleanupScan.updatedAt].filter((d): d is Date => d !== null);
			return {
				run: () => packagesView?.refresh(),
				busy: snapScan.pending || flatpakScan.pending || brewCleanupScan.pending,
				at: at.length === 0 ? null : new Date(Math.min(...at.map((d) => d.getTime())))
			};
		}
		if (tab === 'cleaner' && cleanerTab === 'configs' && !configsUnsupported) {
			return {
				run: () => cleanupOrchestration.scanResidualConfigs(),
				busy: cleanupOrchestration.dpkgLoading,
				at: cleanupOrchestration.residualUpdatedAt
			};
		}
		return null;
	});

	let contentEl = $state<HTMLDivElement | null>(null);
	let shellEl = $state<HTMLDivElement | null>(null);
	let scrolled = $state(false);

	/** The mounted Home view, so the header's Refresh can ask it to re-run Smart Scan. */
	let homeView = $state<HomeView | undefined>(undefined);
	/** Whether Home's Smart Scan is running — the header's Refresh shows itself busy. */
	let homeScanning = $state(false);
	/** The mounted Installed view, so the header's Refresh can ask it to re-read. */
	let installedView = $state<InstalledView | undefined>(undefined);
	/** The mounted Startup or Services view, for the same reason. */
	let startupView = $state<StartupView | undefined>(undefined);
	/** The mounted Ports view, and what its search is set to. */
	let portsView = $state<PortsView | undefined>(undefined);
	let portsSearch = $state('');
	/** The mounted Disk view, and what it last reported for the header's figures and Refresh. */
	let diskView = $state<DiskView | undefined>(undefined);
	let diskReport = $state<DiskViewReport | null>(null);
	/** The mounted Updates view: the header's Refresh re-reads through it. */
	let updatesView = $state<UpdatesView | undefined>(undefined);
	/** The mounted Docker view: the header's Refresh re-reads containers and cleanup through it. */
	let dockerView = $state<DockerView | undefined>(undefined);

	// Arriving at a section starts at the top of it, and the header's hairline goes with it.
	$effect(() => {
		void tab;
		if (contentEl) contentEl.scrollTop = 0;
		scrolled = false;
	});

	// Phase 56 round 2: round 1 forced a reflow of `.content` (a deeply nested descendant) and
	// that was not enough -- the developer confirmed on a real WebKitGTK build that the bug
	// survives it, every time. `.content` is several levels below `.app-shell-clip`, the actual
	// `clip-path` ancestor (see the CSS comment below); toggling a nested child's `display`
	// never touches that element's own clip mask. The one thing already known to reliably clear
	// the stale frame is resizing the window, which forces WebKit to recompute
	// `.app-shell-clip`'s `clip-path`. This toggles that same property directly instead, right
	// as the incoming panel starts its fade.
	function nudgeRepaint() {
		if (!shellEl) return;
		shellEl.style.clipPath = 'none';
		void shellEl.offsetHeight;
		shellEl.style.clipPath = '';
	}

	let search = $state('');
	let dialogOpen = $state(false);

	/** Set once `preferences.load()` resolves in `onMount` — the lazy Applications fetch below
	 *  waits on this so it never reschedules the refresh timer against the default
	 *  `refresh_seconds` before the real saved value has loaded from disk. Also the gate that
	 *  mounts `.app-shell` below, and after which the loading screen leaves. */
	let preferencesLoaded = $state(false);
	/** A paused table keeps its last reading across visits. */
	let baselineRequested = false;

	/** `bind:this` refs the cleanup/dpkg orchestration store cannot hold itself — see
	 *  `confirmCleanupDeleteClick`/`confirmPurgeClick` below. */
	let cleanupView = $state<CleanupView | null>(null);
	let dpkgView = $state<DpkgView | null>(null);
	let packagesView = $state<PackagesView | null>(null);

	/**
	 * Restarts the automatic refresh timer.
	 *
	 * Refreshing is suspended while the confirmation dialog is open: the user is deciding
	 * which processes to end, and a list that reorders underneath that decision — or worse,
	 * re-renders the dialog's contents — turns a considered choice into a gamble. That is why
	 * `dialogOpen` — view state this composition root owns — is passed in rather than read by
	 * `processRefresh` itself; see that controller's own doc comment.
	 */
	function rescheduleRefresh() {
		if (tab === 'applications' && applicationsTab === 'live') {
			processRefresh.reschedule(preferences.current.refresh_seconds, dialogOpen);
		}
	}

	/**
	 * Merges `changes` into the saved preferences and restarts the refresh timer against
	 * whatever `refresh_seconds` now is. The reschedule has to run against the merged value
	 * before the save round-trips the network, which is why it lives here rather than inside
	 * `preferences.update()` itself — see that store's own doc comment.
	 */
	function updatePreferences(changes: Partial<Preferences>) {
		void preferences.update(changes);
		rescheduleRefresh();
	}

	/**
	 * `Ctrl` `+` / `-` / `0`, on the window rather than on any one view.
	 *
	 * The toast is how the step is visible from any screen but Settings, and a zoom that changed by an amount you have to guess at is a zoom you press twice by mistake.
	 */
	function onKeyDown(event: KeyboardEvent) {
		const scale = handleZoomKey(event);
		if (scale === null) return;

		event.preventDefault();
		toasts.info(t('Interface at {size}', { size: uiScale.label }));
		updatePreferences({ ui_scale: scale });
	}

	function sortBy(column: SortColumn) {
		if (preferences.current.sort_column === column) {
			updatePreferences({ sort_descending: !preferences.current.sort_descending });
		} else {
			// Text reads naturally A→Z; numbers are interesting largest-first.
			updatePreferences({ sort_column: column, sort_descending: column !== 'name' });
		}
	}

	function setDialogOpen(open: boolean) {
		dialogOpen = open;
		rescheduleRefresh();
	}

	/**
	 * Confirms the pending cleanup delete, then clears the view's selection for each category
	 * the backend confirmed — a `bind:this` ref `cleanupOrchestration` cannot hold, so this
	 * composition root wires it in as a callback. A category that failed keeps its selection.
	 */
	function confirmCleanupDeleteClick() {
		void cleanupOrchestration.confirmCleanupDelete(preferences.current.big_files_min_size_bytes, (category) =>
			cleanupView?.clearSelection(category)
		);
	}

	function rescanLargeFiles() {
		void cleanupOrchestration.scanLargeFiles(preferences.current.big_files_min_size_bytes);
	}

	/** A new threshold is a new question: the list it would qualify is re-read at once. */
	function setLargeFilesThreshold(bytes: number) {
		updatePreferences({ big_files_min_size_bytes: bytes });
		void cleanupOrchestration.scanLargeFiles(bytes);
	}

	/** Same reasoning as `confirmCleanupDeleteClick` above, for dpkg's residual-config purge. */
	function confirmPurgeClick() {
		void cleanupOrchestration.confirmPurge(() => dpkgView?.clearSelection());
	}

	onMount(() => {
		// Phase 39B. Started here rather than in `Titlebar`, which used to own a private listener
		// for its own icon: the window's corner radius, its shadow and its resize handles all read
		// the same flag now, and they have to change in the same frame the icon does.
		const stopWatchingChrome = windowChrome.watch();

		(async () => {
			// `preferences.load()` swallows its own errors and keeps its defaults — see that
			// store's own doc comment — so this never throws and `uiScale.adopt` always runs.
			await preferences.load();
			// Applied before the first render of anything sized by it, so the window is
			// drawn at the size the user left it rather than growing into it a moment
			// after they see it.
			uiScale.adopt(preferences.current.ui_scale);
			preferencesLoaded = true;
		})();

		// Phase 45 — asked once per session, same fire-and-forget shape as `preferences.load()`
		// above. The backend itself never throws (it falls back to `Unknown` on any read
		// failure), but the IPC round trip still can — a stale binding, a test double, an
		// unexpected shape — so this stays defensive rather than trusting the response is
		// always a well-formed `Distro`.
		if (!distro.probed) {
			void (async () => {
				try {
					const result = await invoke<Distro>('detect_distro');
					distro.record(result && typeof result === 'object' && 'family' in result
						? result
						: { family: 'Unknown', raw: '' });
				} catch {
					distro.record({ family: 'Unknown', raw: '' });
				}
			})();
		}

		// Phase 61B — the Updates tabs fold the managers this machine lacks, so the probe Cleaner
		// already makes is asked here too, once. A failure leaves it unprobed, which keeps every
		// tab visible: "could not tell" must not read as "not installed".
		if (!packageManagers.probed) {
			void (async () => {
				try {
					packageManagers.record(await invoke<ManagerAvailability>('package_managers_available'));
				} catch {
					// Every tab stays in the row; each view reports its own manager's absence.
				}
			})();
		}

		return () => {
			stopWatchingChrome();
		};
	});

	/** Only Running needs process samples. Its timer and baseline belong to this visit. */
	$effect(() => {
		if (!preferencesLoaded || tab !== 'applications' || applicationsTab !== 'live') return;
		let active = true;
		let baseline: ReturnType<typeof setTimeout> | undefined;
		untrack(() => {
			if (baselineRequested && processRefresh.listing && !preferences.current.refresh_seconds) return;
			void processRefresh.refresh().finally(() => {
				if (!active) return;
				if (!baselineRequested) {
					baseline = setTimeout(() => {
						if (dialogOpen) return;
						baselineRequested = true;
						void processRefresh.refresh();
					}, 750);
				}
				rescheduleRefresh();
			});
		});
		return () => {
			active = false;
			clearTimeout(baseline);
			processRefresh.stop();
		};
	});

	/** The shell mounts behind the loading screen of `index.html`, which leaves only once it has
	 *  been painted: see `leaveBoot`. */
	$effect(() => {
		if (preferencesLoaded) return leaveBoot();
	});
</script>

<!--
	On the window rather than on the layout element, so the shortcut works before anything has
	been focused and keeps working while focus is inside a dialog. `handleZoomKey` is what refuses
	to act while the user is typing into a field.
-->
<svelte:window onkeydown={onKeyDown} />

<ToastProvider />

<!--
	Outside `{#if preferencesLoaded}` on purpose: the window is resizable while it is still
	starting, and a resize border that only appears once preferences have loaded is a border that
	is missing exactly when the app is slowest to respond.
-->
<ResizeHandles />

{#if !preferences.current.onboarding_completed}
	<WelcomeModal onComplete={() => updatePreferences({ onboarding_completed: true })} />
{/if}

<!--
	Two columns, not two rows. The rail owns the window's left edge for its full height and
	the titlebar sits inside the content column — which is why the brand lives in the rail
	now and the titlebar carries only the window controls. Both columns are draggable: the
	rail through its brand block, the content column through the strip above the header.
-->
{#if preferencesLoaded}
	<div class="app-shell">
		<!--
			Fix, round 4: `.app-shell` itself keeps its exact shape unchanged (position, inset,
			radius, shadow, padding — see the `.app-shell` rule below) so every existing pin on it
			stays true. This wrapper exists for one reason: to be the thing WebKitGTK's clip-path
			actually clips, without also clipping `.app-shell`'s own box-shadow — see the CSS.
		-->
		<div class="app-shell-clip" bind:this={shellEl}>
			<NavRail {tab} onSelect={(next) => (tab = next)} figures={railFigures} />

			<div class="content-column">
				<Titlebar />

				<!--
					The header is a sibling of the scroll container, not a child of it. That is the
					whole point: scrolling a long list no longer takes the section title, the segmented
					control and the toolbar with it.
				-->
				{#snippet innerTabs()}
					{#if tab === 'applications'}
						<InnerTabs
							tabs={applicationsTabs}
							active={applicationsTab}
							onSelect={(id) => (applicationsTab = id)}
						/>
					{:else if tab === 'cleaner'}
						<!-- Phase 61D.3: "Select all safe" acts on the list below, so it sits at the end of
						     the tabs' row instead of on a row of its own. -->
						<InnerTabs
							tabs={cleanerTabs}
							active={cleanerTab}
							onSelect={(id) => (cleanerTab = id)}
							end={cleanerTab === 'cache' ? selectSafe : undefined}
						/>
					{:else if tab === 'updates'}
						<InnerTabs
							tabs={updatesPresent}
							unavailable={updatesAbsent}
							active={updatesTab}
							onSelect={(id) => (updatesTab = id)}
						/>
					{:else if tab === 'docker'}
						<InnerTabs
							tabs={dockerTabs}
							active={dockerTab}
							onSelect={(id) => (dockerTab = id)}
							end={dockerTab === 'space' && dockerView?.hasReclaimable() ? selectReclaimable : undefined}
						/>
					{/if}
				{/snippet}

				{#snippet selectReclaimable()}
					<button
						type="button"
						class="btn btn-sm btn-ghost"
						title={t('The images that have no name left')}
						disabled={!dockerView?.hasSafe()}
						onclick={() => dockerView?.selectSafe()}
					>
						{t('Select all safe')}
					</button>
					<button
						type="button"
						class="btn btn-sm btn-ghost"
						title={t('Everything marked “Check first” too: named images and every volume')}
						onclick={() => dockerView?.selectEverything()}
					>
						{t('Select all')}
					</button>
				{/snippet}

				{#snippet selectSafe()}
					<button
						type="button"
						class="btn btn-sm btn-ghost"
						disabled={!cleanupView?.hasSafeItems()}
						onclick={() => cleanupView?.selectSafe()}
					>
						{t('Select all safe')}
					</button>
				{/snippet}

				{#snippet filters()}
					{#if tab === 'ports'}
						<FilterBar
							search={portsSearch}
							onSearch={(value) => (portsSearch = value)}
							searchLabel={t('Search ports')}
							placeholder={t('Search by port, program or address')}
						/>
					{:else if tab === 'cleaner'}
						<FilterBar>
							<SizeThresholdFilter
								minSizeBytes={preferences.current.big_files_min_size_bytes}
								onChange={setLargeFilesThreshold}
							/>
						</FilterBar>
					{:else if applicationsTab === 'installed'}
						<FilterBar
							search={installedSearch}
							onSearch={(value) => (installedSearch = value)}
							searchLabel={t('Search installed applications')}
							placeholder={t('Search by name or package')}
							hint={installedSearch || installedSource !== 'all'
								? t('{n} of {total}', { n: installedShown, total: installedApps.length })
								: undefined}
						>
							<Select
								value={installedSource}
								options={sourceOptions(installedApps)}
								ariaLabel={t('Filter by source')}
								onChange={(value) => (installedSource = value as SourceFilter)}
							/>
						</FilterBar>
					{:else if applicationsTab === 'startup'}
						<FilterBar
							search={startupSearch}
							onSearch={(value) => (startupSearch = value)}
							searchLabel={t('Search login items')}
							placeholder={t('Search by name or command')}
							hint={startupHint}
						/>
					{:else if applicationsTab === 'services'}
						<FilterBar
							search={servicesSearch}
							onSearch={(value) => (servicesSearch = value)}
							searchLabel={t('Search services')}
							placeholder={t('Search by name or description')}
							hint={servicesHint}
						>
							<Switch
								bind:checked={showUnchangeable}
								label={hiddenUnits > 0
									? t('Show units that cannot be changed ({n})', { n: hiddenUnits })
									: t('Show units that cannot be changed')}
							/>
						</FilterBar>
					{:else}
						<FilterBar
							{search}
							onSearch={(value) => (search = value)}
							searchLabel={t('Search applications')}
							placeholder={t('Search by name, path or PID')}
						>
							<Switch bind:checked={groupByApp} label={t('Group by app')} />
							<RefreshInterval
								milliseconds={preferences.current.refresh_seconds * 1000}
								disabled={dialogOpen}
								onChange={(ms) => updatePreferences({ refresh_seconds: Math.round(ms / 1000) })}
							/>
						</FilterBar>
					{/if}
				{/snippet}

				{#snippet cleanerStage()}
					<CleanerStage
						section={cleanerTab}
						onNavigate={(id) => {
							if (id === 'cleaner') cleanerTab = 'cache';
							tab = id;
						}}
					/>
				{/snippet}

				{#snippet homeActions()}
					<button
						type="button"
						class="btn btn-icon btn-ghost"
						aria-label={t('Export system report')}
						title={t('Export system report')}
						onclick={() => exportSystemReport()}
					>
						<Download size={16} strokeWidth={1.75} aria-hidden="true" />
					</button>
				{/snippet}

				<!-- Phase 64: Home leads with its own headline figure, so it carries its own head and
				     takes only the controls that belong to the shell. -->
				{#if tab !== 'home'}
					<PageHeader
						title={current.label}
						{subtitle}
						{scrolled}
						stage={tab === 'cleaner' ? cleanerStage : undefined}
						tabs={hasInnerTabs ? innerTabs : undefined}
						filters={hasFilters ? filters : undefined}
						onRefresh={headerRefresh?.run}
						refreshing={headerRefresh?.busy ?? false}
						updatedAt={headerRefresh?.at ?? null}
					/>
				{/if}

				<div
					class="content"
					class:headless={tab === 'home'}
					bind:this={contentEl}
					onscroll={(event) => (scrolled = event.currentTarget.scrollTop > 0)}
				>
					<main>
						{#key tab}
							<div class="tab-panel" in:fade={{ duration: 150 }} onintrostart={nudgeRepaint}>
								<svelte:boundary onerror={(error) => console.error(error)}>
									{#if tab === 'home'}
										<HomeView
											bind:this={homeView}
											onScanningChange={(scanning) => (homeScanning = scanning)}
											actions={homeActions}
											pollMs={preferences.current.vitals_poll_ms}
											onNavigate={(id) => {
												if (id === 'cleaner') cleanerTab = 'cache';
												if (id === 'applications') applicationsTab = 'live';
												tab = id;
											}}
											onIntervalChange={(milliseconds) =>
												updatePreferences({ vitals_poll_ms: milliseconds })}
										/>
									{:else if tab === 'applications'}
										{#if applicationsTab === 'live'}
											{#if processRefresh.listing}
												<ProcessList
													listing={processRefresh.listing}
													metrics={processRefresh.metrics}
													{search}
													sortColumn={preferences.current.sort_column}
													sortDescending={preferences.current.sort_descending}
													showSystem={preferences.current.show_system}
													systemOverrides={preferences.current.system_overrides}
													onSort={sortBy}
													onShowSystemChange={(show) => updatePreferences({ show_system: show })}
													onToggleSystemOverride={(key, override_) =>
														preferences.setSystemOverride(key, override_)}
													onTerminate={(targets, force) => processRefresh.terminate(targets, force)}
													onDialogOpenChange={setDialogOpen}
													grouped={groupByApp}
													readings={appHistory.readings}
													every={preferences.current.refresh_seconds}
													onEvery={(seconds) => updatePreferences({ refresh_seconds: seconds })}
												/>
											{:else}
												<Loader label={t('Reading your applications')} />
											{/if}
										{:else if applicationsTab === 'installed'}
											<InstalledView bind:this={installedView} search={installedSearch} source={installedSource} />
										{:else if applicationsTab === 'startup'}
											<StartupView bind:this={startupView} section="startup" search={startupSearch} />
										{:else}
											<StartupView bind:this={startupView} section="services" search={servicesSearch} {showUnchangeable} />
										{/if}
									{:else if tab === 'cleaner'}
										{#if cleanerTab === 'packages'}
											<PackagesView bind:this={packagesView} />
										{:else if cleanerTab === 'configs'}
											{#if configsUnsupported}
												<EmptyState
													icon={Construction}
													title={t('Coming soon for Fedora/Arch')}
													description={t("Residual-config cleanup is Debian/Ubuntu-only today — it purges the leftover configuration dpkg keeps after a package is removed. Fedora's .rpmnew/.rpmsave and Arch's .pacnew/.pacsave files are a different mechanism, and support for them is planned for a later version.")}
												/>
											{:else}
												<DpkgView
													bind:this={dpkgView}
													packages={cleanupOrchestration.residualPackages}
													loading={cleanupOrchestration.dpkgLoading}
													error={cleanupOrchestration.residualError}
													onScan={() => cleanupOrchestration.scanResidualConfigs()}
													onRequestPurge={(packages) =>
														cleanupOrchestration.requestPurge(packages)}
												/>
											{/if}
										{:else}
											<CleanupView
												bind:this={cleanupView}
												section={cleanerTab}
												report={cleanupOrchestration.cleanupReport}
												loading={cleanupOrchestration.cleanupLoading}
												error={cleanupOrchestration.cleanupError}
												onScan={() => cleanupOrchestration.scanCleanup()}
												onRequestDelete={(groups) => cleanupOrchestration.requestCleanupDelete(groups)}
												devCacheReport={cleanupOrchestration.devCacheReport}
												devCacheLoading={cleanupOrchestration.devCacheLoading}
												devCacheError={cleanupOrchestration.devCacheError}
												onScanDevCaches={() => cleanupOrchestration.scanDevCaches()}
												leftoversReport={cleanupOrchestration.leftoversReport}
												leftoversLoading={cleanupOrchestration.leftoversLoading}
												leftoversError={cleanupOrchestration.leftoversError}
												onScanLeftovers={() => cleanupOrchestration.scanLeftovers()}
												largeFilesReport={cleanupOrchestration.largeFilesReport}
												largeFilesLoading={cleanupOrchestration.largeFilesLoading}
												largeFilesError={cleanupOrchestration.largeFilesError}
												onScanLargeFiles={rescanLargeFiles}
												minSizeBytes={preferences.current.big_files_min_size_bytes}
											/>
										{/if}
									{:else if tab === 'updates'}
										<UpdatesView bind:this={updatesView} activeTab={updatesTab} />
									{:else if tab === 'ports'}
										<PortsView bind:this={portsView} search={portsSearch} />
									{:else if tab === 'disk'}
										<DiskView bind:this={diskView} onReport={(report) => (diskReport = report)} />
									{:else if tab === 'docker'}
										<DockerView bind:this={dockerView} view={dockerTab} />
									{:else if tab === 'settings'}
										<SettingsView onScaleChange={(scale) => updatePreferences({ ui_scale: scale })} />
									{/if}
									{#snippet failed(error, reset)}
										<!-- What was read may be what broke it: trying again reads it again. -->
										<ScreenFailure
											section={current.label}
											{error}
											onRetry={() => {
												resetScanStores();
												reset();
											}}
										/>
									{/snippet}
								</svelte:boundary>
							</div>
						{/key}
					</main>
				</div>
			</div>
		</div>
	</div>
{/if}

{#if cleanupOrchestration.pendingCleanup}
	<CleanupConfirmDialog
		groups={cleanupOrchestration.pendingCleanup}
		onCancel={() => cleanupOrchestration.cancelCleanupDelete()}
		onConfirm={confirmCleanupDeleteClick}
	/>
{/if}

{#if cleanupOrchestration.pendingPurge}
	<PurgeConfirmDialog
		packages={cleanupOrchestration.pendingPurge}
		onCancel={() => cleanupOrchestration.cancelPurge()}
		onConfirm={confirmPurgeClick}
	/>
{/if}

<style>
	/* Phase 39B: the shell is a fixed layer inset from the window edge, not a `height: 100vh`
	   block in document flow. Two reasons.

	   The window is undecorated and transparent, so the corner radius, the drop shadow and the
	   resize border are all this stylesheet's job. `--window-inset` is the transparent margin the
	   shadow is drawn into and the strip `ResizeHandles` covers; `--window-radius` is the corner.
	   Both collapse to zero when maximised (`app.css`, `[data-window-maximized='true']`).

	   And `height: 100vh` was the second scrollbar the developer saw: `100vh` is not the same as
	   the layout viewport once a horizontal scrollbar exists, so the shell overflowed the document
	   by a few pixels and the document itself became scrollable — into empty space, below the
	   window. A fixed layer has no such relationship with the viewport, and `html, body` now carry
	   `overflow: hidden` so the document cannot scroll at all. */
	.app-shell {
		display: flex;
		position: fixed;
		inset: var(--window-inset);
		overflow: hidden;
		background: var(--color-canvas);
		border-radius: var(--window-radius);
		/* Phase 39E: the window's one inner perimeter — see `--shell-gutter` in `app.css`. Left,
		   right and bottom only, and the omission of the top is the whole reason this is three
		   values rather than one.

		   `data-tauri-drag-region` lives on `Titlebar` and on `.rail-brand`, both of which are
		   *inside* this box. Padding here is not part of any child, so a top padding would carve a
		   12px band across the top of the window where dragging does nothing — the same defect
		   Phase 39B avoided by making the titlebar's offset padding rather than margin. So the top
		   stays each column's own business: `.rail`'s `margin-top` and `.content-column`'s
		   `margin-top` both read the same token, which is what keeps the two columns starting on
		   one line.

		   Phase 40 round 3: `Titlebar` itself moved to `position: absolute` and no longer sits in
		   `.content-column`'s flow (see Titlebar.svelte) — `PageHeader` does now, which is why the
		   token moved from the titlebar's own padding onto the column it used to push down.
		   `Titlebar`'s box is unmoved by any of this: its negative `top` cancels the column's new
		   margin exactly, so it still occupies the same band it always did, drag region included.

		   With the global `box-sizing: border-box`, `.content`'s scroll viewport now ends on this
		   padding box rather than on the shell's border edge. That is what stops a card being
		   sliced by `--window-radius` at the bottom corners, and what puts a real margin between a
		   horizontally overflowing table and the window's right edge.

		   Phase 61B: the padding itself moved one box in, onto `.app-shell-clip` — see there. The
		   reasoning above is unchanged; only the box that clips changed. */
		/* Stands in for the window manager's own shadow, which `decorations: false` removed. It is
		   drawn into the transparent margin, so it costs the interface no space. */
		box-shadow:
			0 6px 24px rgb(0 0 0 / 45%),
			0 1px 3px rgb(0 0 0 / 30%);
		/* Fix, round 3 tried `transform: translateZ(0)` here, reasoning from the old loading overlay — same
		   `inset`/`border-radius`, correctly rounded. The developer tested it live: corners stayed
		   square. That comparison was never apples to apples — that overlay had no children and
		   no `overflow: hidden` to speak of; it is a single filled rounded rect with nothing to
		   clip. `.app-shell` is the opposite: `overflow: hidden` here exists precisely to clip real
		   children (`.app-shell-clip` and everything inside it) to this rounded corner, and that is
		   a WebKit defect on its own long-open bug tracker (e.g. WebKit bug 77572: content inside a
		   `border-radius` box is not clipped to it when `overflow: hidden` is set) rather than
		   anything a compositor-layer promotion fixes. Round 4 leaves this rule's own shape exactly
		   as it was — background, radius and shadow always rendered correctly here, since painting
		   a box's own rounded fill was never the broken part — and moves the actual clipping onto
		   `.app-shell-clip` below, via `clip-path` instead of `overflow: hidden`: a different
		   rendering path WebKit does not share the same defect on. */
	}

	/* Fix, round 4: the element `overflow: hidden` above never reliably clipped. `clip-path` also
	   clips an element's own `box-shadow` (well documented, unlike `overflow: hidden`, which does
	   not) — applying it directly to `.app-shell` would have traded square corners for a shadow
	   silently cut off at the window edge. This wrapper exists only to hold that trade separately:
	   it fills `.app-shell`'s padded content box exactly (`inset: 0` inside a padded, positioned
	   parent resolves against the padding edge), carries no shadow of its own to lose, and clips
	   `NavRail` and `.content-column` — the only things that actually need to end in a curve — to
	   the identical `--window-radius`. Padding-top is 0 on `.app-shell` (the comment above explains
	   why), so this box's own top corners land exactly on the window's visible top corners; the
	   bottom corners sit `--shell-gutter` inside the window's already past its curve, so clipping
	   them at the same radius is redundant there but not wrong.

	   Phase 56 round 2: this element's own `clip-path` also turned out to be the site of a
	   second, related WebKitGTK defect (see the note on `.tab-panel` below) -- `nudgeRepaint()`
	   toggles this element's `clip-path` directly, via `bind:this={shellEl}`, to force WebKit to
	   recompute it on every tab switch. */
	/* Phase 61B: this box carries the window's perimeter (`--shell-gutter`, left, right and
	   bottom — the top stays the columns' own, for the drag region; see `.app-shell`). The rail is
	   a floating sheet now, with a raised shadow that falls into that gutter. With the padding on
	   `.app-shell`, this box's `clip-path` ended at the gutter's inner edge and cut that shadow off
	   on the left and at the bottom. Padded here, the clip runs along the window's own rounded
	   edge, the shadow is drawn in full, and the scroll viewport still stops a gutter short of
	   every edge exactly as Phase 39E requires. */
	.app-shell-clip {
		display: flex;
		flex: 1;
		min-height: 0;
		padding: 0 var(--shell-gutter) var(--shell-gutter);
		overflow: hidden;
		clip-path: inset(0 round var(--window-radius));
	}

	.content-column {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-width: 0;
		min-height: 0;
		/* Phase 40 round 3: the containing block `Titlebar` anchors its now-absolute strip against
		   — see Titlebar.svelte for why that strip left flow at all. */
		position: relative;
		/* Phase 40 round 3: the same token `.rail` uses for its own `margin-top`, so both columns'
		   boxes start on one line. Before this, `Titlebar`'s flow height alone supplied the offset
		   and this column had none of its own — harmless while `PageHeader` sat below that height
		   anyway, but once `Titlebar` left flow `PageHeader` became this column's first child, and
		   without this margin it would have started flush with the window's own top edge rather
		   than with the rail card's. */
		margin-top: var(--shell-gutter);
		/* Phase 39E: the gap between the two columns. It used to be `main`'s own `padding-left`,
		   which meant the header above `main` had to declare the same number separately and the
		   two could disagree. Declared here it is one gap for the whole column — titlebar, header
		   and scroll viewport all start on the same line as a consequence rather than by
		   agreement. `.rail` has no `margin-right` of its own; this is the entire gap. */
		padding-left: var(--shell-gutter);
	}

	.content {
		/* Phase 61B: a sticky `ActionBar` at the foot of a view bleeds back out to this column's
		   edges by the same gutter `main` insets the content with. */
		--action-bar-bleed: var(--page-gutter);
		flex: 1;
		min-height: 0;
		/* Phase 31G: the scrollbar's width is reserved unconditionally rather than only when a tab
		   happens to overflow — without it, a short tab's cards sit flush with the header's right
		   edge while a tall tab's sit `--scrollbar-width` short of it, and the header's own padding
		   (which compensates by that same amount, see PageHeader.svelte) agrees with only one.

		   Phase 61B: `scroll`, not `auto` + `scrollbar-gutter: stable`. WebKitGTK does not reserve
		   the gutter for a styled `::-webkit-scrollbar` on a page that fits, so the old pair still
		   disagreed by exactly the width on a short page; the gallery's WebKitGTK shots showed it.
		   An always-present track is what reserves it there. */
		overflow-y: scroll;
	}
	/* Home scrolls from the column's very top, so its scrollbar starts below the window controls
	   instead of running into the close button. */
	.content.headless::-webkit-scrollbar-track {
		margin-top: var(--control-sm);
	}

	/* Full-bleed. The 60rem centred column this replaces used the middle third of a
	   maximised window and left two empty gutters — while the socket, process and container
	   tables inside it were the things actually short of width. Any view with prose that
	   needs a reading measure caps it itself; the shell no longer decides for all seven. */
	/* The title, subtitle, segmented control and toolbar all live in PageHeader now, above
	   this scroll container. What is left here is the panel padding. */
	/* Phase 39E: bottom only. The horizontal padding moved out to `.app-shell` and
	   `.content-column`, and the difference is not cosmetic — padding here is part of the
	   *scrolled content*, so on the right it travelled with the cards and left the scroll
	   viewport itself flush against the shell's edge. That is why a wide table was cut in half
	   against the window rather than against a margin. What is left is the bottom clearance for
	   the last card, which is the one edge where padding-inside-the-content is the correct
	   answer: it should appear at the end of the scroll, not at the viewport's bottom edge. */
	/* Phase 61B: the page's own gutter (`--page-gutter`), the same inset `PageHeader` gives its
	   title, so the header and the content below it start on one line. It lives here, inside the
	   scrolled content, on purpose and unlike Phase 39E's perimeter: the perimeter is the frame
	   the scroll viewport stops at (`.app-shell-clip`), the page gutter is the margin a page
	   keeps inside that frame. */
	main {
		/* Phase 64: no top padding. Chromium sticks `top: 0` at the edge and WebKitGTK sticks it below
		   the padding, so a list head could only be right in one of them. The first line's distance
		   is a block of its own, and `--scroll-inset-top` (what a sticky head cancels) is nothing. */
		--scroll-inset-top: 0px;
		padding: var(--scroll-inset-top) var(--page-gutter) var(--shell-gutter);
	}
	main::before {
		content: '';
		display: block;
		height: var(--space-4);
	}
	.headless main::before {
		display: none;
	}
	/* Home has no page header above it: its first line starts where every other title does. */
	.headless main {
		padding-top: var(--page-header-top);
	}

	/* `.tab-panel` stays out of its own compositor layer. Phase 56 promoted it (`will-change`,
	   `translateZ(0)`) against a stale panel left on screen; the real fixes were `in:fade` instead of
	   `transition:fade` and `nudgeRepaint()`. With the promotion still here, WebKitGTK stopped
	   painting the lower part of the panel after its content grew: on the first visit to Running, the
	   whole list was missing below its header until the next tab switch (Phase 64). */
</style>
