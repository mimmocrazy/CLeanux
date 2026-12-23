<script lang="ts">
	import { invoke } from '@tauri-apps/api/core';
	import { onMount, type Snippet } from 'svelte';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Pause from '@lucide/svelte/icons/pause';
	import {
		formatBytes,
		formatCount,
		formatCpu,
		formatFrequency,
		formatIfaceKind,
		formatLoad,
		formatMemory,
		formatRate,
		formatShare
	} from './format';
	import {
		busiestCoreFor,
		cleanupBytesFor,
		cleanupPartsFor,
		coreColumnsFor,
		diskEmptyReasonFor,
		historySpanLabel,
		intervalLabel,
		memoryCompositionFor,
		primaryFilesystemFor,
		UPDATE_MANAGERS,
		failedUpdateManagers,
		updatePartsFor,
		updatesCountFor
	} from './homeMetrics';
	import DiskSlab from './DiskSlab.svelte';
	import RamCacheConfirmDialog from './RamCacheConfirmDialog.svelte';
	import RefreshControl from './RefreshControl.svelte';
	import RefreshInterval from './RefreshInterval.svelte';
	import Silhouette from './Silhouette.svelte';
	import { cleanupScan, ensureScanned, filesystemsScan, refreshFilesystems, updatesScan } from './stores/scans.svelte';
	import { diskShape } from './stores/diskShape.svelte';
	import { vitalsRefresh } from './stores/vitalsRefresh.svelte';
	import { toasts } from './toasts.svelte';
	import type { CleanupReport, TabId, UpdateReport } from './types';
	import { FREED, cleanupGroupsFor, diskModelFor } from './viz/diskModel';

	type PillarStatus = 'idle' | 'running' | 'done' | 'error';

	/**
	 * Home — Phase 64: the machine's disk drawn to scale as the one picture on the screen, with
	 * what it can give back standing out of it, then pending updates in one line, then the four
	 * instruments (CPU, Memory, Disk, Network) as columns. No cards: the slab is the only object.
	 *
	 * The slab splits "in use" into folders only once Disk usage has been scanned this session
	 * (`diskShape`). Home never starts that scan by itself, because it reads the whole disk.
	 *
	 * `pollMs` is how often to re-read the machine, in milliseconds; `0` is paused. The default
	 * matches `DEFAULT_VITALS_POLL_MS` in `src-tauri/src/preferences.rs`.
	 *
	 * `onNavigate` is how the focal figures and the instrument cells jump to the screen that can
	 * act on what they report — `App.svelte` owns the tab state, this view only asks. A no-op
	 * default keeps the component renderable in isolation.
	 *
	 * `onIntervalChange` reports the auto-refresh control's choice; the value is a stored
	 * preference `App.svelte` owns.
	 *
	 * `onScanningChange` tells the page header whether Smart Scan is running, so the header's
	 * Refresh — which re-runs Smart Scan on this screen — can show itself busy.
	 */
	const {
		pollMs = 5000,
		onNavigate = () => {},
		onIntervalChange = () => {},
		onScanningChange = () => {},
		actions
	}: {
		pollMs?: number;
		onNavigate?: (tab: TabId) => void;
		onIntervalChange?: (milliseconds: number) => void;
		onScanningChange?: (scanning: boolean) => void;
		/** The shell's own controls for this screen, set beside Refresh. */
		actions?: Snippet;
	} = $props();

	/**
	 * Phase 43 lifts the `system_vitals` reading and its history into the shared
	 * `vitalsRefresh` singleton — see `stores/vitalsRefresh.svelte.ts` for why a
	 * component-local guard was not safe across an unmount/remount. Thin pass-throughs.
	 */
	const vitals = $derived(vitalsRefresh.vitals);
	const vitalsError = $derived(vitalsRefresh.vitalsError);
	const lastPolledAt = $derived(vitalsRefresh.lastPolledAt);
	const cpuHistory = $derived(vitalsRefresh.cpuHistory);
	const memHistory = $derived(vitalsRefresh.memHistory);
	const netDownHistory = $derived(vitalsRefresh.netDownHistory);
	const netUpHistory = $derived(vitalsRefresh.netUpHistory);
	const diskReadHistory = $derived(vitalsRefresh.diskReadHistory);
	const diskWriteHistory = $derived(vitalsRefresh.diskWriteHistory);
	const networkDownTotal = $derived(vitalsRefresh.networkDownTotal);
	const networkUpTotal = $derived(vitalsRefresh.networkUpTotal);
	const networkDownPeak = $derived(vitalsRefresh.networkDownPeak);

	/** `null` for no interface identified, or one `classify_iface` could not place. */
	const networkIfaceKindLabel = $derived(
		vitals?.network_interface ? formatIfaceKind(vitals.network_interface.kind) : null
	);

	let scanning = $state(false);
	let cancelRequested = false;

	let cleanupStatus = $state<PillarStatus>('idle');
	let cleanupError = $state<string | null>(null);

	let updatesStatus = $state<PillarStatus>('idle');
	let updatesError = $state<string | null>(null);

	/** Whether the page-cache confirmation dialog is open. */
	let ramCacheDialogOpen = $state(false);

	/**
	 * The focal figures read the *shared* scan stores, not local copies: a number on Home has
	 * to be the number the screen it summarises would show. Before any scan, `null` — rendered
	 * as "not scanned yet", never as a zero. A zero would be a claim.
	 */
	const cleanupReport = $derived(cleanupScan.result);
	const updateReport = $derived(updatesScan.result);

	/**
	 * Mounted filesystems, shared with `DiskView` through `filesystemsScan` (Phase 51). The
	 * shape is checked rather than assumed: a response that is not an array renders as "could
	 * not read the mount table" rather than crashing `primaryFilesystemFor`.
	 */
	const filesystems = $derived(Array.isArray(filesystemsScan.result) ? filesystemsScan.result : null);

	const cpuOverall = $derived(vitals?.cpu_overall_percent ?? null);
	const perCore = $derived(vitals?.cpu_per_core_percent ?? []);
	const hasBaseline = $derived(vitals?.has_baseline ?? false);

	const temperatureLabel = $derived(vitals?.temperature ? `${Math.round(vitals.temperature.celsius)}°C` : '—');

	const coreCountLabel = $derived.by(() => {
		const count = vitals?.summary?.core_count ?? perCore.length;
		return count === 1 ? '1 Core' : `${count} Cores`;
	});

	/** `[1m, 5m, 15m]`, or nothing at all when `/proc/loadavg` was not readable. */
	const loadAverage = $derived(vitals?.summary?.load_average ?? null);

	const taskCount = $derived(vitals?.task_summary?.process_count ?? null);
	const threadCount = $derived(vitals?.summary?.nr_threads ?? null);

	/** Paused is a state, not an interval: the timer is stopped and the figures stand still. */
	const paused = $derived(pollMs <= 0);

	const lastPolledLabel = $derived(
		lastPolledAt === null
			? 'no reading yet'
			: lastPolledAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
	);

	/** `summary` must degrade to zeroes rather than throw when a response does not shape up. */
	const summary = $derived(vitals?.summary ?? null);
	const memoryTotalKb = $derived(summary?.memory_total_kilobytes ?? 0);
	const memoryCachedKb = $derived(summary?.memory_cached_kilobytes ?? 0);
	const memoryAvailableKb = $derived(summary?.memory_available_kilobytes ?? 0);
	/**
	 * `total - available`, the kernel's own honest figure for "what would have to be evicted to
	 * satisfy a new allocation" — not `total - free - cached`, which counts reclaimable cache as
	 * used and makes an idle machine with a warm page cache look under memory pressure.
	 */
	const memoryUsedKb = $derived(Math.max(0, memoryTotalKb - memoryAvailableKb));
	/** `null`, not `0`, when there is nothing to divide. */
	const memoryUsedPercent = $derived(memoryTotalKb > 0 ? (memoryUsedKb / memoryTotalKb) * 100 : null);

	const swapTotalKb = $derived(summary?.swap_total_kilobytes ?? 0);

	/** Phase 61D.3 — the Memory column's "Where it goes" bar; see `memoryCompositionFor`. */
	const memoryComposition = $derived(
		memoryCompositionFor(memoryTotalKb, memoryAvailableKb, summary?.memory_free_kilobytes ?? 0)
	);
	const percentOfTotal = (kb: number) => (memoryComposition ? (kb / memoryComposition.totalKb) * 100 : 0);

	/** The per-core chart: its column count, and the one figure it is summarised by. */
	const coreColumns = $derived(coreColumnsFor(perCore.length));
	const busiestCore = $derived(busiestCoreFor(perCore));

	/** "55 s ago" under each chart's left edge, from the samples held and the interval. */
	const cpuSpanLabel = $derived(historySpanLabel(cpuHistory.length, pollMs));
	const memSpanLabel = $derived(historySpanLabel(memHistory.length, pollMs));
	const diskSpanLabel = $derived(historySpanLabel(diskReadHistory.length, pollMs));
	const netSpanLabel = $derived(historySpanLabel(netDownHistory.length, pollMs));
	/** The right edge is "now" only while the figures are live. */
	const nowLabel = $derived(pollMs <= 0 ? 'last reading' : 'now');

	/** Polls in the network window that actually returned a rate — never the window's length. */
	const networkReadings = $derived(netDownHistory.filter((v) => v !== null && Number.isFinite(v)).length);
	const networkSessionTotal = $derived(networkDownTotal + networkUpTotal);

	/** `null` until vitals arrive, and whenever no process could be measured. */
	const topProcess = $derived(vitals?.task_summary?.top_by_memory ?? null);

	/** Bytes per cleanup category, so the hero can break its total down instead of asserting it. */
	const cleanupParts = $derived(cleanupPartsFor(cleanupReport));
	const cleanupBytes = $derived(cleanupBytesFor(cleanupParts));

	/** Pending updates per manager. A manager that is not installed contributes an empty list. */
	const updateParts = $derived(updatePartsFor(updateReport));
	const updatesCount = $derived(updatesCountFor(updateParts));

	/**
	 * Two codepaths can feed a focal figure before a result exists — Smart Scan's own run
	 * (local status) and the mount-time auto-scan (the shared store's `pending`/`error`).
	 * The manual run takes precedence over any earlier automatic read.
	 */
	const cleanupPending = $derived(cleanupStatus === 'idle' ? cleanupScan.pending : cleanupStatus === 'running');
	const cleanupFailure = $derived(
		cleanupStatus === 'idle' ? cleanupScan.error : cleanupStatus === 'error' ? cleanupError : null
	);
	const updatesPending = $derived(updatesStatus === 'idle' ? updatesScan.pending : updatesStatus === 'running');
	const updatesFailure = $derived(
		updatesStatus === 'idle' ? updatesScan.error : updatesStatus === 'error' ? updatesError : null
	);

	/** What the focal figure can say before it has a number. */
	const cleanupStateLabel = $derived(
		cleanupParts !== null
			? formatBytes(cleanupBytes ?? 0)
			: cleanupFailure
				? 'Scan failed'
				: cleanupPending
					? 'Scanning…'
					: 'Not scanned yet'
	);
	const updatesStateLabel = $derived(
		updateParts !== null
			? updatesCount === 1
				? '1 update'
				: `${updatesCount} updates`
			: updatesFailure
				? 'Scan failed'
				: updatesPending
					? 'Scanning…'
					: 'Not scanned yet'
	);

	/**
	 * The parts behind the hero, largest first. Pacman archives require individual review in Cleaner.
	 */
	const PART_LABELS = {
		cache: { label: 'user cache' },
		trash: { label: 'Trash' },
		packages: { label: 'package downloads' }
	} as const;
	const parts = $derived(
		cleanupParts === null
			? []
			: (Object.keys(PART_LABELS) as (keyof typeof PART_LABELS)[])
					.map((key) => ({ key, bytes: cleanupParts[key], ...PART_LABELS[key] }))
					.filter((part) => part.bytes > 0)
					.sort((a, b) => b.bytes - a.bytes)
	);

	/** What the hero's figure is made of, and the disk it is measured against. */
	const foundSentence = $derived.by(() => {
		if (cleanupParts === null) return null;
		const said =
			parts.length === 0
				? 'The cache, Trash and package downloads this scan covers are already empty.'
				: `${parts.map((part) => `${formatBytes(part.bytes)} ${part.label}`).join(', ')}.`;
		const check = parts.some((part) => part.key === 'packages') && cleanupReport?.pacman_cache?.length;
		const disk = primaryCapacity && `${formatBytes(primaryCapacity.used_bytes)} of ${formatBytes(primaryCapacity.total_bytes)} is in use.`;
		return [said, check && 'Check package downloads one by one.', disk].filter(Boolean).join(' ');
	});

	const managers = $derived(UPDATE_MANAGERS.filter(({ key }) => updateParts?.[key] !== undefined));
	const failedManagers = $derived(failedUpdateManagers(updateReport));

	/**
	 * The filesystem the Disk cell speaks for: root first, then home, then the largest that
	 * reported a capacity — a summary that names its mount point, never "the fullest", which
	 * would make the figure jump between disks as they fill.
	 */
	const primaryFilesystem = $derived(primaryFilesystemFor(filesystems));
	const primaryCapacity = $derived(primaryFilesystem?.capacity ?? null);
	/** Why the Disk cell has no figure, in the user's terms. */
	const diskEmptyReason = $derived(diskEmptyReasonFor(filesystems));
	const diskUsedFraction = $derived(
		primaryCapacity === null || primaryCapacity.total_bytes <= 0
			? 0
			: primaryCapacity.used_bytes / primaryCapacity.total_bytes
	);
	/** The slab: this disk, its folders when they are known, and the slice that can be freed. */
	const slabModel = $derived(
		diskModelFor(primaryFilesystem, filesystems ?? [], cleanupGroupsFor(cleanupReport), diskShape.scan, true, diskShape.inside, diskShape.removed)
	);
	let slabHot = $state<string | null>(null);
	/** The slab's key: what is in use, then what is not. The slice is named on the slab itself. */
	const diskParts = $derived(
		slabModel === null
			? []
			: [
					...slabModel.bands.filter((band) => band.id !== FREED).map(({ id, label, bytes, tone }) => ({ id, label, bytes, color: `var(--viz-${tone})` })),
					...slabModel.rest.map(({ id, label, bytes }) => ({ id, label, bytes, color: 'var(--viz-free)' }))
				].filter((part) => part.bytes > 0)
	);

	/** Whole-system I/O, not scoped to `primaryFilesystem`. */
	const diskReadRate = $derived(vitals?.disk_io?.read_bytes_per_second ?? null);
	const diskWriteRate = $derived(vitals?.disk_io?.write_bytes_per_second ?? null);

	const scanTime = $derived(
		cleanupScan.updatedAt?.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) ??
			null
	);

	/** "9.4 GB" → value "9.4", unit "GB": the figure is set large, its unit small beside it. */
	function figure(text: string): { value: string; unit: string } {
		const match = /^([\d.,]+)\s*(.*)$/.exec(text);
		return match ? { value: match[1], unit: match[2] } : { value: text, unit: '' };
	}

	const hero = $derived(figure(formatBytes(cleanupBytes ?? 0)));
	/** What the figure counts and what it leaves out, for whoever stops on it. */
	const heroSource = $derived(
		`Found${scanTime ? ` at ${scanTime}` : ''} in your user cache, Trash and package downloads. Developer caches, leftovers and large files are counted in the Cleaner.`
	);
	/** A percentage is read as one token, so CPU keeps its sign on the figure. */
	const cpuFigure = $derived({ value: formatCpu(cpuOverall), unit: '' });
	const memFigure = $derived(vitals ? figure(formatMemory(memoryUsedKb)) : { value: '—', unit: '' });
	const diskFigure = $derived(primaryCapacity ? figure(formatBytes(primaryCapacity.available_bytes)) : null);
	const netFigure = $derived(figure(formatRate(vitals?.network?.down_bytes_per_second ?? null)));

	$effect(() => {
		onScanningChange(scanning);
	});

	/**
	 * Runs both scans one after another. "Stop" only prevents the *next* scan from starting —
	 * an in-flight `invoke()` cannot be cancelled, so stopping mid-scan still waits for the
	 * call already running.
	 */
	async function runSmartScan() {
		if (scanning) return;
		scanning = true;
		cancelRequested = false;

		cleanupStatus = 'running';
		cleanupError = null;
		const cleanupToken = cleanupScan.begin();
		cleanupScan.pending = true;
		try {
			// Into the shared store: this is the same scan the Cleaner runs.
			cleanupScan.set(await invoke<CleanupReport>('scan_cleanup'), cleanupToken);
			cleanupStatus = 'done';
		} catch (cause) {
			if (cleanupScan.current(cleanupToken)) {
				cleanupScan.error = String(cause);
				if (cleanupScan.result !== null) toasts.error(String(cause));
			}
			cleanupError = String(cause);
			cleanupStatus = 'error';
		} finally {
			if (cleanupScan.current(cleanupToken)) cleanupScan.pending = false;
		}
		void refreshFilesystems();

		if (cancelRequested) {
			scanning = false;
			return;
		}

		updatesStatus = 'running';
		updatesError = null;
		const updatesToken = updatesScan.begin();
		updatesScan.pending = true;
		try {
			updatesScan.set(await invoke<UpdateReport>('scan_updates'), updatesToken);
			updatesStatus = 'done';
		} catch (cause) {
			if (updatesScan.current(updatesToken)) {
				updatesScan.error = String(cause);
				if (updatesScan.result !== null) toasts.error(String(cause));
			}
			updatesError = String(cause);
			updatesStatus = 'error';
		} finally {
			if (updatesScan.current(updatesToken)) updatesScan.pending = false;
		}

		scanning = false;
	}

	function stopSmartScan() {
		cancelRequested = true;
	}

	/** The page header's Refresh on Home: re-measure, the same run as the Smart Scan button. */
	export function rescan() {
		void runSmartScan();
	}

	/**
	 * Clears the kernel's reclaimable page cache — the one action on Home that changes the
	 * machine. The dialog closes on confirm (the polkit prompt is its own native dialog), and
	 * `vitalsRefresh.refresh({ requireFollowUp: true })` re-reads the figure afterwards so the
	 * cell shows what actually happened, not what was hoped for.
	 */
	async function confirmDropPageCache() {
		ramCacheDialogOpen = false;
		try {
			const message = await invoke<string>('drop_page_cache');
			toasts.success(message);
			await vitalsRefresh.refresh({ requireFollowUp: true });
		} catch (cause) {
			toasts.error(String(cause));
		}
	}

	onMount(() => {
		// One reading regardless of the interval — including when the dashboard opens paused.
		void vitalsRefresh.refresh();

		// Fire-and-forget so the screen paints immediately and the focal figures fill in behind
		// "Scanning…". Shared with the Cleaner, Updates and Disk screens.
		void ensureScanned(cleanupScan, 'scan_cleanup');
		void ensureScanned(updatesScan, 'scan_updates');
		void ensureScanned(filesystemsScan, 'list_filesystems');
		void diskShape.read();
	});

	/**
	 * The timer, re-armed whenever the interval changes. `pollMs <= 0` is paused. The cleanup
	 * only clears this component's own timer — a round trip `vitalsRefresh` already started is
	 * its own to finish.
	 */
	$effect(() => {
		if (pollMs <= 0) return;
		const timer = setInterval(() => void vitalsRefresh.refresh(), pollMs);
		return () => clearInterval(timer);
	});
</script>

{#snippet fact(name: string, text: string, title?: string)}
	<div {title}><dt>{name}</dt><dd data-figure>{text}</dd></div>
{/snippet}

{#snippet instrumentHead(title: string, hardware: string | null)}
	<header class="inst-head">
		<h3 class="inst-title">{title}<ChevronRight class="go" size={15} strokeWidth={2} aria-hidden="true" /></h3>
		<p class="hardware" title={hardware}>{hardware ?? ''}</p>
	</header>
{/snippet}

{#snippet scanButton()}
	<!-- Phase 31B restores the Uiverse reference button verbatim (Desktop/uiverse_components):
	     the same arr-1/arr-2/circle/text structure and cubic-bezier transitions, the only
	     change being `greenyellow` swapped for `--color-scan-accent`. Phase 61C keeps it as
	     the scan verb whenever there is no result to review, and as "Stop" while it runs. -->
	<button
		type="button"
		class="animated-button"
		class:scanning
		onclick={scanning ? stopSmartScan : runSmartScan}
	>
		<svg viewBox="0 0 24 24" class="arr-2" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
			<path
				d="M16.1716 10.9999L10.8076 5.63589L12.2218 4.22168L20 11.9999L12.2218 19.778L10.8076 18.3638L16.1716 12.9999H4V10.9999H16.1716Z"
			></path>
		</svg>
		<span class="text">{scanning ? 'Stop' : 'Run Smart Scan'}</span>
		<span class="circle"></span>
		<svg viewBox="0 0 24 24" class="arr-1" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
			<path
				d="M16.1716 10.9999L10.8076 5.63589L12.2218 4.22168L20 11.9999L12.2218 19.778L10.8076 18.3638L16.1716 12.9999H4V10.9999H16.1716Z"
			></path>
		</svg>
	</button>
{/snippet}

<div class="home">
	<section class="focal" aria-label="Summary">
		<!-- The window has no titlebar of its own: this head is what a person drags it by. -->
		<header class="head" data-tauri-drag-region>
			<div class="titles" data-metric="cleanup" aria-live="polite" data-tauri-drag-region>
				<h1 class="sr-only">Home</h1>
				{#if cleanupParts !== null && cleanupStatus !== 'running'}
					<h2 class="hero" title={heroSource}>
						<span data-figure>{hero.value}</span>
						<span class="unit">{hero.unit} can be freed</span>
					</h2>
				{:else}
					<h2 class="hero">{cleanupStateLabel}</h2>
				{/if}
				{#if cleanupFailure}
					<p class="lede">The cleanup scan could not finish: {cleanupFailure}</p>
				{:else if cleanupParts === null && !cleanupPending}
					<p class="lede">
						Smart Scan measures your cache, Trash and package downloads and checks for updates. It only looks;
						nothing is changed.
					</p>
				{:else if cleanupPending && cleanupParts === null}
					<p class="lede">Measuring your cache, Trash and package downloads. Nothing is changed.</p>
				{:else if foundSentence}
					<p class="lede" data-figure>{foundSentence}</p>
				{/if}
			</div>

			<div class="verbs">
				{#if actions}{@render actions()}{/if}
				<RefreshControl title="Home" updatedAt={cleanupScan.updatedAt} refreshing={scanning} onRefresh={rescan} />
				{#if cleanupParts === null || scanning}
					{@render scanButton()}
				{:else}
					<button type="button" class="btn btn-lg btn-primary" onclick={() => onNavigate('cleaner')}>
						{cleanupBytes ? `Review ${formatBytes(cleanupBytes)}…` : 'Open Cleaner'}
					</button>
				{/if}
			</div>
		</header>

		{#if slabModel}
			<div class="stage" data-testid="disk-slab">
				<DiskSlab
					model={slabModel}
					hot={slabHot}
					onHot={(id) => (slabHot = id)}
					onPick={({ band }) => onNavigate(band === FREED ? 'cleaner' : 'disk')}
				/>
			</div>
		{/if}

		{#if slabModel}
			<!-- Every part of the slab by name and size, however thin it is drawn. -->
			<ul class="disk-key" aria-label="What is on this disk">
				{#each diskParts as part (part.id)}
					<li
						class:hot={slabHot === part.id}
						onpointerenter={() => (slabHot = part.id)}
						onpointerleave={() => (slabHot = null)}
					>
						<span class="swatch" class:pale={part.id === 'free' || part.id === 'reserved'} style:background={part.color} aria-hidden="true"></span>
						<span class="part-name">{part.label}</span>
						<span class="part-size" data-figure>{formatBytes(part.bytes)}</span>
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="line updates" data-metric="updates" aria-live="polite" aria-label="Updates">
		{#if updateParts !== null}
			{#if failedManagers.length > 0 && !updatesCount}
				<h2 class="line-title">Update count unavailable</h2>
			{:else}
				<h2 class="line-title">
					<span data-figure>{updatesCount}</span>
					<span class="unit">{updatesCount === 1 ? 'update pending' : 'updates pending'}</span>
				</h2>
			{/if}
			<dl class="figures managers">
				{#each managers as m (m.key)}
					<div class:none={!updateParts[m.key]}><dt>{m.name}</dt><dd data-figure>{updateParts[m.key]}</dd></div>
				{/each}
			</dl>
			{#if failedManagers.length > 0}
				<p class="line-note">Could not check {failedManagers.join(', ')}.</p>
			{/if}
		{:else}
			<h2 class="line-title">{updatesStateLabel}</h2>
			<p class="line-note">
				{#if updatesFailure}
					The update check could not finish: {updatesFailure}
				{:else}
					Checking installed package managers without changing anything.
				{/if}
			</p>
		{/if}
		<button type="button" class="btn btn-sm btn-secondary open-updates" onclick={() => onNavigate('updates')}>
			Open Updates
		</button>
	</section>

	{#if ramCacheDialogOpen}
		<RamCacheConfirmDialog
			reclaimableLabel={formatMemory(memoryCachedKb)}
			onCancel={() => (ramCacheDialogOpen = false)}
			onConfirm={confirmDropPageCache}
		/>
	{/if}

	<section class="now" aria-labelledby="now-title">
		<div class="now-head">
			<h2 id="now-title" class="now-title">Right now</h2>
			<!--
				Paused says so, and says *when*: a frozen figure with a timestamp beside it is the only
				honest version of this state.
			-->
			{#if paused}
				<p class="poll-state" role="status">
					<Pause size={13} strokeWidth={2} aria-hidden="true" />
					Paused — showing the reading taken at {lastPolledLabel}.
				</p>
			{/if}
			<RefreshInterval milliseconds={pollMs} onChange={onIntervalChange} />
		</div>

		<!--
			Phase 64: four columns and no boxes. Each one is read the same way down — what is measured,
			the reading, the readings before it as one solid shape, what it is made of, the rest of the
			figures — and is one click target (`.cell-link`) into the screen that can act on it.
		-->
		<div class="instruments">
			<article class="instrument" data-metric="cpu" aria-label="CPU">
				<button
					type="button"
					class="cell-link"
					aria-label="CPU {formatCpu(cpuOverall)} — show running apps"
					onclick={() => onNavigate('applications')}
				></button>
				{@render instrumentHead('CPU', vitals?.cpu_model_name ?? null)}
				<p class="reading"><span class="reading-value" data-figure>{cpuFigure.value}</span></p>
				<div class="plot">
					{#if hasBaseline}
						<Silhouette
							top={cpuHistory}
							max={100}
							format={formatCpu}
							from={cpuSpanLabel}
							to={nowLabel}
							label="CPU load over the last {cpuHistory.length} readings"
						/>
					{:else}
						<p class="measuring">Measuring… CPU usage needs a second reading</p>
					{/if}
				</div>
				<div
					class="cores"
					class:two-rows={perCore.length > 24}
					style:--cols={coreColumns}
					data-testid="cores"
					aria-hidden="true"
				>
					{#each perCore as load, index (index)}
						<span class="core" class:unknown={load === null}
							>{#if load !== null}<i style:height="{Math.min(Math.max(load, 0), 100)}%"></i>{/if}</span
						>
					{/each}
				</div>
				<dl class="facts">
					{@render fact(coreCountLabel, `busiest ${formatCpu(busiestCore)}`)}
					{@render fact('Speed', formatFrequency(vitals?.cpu_frequency_ghz ?? null))}
					{@render fact('Package', temperatureLabel)}
					{@render fact('Load average', [0, 1, 2].map((i) => formatLoad(loadAverage?.[i])).join('  '), 'Over the last 1, 5 and 15 minutes')}
					{@render fact('Processes', formatCount(taskCount))}
					{@render fact('Threads', formatCount(threadCount))}
				</dl>
			</article>

			<article class="instrument" data-metric="memory" aria-label="Memory">
				<button
					type="button"
					class="cell-link"
					aria-label="Memory {formatMemory(memoryUsedKb)} in use — show running apps"
					onclick={() => onNavigate('applications')}
				></button>
				{@render instrumentHead(
					'Memory',
					memoryTotalKb > 0 ? `${formatMemory(memoryTotalKb)} usable by the system` : null
				)}
				<p class="reading">
					<span class="reading-value" data-figure>{memFigure.value}</span>
					<span class="unit">{memFigure.unit} in use</span>
				</p>
				<div class="plot">
					<Silhouette
						top={memHistory}
						max={100}
						format={formatShare}
						from={memSpanLabel}
						to={nowLabel}
						label="Memory in use over the last {memHistory.length} readings"
					/>
				</div>
				{#if memoryComposition}
					<div class="comp-bar" data-testid="memory-composition" aria-hidden="true">
						<i class="s1" style:width="{percentOfTotal(memoryComposition.usedKb)}%"></i>
						<i class="s2" style:width="{percentOfTotal(memoryComposition.cacheKb)}%"></i>
					</div>
				{:else}
					<div class="comp-bar" aria-hidden="true"></div>
				{/if}
				<dl class="facts">
					<div>
						<dt><i class="key s1"></i>In use</dt>
						<dd data-figure>
							{memoryComposition ? formatMemory(memoryComposition.usedKb) : '—'}
							{#if memoryUsedPercent !== null}<span class="muted">{formatShare(memoryUsedPercent)}</span>{/if}
						</dd>
					</div>
					<div>
						<dt><i class="key s2"></i>Cache</dt>
						<dd>
							<button type="button" class="drop-cache" title="The kernel frees this on demand" onclick={() => (ramCacheDialogOpen = true)}>
								Drop cache…
							</button>
							<span data-figure>{memoryComposition ? formatMemory(memoryComposition.cacheKb) : '—'}</span>
						</dd>
					</div>
					<div>
						<dt><i class="key s3"></i>Free</dt>
						<dd data-figure>{memoryComposition ? formatMemory(memoryComposition.freeKb) : '—'}</dd>
					</div>
					{@render fact('Available', vitals ? formatMemory(memoryAvailableKb) : '—')}
					<div>
						<dt>Swap</dt>
						<dd data-figure>
							{#if !summary}—{:else if swapTotalKb > 0}{formatMemory(summary.swap_used_kilobytes ?? 0)}
								<span class="muted">of {formatMemory(swapTotalKb)}</span>{:else}None{/if}
						</dd>
					</div>
					<div>
						<dt>Biggest app</dt>
						<dd class="named">
							{#if topProcess}<span class="who">{topProcess.name}</span>
								<span class="muted" data-figure>{formatMemory(topProcess.memory_kilobytes)}</span>{:else}—{/if}
						</dd>
					</div>
				</dl>
			</article>

			<article class="instrument" data-metric="disk" aria-label="Disk">
				<button type="button" class="cell-link" aria-label="Disk — show storage" onclick={() => onNavigate('disk')}
				></button>
				{@render instrumentHead(
					'Disk',
					primaryFilesystem ? `${primaryFilesystem.medium_label} · mounted at ${primaryFilesystem.mount_point}` : null
				)}
				{#if diskFigure === null}
					<p class="card-empty">{diskEmptyReason}</p>
				{:else}
					<p class="reading">
						<span class="reading-value" data-figure>{diskFigure.value}</span>
						<span class="unit">{diskFigure.unit} free</span>
					</p>
				{/if}
				<div class="plot">
					<Silhouette
						top={diskReadHistory}
						bottom={diskWriteHistory}
						format={formatRate}
						minCeiling={1024}
						from={diskSpanLabel}
						to={nowLabel}
						label="Disk read and write over the last {diskReadHistory.length} readings"
					/>
				</div>
				{#if primaryFilesystem !== null && primaryCapacity !== null}
					<div
						class="meter"
						role="meter"
						aria-valuenow={Math.round(diskUsedFraction * 100)}
						aria-valuemin="0"
						aria-valuemax="100"
						aria-label="{primaryFilesystem.mount_point} is {Math.round(diskUsedFraction * 100)}% full"
					>
						<div class="fill" class:tight={diskUsedFraction >= 0.9} style:transform="scaleX({diskUsedFraction})"></div>
					</div>
				{/if}
				<dl class="facts">
					<div><dt><i class="key s1"></i>Reading</dt><dd data-figure>{formatRate(diskReadRate)}</dd></div>
					<div><dt><i class="key s2"></i>Writing</dt><dd data-figure>{formatRate(diskWriteRate)}</dd></div>
					{#if primaryFilesystem !== null && primaryCapacity !== null}
						{@render fact('Full', `${Math.round(diskUsedFraction * 100)}%`)}
						{@render fact('Used', formatBytes(primaryCapacity.used_bytes))}
						{@render fact('Total', formatBytes(primaryCapacity.total_bytes))}
						{@render fact('Filesystem', primaryFilesystem.fs_type)}
					{/if}
				</dl>
			</article>

			<article class="instrument" data-metric="network" aria-label="Network">
				<button type="button" class="cell-link" aria-label="Network — show open ports" onclick={() => onNavigate('ports')}
				></button>
				{@render instrumentHead(
					'Network',
					vitals?.network_interface
						? [networkIfaceKindLabel, vitals.network_interface.name].filter(Boolean).join(' · ')
						: null
				)}
				<p class="reading">
					<span class="reading-value" data-figure>{netFigure.value}</span>
					<span class="unit">{netFigure.unit} down</span>
				</p>
				<div class="plot">
					<Silhouette
						top={netDownHistory}
						bottom={netUpHistory}
						format={formatRate}
						minCeiling={1024}
						from={netSpanLabel}
						to={nowLabel}
						label="Network download and upload over the last {netDownHistory.length} readings"
					/>
				</div>
				<div class="comp-bar" data-testid="network-composition" aria-hidden="true">
					{#if networkSessionTotal > 0}
						<i class="s1" style:width="{(networkDownTotal / networkSessionTotal) * 100}%"></i>
						<i class="s2" style:width="{(networkUpTotal / networkSessionTotal) * 100}%"></i>
					{/if}
				</div>
				<dl class="facts" title="Totals count from when you opened Home">
					<div><dt><i class="key s1"></i>Downloaded</dt><dd data-figure>{formatBytes(networkDownTotal)}</dd></div>
					<div><dt><i class="key s2"></i>Uploaded</dt><dd data-figure>{formatBytes(networkUpTotal)}</dd></div>
					{@render fact('Upload', formatRate(vitals?.network?.up_bytes_per_second ?? null))}
					{@render fact(
						'Peak down',
						networkReadings > 0 || networkDownPeak > 0 ? formatRate(networkDownPeak) : '—'
					)}
					<div>
						<dt>Readings</dt>
						<dd data-figure data-testid="network-readings">
							{netDownHistory.length > 0 ? `${networkReadings} of ${netDownHistory.length}` : '—'}
						</dd>
					</div>
					{@render fact('Interval', intervalLabel(pollMs))}
				</dl>
			</article>
		</div>
	</section>

	{#if vitalsError}
		<p class="error" role="alert">{vitalsError}</p>
	{/if}
</div>

<style>
	h2,
	h3 {
		margin: 0;
		color: var(--color-ink);
	}

	.home {
		display: flex;
		flex-direction: column;
		container: home / inline-size;
	}

	.focal {
		display: flex;
		flex-direction: column;
	}

	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-4);
	}

	.titles {
		display: grid;
		flex: 1 1 20rem;
		gap: var(--space-1);
		min-width: 0;
	}

	.hero {
		font-family: var(--font-display);
		font-size: var(--text-4xl);
		font-weight: 620;
		letter-spacing: var(--tracking-4xl);
		line-height: var(--leading-tight);
		font-variant-numeric: tabular-nums;
	}

	.lede {
		margin: 0;
		max-width: 100ch;
		text-wrap: pretty;
		font-size: var(--text-base);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
	}

	.verbs {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-height: calc(var(--text-4xl) * var(--leading-tight));
	}

	.verbs > :global(:last-child) {
		margin-left: var(--space-3);
	}

	/* The slab's own caption stands in the space above it. */
	.stage {
		height: clamp(10rem, 26vh, 19rem);
		margin-top: 4.25rem;
	}

	/* The key is part of the picture: pointing at a name lights its part and the reverse. */
	.disk-key {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-6);
		margin: var(--space-6) 0 0;
		padding: 0;
		list-style: none;
		font-size: var(--text-sm);
	}

	.disk-key li {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		transition: opacity var(--motion-base) var(--ease-standard);
	}

	.disk-key:has(.hot) li:not(.hot) {
		opacity: 0.5;
	}

	.swatch,
	.key {
		flex-shrink: 0;
		width: var(--space-3);
		height: var(--space-3);
		border-radius: var(--radius-mark);
	}

	/* Free space is nearly the page's own colour: its swatch needs an edge to be seen. */
	.swatch.pale {
		border: 1px solid var(--color-ink-faint);
	}

	.part-name {
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.part-size {
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-muted);
	}

	.line {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-1) var(--space-6);
		min-height: var(--control-lg);
	}

	.focal + .line {
		margin-top: var(--space-6);
	}

	.line-title {
		flex: 0 0 9.5rem;
		font-size: var(--text-base);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}

	.figures {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-1) var(--space-6);
		margin: 0;
		font-size: var(--text-sm);
	}

	.figures div {
		display: flex;
		gap: var(--space-2);
	}

	.figures dt {
		color: var(--color-ink-muted);
	}

	.figures dd {
		margin: 0;
		font-weight: var(--font-weight-medium);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
	}

	.managers .none dd {
		color: var(--color-ink-faint);
	}

	.line-note {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.open-updates {
		margin-left: auto;
	}

	.now {
		margin-top: var(--space-6);
	}

	.now-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2) var(--space-4);
		margin-bottom: var(--space-4);
	}

	.now-head > :global(:last-child) {
		margin-left: auto;
	}

	.now-title {
		font-size: var(--text-xl);
		font-weight: 600;
		letter-spacing: var(--tracking-xl);
	}

	.poll-state {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.instruments {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: var(--space-7) 2.25rem;
	}

	.instrument {
		position: relative;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-content: start;
	}

	.instrument[data-metric='cpu'] {
		--metric: var(--metric-cpu);
	}

	.instrument[data-metric='memory'] {
		--metric: var(--metric-memory);
	}

	.instrument[data-metric='disk'] {
		--metric: var(--metric-disk);
	}

	.instrument[data-metric='network'] {
		--metric: var(--metric-network);
	}

	/* The whole column is one button, under its content; the content lets the pointer through. */
	.cell-link {
		position: absolute;
		inset: calc(-1 * var(--space-3));
		padding: 0;
		border: 0;
		border-radius: var(--radius-lg);
		background: none;
		cursor: pointer;
		transition: background-color var(--motion-fast) var(--ease-standard);
	}

	.cell-link:hover {
		background: color-mix(in srgb, var(--color-ink) 4%, transparent);
	}

	.cell-link:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: -2px;
	}

	.instrument > :not(.cell-link) {
		position: relative;
		pointer-events: none;
	}

	.inst-head {
		display: grid;
		min-width: 0;
	}

	.inst-title {
		display: flex;
		align-items: center;
		gap: var(--space-1);
		font-size: var(--text-base);
		font-weight: 550;
		color: var(--color-ink-muted);
		transition: color var(--motion-fast) var(--ease-standard);
	}

	.inst-title :global(.go) {
		opacity: 0;
		transform: translateX(-6px);
		transition:
			opacity var(--motion-fast) var(--ease-standard),
			transform var(--motion-spring) var(--ease-spring);
	}

	.cell-link:is(:hover, :focus-visible) ~ .inst-head .inst-title {
		color: var(--color-ink);
	}

	.cell-link:is(:hover, :focus-visible) ~ .inst-head :global(.go) {
		opacity: 1;
		transform: none;
	}

	.hardware {
		overflow: hidden;
		min-height: 1.3em;
		margin: 0;
		font-size: var(--text-xs);
		line-height: 1.3;
		text-overflow: ellipsis;
		white-space: nowrap;
		color: var(--color-ink-faint);
	}

	.reading {
		display: flex;
		align-items: baseline;
		gap: var(--space-2);
		margin: var(--space-2) 0 0;
		white-space: nowrap;
	}

	.reading-value {
		font-size: var(--text-3xl);
		font-weight: 600;
		letter-spacing: var(--tracking-3xl);
		line-height: var(--leading-tight);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
	}

	.reading .unit {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.plot {
		--spark-ink: var(--metric);
		min-height: 5.5rem;
		margin-top: var(--space-3);
	}

	.measuring {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.cores,
	.comp-bar,
	.meter {
		height: var(--space-2);
		margin-top: var(--space-4);
	}

	.cores {
		display: grid;
		grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
		align-items: stretch;
		gap: 3px;
	}

	.cores.two-rows {
		grid-template-rows: repeat(2, minmax(0, 1fr));
	}

	.core {
		position: relative;
		overflow: hidden;
		border-radius: var(--radius-xs);
		background: var(--color-surface-3);
	}

	/* A core the kernel gave no figure for: an empty outline, never a zero-height bar that would
	   read as "idle". */
	.core.unknown {
		background: none;
		outline: 1px solid var(--color-hairline);
		outline-offset: -1px;
	}

	.core i {
		position: absolute;
		inset: auto 0 0;
		min-height: 1px;
		background: var(--metric);
		transition: height var(--motion-flow) var(--ease-flow);
	}

	.comp-bar,
	.meter {
		display: flex;
		gap: 2px;
		overflow: hidden;
		border-radius: var(--radius-pill);
		background: var(--color-surface-3);
	}

	.comp-bar i {
		display: block;
		height: 100%;
		transition: width var(--motion-flow) var(--ease-flow);
	}

	.s1 {
		background: var(--metric);
	}

	.s2 {
		background: color-mix(in srgb, var(--metric) 45%, transparent);
	}

	.s3 {
		background: var(--color-surface-3);
	}

	.fill {
		width: 100%;
		height: 100%;
		background: var(--metric-disk);
		transform-origin: left center;
		transition: transform var(--motion-flow) var(--ease-flow);
	}

	/* At 90% the bar turns danger red: a nearly full root filesystem is the one disk figure on
	   this screen that needs attention. */
	.fill.tight {
		background: var(--color-danger);
	}

	.facts {
		margin: var(--space-3) 0 0;
		font-size: var(--text-sm);
	}

	.facts div {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3);
		height: 1.75rem;
	}

	/* The app is not selectable by default; a figure is what a person copies out of it. */
	.reading-value,
	.facts dd {
		user-select: text;
	}

	.facts dt {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		flex-shrink: 0;
		color: var(--color-ink-muted);
	}

	.facts dd {
		overflow: hidden;
		margin: 0;
		text-overflow: ellipsis;
		white-space: pre;
		font-variant-numeric: tabular-nums;
		color: var(--color-ink);
	}

	/* A long name gives way; its figure never does. */
	.facts .named {
		display: flex;
		gap: var(--space-2);
		min-width: 0;
	}

	.named .who {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.named .muted {
		flex: none;
	}

	.muted {
		color: var(--color-ink-faint);
	}

	/* The one verb inside a column: above the column's own link. */
	.drop-cache {
		margin-right: var(--space-2);
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: var(--color-ink-muted);
		text-decoration: underline;
		text-decoration-color: var(--color-ink-faint);
		text-underline-offset: 3px;
		cursor: pointer;
		pointer-events: auto;
	}

	.drop-cache:hover {
		color: var(--color-ink);
	}

	.card-empty {
		margin: var(--space-2) 0 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.error {
		margin: var(--space-4) 0 0;
		font-size: var(--text-sm);
		color: var(--color-danger);
	}

	@container home (max-width: 58rem) {
		.instruments {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	/*
	 * Phase 31B — the Uiverse reference button (`Desktop/uiverse_components`, "Per il tasto Run
	 * smart scan"), reproduced verbatim: same markup, same four transitions, same
	 * `cubic-bezier(0.23, 1, 0.32, 1)` easing. Phase 29's translation of this button stripped the
	 * ring and the bursting circle fill for the Inverted Fill Rule's sake — this phase restores
	 * both on explicit developer instruction. The *only* substitution against the source is
	 * `greenyellow` -> `--color-scan-accent`, plus its hover-state ink colour, likewise named as
	 * `--color-scan-accent-ink` instead of repeated as a literal — see both tokens' own
	 * definition comments in `app.css` for why each is a new token rather than a repeat of one
	 * of the other candidates DESIGN.md reserves for different jobs.
	 *
	 * Phase 31C — the source's own numbers were sized for a standalone demo, not a `.action-row`
	 * sitting among the rest of this app's chrome, and read as oversized next to it. Every size
	 * below (padding, the icon docking offsets, the text's own slide distance, the SVG width, the
	 * circle) is scaled by the same ~0.6, keeping every ratio between them — and so the geometry
	 * of the animation — intact; only `font-size` breaks from that scale, floored at 13px rather
	 * than the ~10px a strict 0.6 would give, because a strictly proportional label stops being
	 * legible before the rest of the chrome stops looking oversized. Colour, easing, transition
	 * durations and every non-size value are still the source's own, untouched.
	 *
	 * Phase 31D — that uniform 0.6 scale was wrong for exactly one property: `:hover .circle`'s
	 * target size. Every *visible* dimension needed to shrink for proportion, but `.circle` is not
	 * a visible element with a correct size of its own — it is a full-bleed colour wash, clipped by
	 * `overflow: hidden` on the button, whose only job is to grow past the button's own edges
	 * before the transition ends. Scaling its target down to 132px along with everything else left
	 * it short of the smaller button's own half-width (~150–165px wide at this font/padding, so
	 * ~75–82px from centre to edge) — the wash could never reach the button's own left/right ends,
	 * so hovering left a visible sliver of the old (unfilled) background at both sides for the
	 * animation's entire second half, reading as the fill "breaking" at the edges. `:hover .circle`
	 * reverts to the source's own literal `220px`: comfortably larger than this button could ever
	 * need regardless of which label is showing ("Run Smart Scan" vs. "Stop"), and — because
	 * `overflow: hidden` clips it either way — its true diameter was never something the eye could
	 * judge as "proportionate" or not in the first place. `overflow: hidden`, the border, and both
	 * border-radius values were checked against this same failure and are unrelated: all three are
	 * exactly the source's own numbers, unchanged since 31B, and were never the defect.
	 */
	.animated-button {
		position: relative;
		display: flex;
		align-items: center;
		gap: 4px;
		padding: 10px 22px;
		border: 4px solid;
		border-color: transparent;
		font-size: 13px;
		background-color: inherit;
		border-radius: var(--radius-pill);
		font-weight: 600;
		color: var(--color-scan-accent);
		box-shadow: 0 0 0 2px var(--color-scan-accent);
		cursor: pointer;
		overflow: hidden;
		transition: all 0.6s cubic-bezier(0.23, 1, 0.32, 1), filter 0.6s cubic-bezier(0.23, 1, 0.32, 1);
		/* Phase 31M: the ring stays the exact `RING_SHADOW` spread shape `tests/phase-19a/
		   tokens.test.ts` pins — the satin glow that reads as "white, softly lit" instead of
		   "white, flat" is layered on entirely through `filter`, a property that regex has no
		   opinion on. */
		filter: drop-shadow(0 0 6px color-mix(in srgb, var(--color-scan-accent) 45%, transparent));
	}

	.animated-button svg {
		position: absolute;
		width: 14px;
		fill: var(--color-scan-accent);
		z-index: 9;
		transition: all 0.8s cubic-bezier(0.23, 1, 0.32, 1);
	}

	.animated-button .arr-1 {
		right: 10px;
	}

	.animated-button .arr-2 {
		left: -25%;
	}

	.animated-button .circle {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		width: 12px;
		height: 12px;
		background-color: var(--color-scan-accent);
		border-radius: 50%;
		opacity: 0;
		transition: all 0.8s cubic-bezier(0.23, 1, 0.32, 1);
	}

	/* Fix, post-40 — same reasoning as `.console-title` above: this label ("Run Smart Scan" /
	   "Stop") must not wrap, or the button's min-content shrinks to its longest *word* instead
	   of the whole phrase, and the dock column could then be squeezed narrower than the ~230px
	   the layout is built around. */
	.animated-button .text {
		position: relative;
		z-index: 1;
		transform: translateX(-7px);
		transition: all 0.8s cubic-bezier(0.23, 1, 0.32, 1);
		white-space: nowrap;
	}

	.animated-button:hover {
		box-shadow: 0 0 0 12px transparent;
		color: var(--color-scan-accent-ink);
		border-radius: var(--radius-md);
		filter: drop-shadow(0 0 14px color-mix(in srgb, var(--color-scan-accent) 65%, transparent));
	}

	.animated-button:hover .arr-1 {
		right: -25%;
	}

	.animated-button:hover .arr-2 {
		left: 10px;
	}

	.animated-button:hover .text {
		transform: translateX(7px);
	}

	.animated-button:hover svg {
		fill: var(--color-scan-accent-ink);
	}

	.animated-button:active {
		scale: 0.95;
		box-shadow: 0 0 0 4px var(--color-scan-accent);
		filter: drop-shadow(0 0 4px color-mix(in srgb, var(--color-scan-accent) 70%, transparent));
	}

	/* The pulse that plays while a scan is running: the same satin glow, breathing between its
	   resting and hover intensities. `animation`, not a `transition` retrigger, since this is a
	   loop with no discrete end state to transition toward. */
	.animated-button.scanning {
		animation: satin-pulse 1.6s ease-in-out infinite;
	}

	@keyframes satin-pulse {
		0%,
		100% {
			filter: drop-shadow(0 0 6px color-mix(in srgb, var(--color-scan-accent) 45%, transparent));
		}
		50% {
			filter: drop-shadow(0 0 18px color-mix(in srgb, var(--color-scan-accent) 75%, transparent));
		}
	}

	.animated-button:hover .circle {
		width: 220px;
		height: 220px;
		opacity: 1;
	}

	/* Not in the source (a static demo has no keyboard user to serve) but required here: a
	   focus ring, in the same accent, for anyone tabbing to the button rather than hovering it. */
	.animated-button:focus-visible {
		outline: 2px solid var(--color-scan-accent);
		outline-offset: 2px;
	}

	@media (prefers-reduced-motion: reduce) {
		.animated-button,
		.animated-button svg,
		.animated-button .circle,
		.animated-button .text,
		.cell-link,
		.inst-title,
		.inst-title :global(.go),
		.core i,
		.comp-bar i,
		.fill {
			transition: none;
		}

		.animated-button.scanning {
			animation: none;
		}
	}
</style>
