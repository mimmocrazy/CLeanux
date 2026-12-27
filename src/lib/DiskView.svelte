<script module lang="ts">
	import type { DiskReport } from './headerFigures';

	/** What the view tells the shell: the figures for the header, and whether Refresh can run. */
	export interface DiskViewReport extends DiskReport {
		scanning: boolean;
		/** False until a folder has been picked: there is nothing to re-measure yet. */
		canRescan: boolean;
		/** When the shown walk finished; `null` for one restored from earlier in the session. */
		at: Date | null;
	}
</script>

<script lang="ts">
	import { t } from './i18n/index.svelte';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import { onMount } from 'svelte';
	import HardDrive from '@lucide/svelte/icons/hard-drive';
	import DiskDeleteConfirmDialog from './DiskDeleteConfirmDialog.svelte';
	import DiskTree from './DiskTree.svelte';
	import EmptyState from './EmptyState.svelte';
	import FilesystemBars from './FilesystemBars.svelte';
	import FootnoteBand from './FootnoteBand.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Select from './Select.svelte';
	import Skeleton from './Skeleton.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { diskCaveats } from './diskCaveats';
	import { diskShape } from './stores/diskShape.svelte';
	import { ensureScanned, filesystemsScan, refreshFilesystems } from './stores/scans.svelte';
	import type { DiskEntry, DiskLevel, DiskScan } from './types';
	import { formatBytes } from './format';
	import { toasts } from './toasts.svelte';
	import { TILE_LIMIT } from './viz/mosaicModel';

	/**
	 * The "Disk" tab: where the space actually went.
	 *
	 * One walk produces one tree, kept in the backend; opening a folder asks for that level and
	 * gets it out of memory, so a child's size can never contradict the total shown above it.
	 *
	 * **Nothing is measured on mount.** Walking a home directory is the most expensive thing
	 * this app does, and doing it unasked — then again on every return to the tab — is work
	 * nobody requested. What mount *does* ask for is `last_disk_scan`, which reads the tree the
	 * backend is already holding and touches no filesystem at all. So the first visit shows an
	 * empty state, and every visit after a scan shows that scan instantly.
	 *
	 * The tree itself has no entry in `stores/scans.svelte.ts`, deliberately: it can hold
	 * millions of nodes and already lives one process down. Mirroring it into the frontend
	 * would duplicate hundreds of megabytes to save a call that costs nothing. The mount list
	 * below is a different matter — small and shared with `HomeView` via `filesystemsScan`.
	 *
	 * The shape is checked rather than assumed, same as the old per-view `loadFilesystems()`
	 * did before this store was shared: `rootOptions` maps over this, so a response that is not
	 * actually an array must render as an empty list rather than take the whole view down.
	 */
	interface Props {
		/** Phase 61D: the header's figures and Refresh live in the shell, fed from here. */
		onReport?: (report: DiskViewReport) => void;
	}

	const { onReport }: Props = $props();

	const filesystems = $derived(
		Array.isArray(filesystemsScan.result) ? filesystemsScan.result : []
	);
	let scan = $state<DiskScan | null>(null);
	let level = $state<DiskLevel | null>(null);

	/**
	 * Phase 31R: the folder picker starts on a real placeholder, not on Home folder's own
	 * value (`''`). It used to default straight to `''`, which made the trigger read "Home
	 * folder" before anyone had chosen anything — contradicting the empty state's own "Select a
	 * folder to analyze" invitation, and giving a first-time visitor no cue that a choice was
	 * still waiting to be made. `UNSELECTED_ROOT` can never collide with a real option: `''` is
	 * already Home folder's own value, and every mount point is an absolute path starting with
	 * `/`.
	 */
	const UNSELECTED_ROOT = '__unselected__';
	let root = $state<string>(UNSELECTED_ROOT);
	let scanning = $state(false);
	let progress = $state<{ entries: number; bytes: number } | null>(null);
	let pending = $state<DiskEntry[] | null>(null);
	let tree = $state<DiskTree | null>(null);
	let measuredAt = $state<Date | null>(null);

	$effect(() => {
		onReport?.({
			summary: scan?.summary ?? null,
			complete: scan?.complete ?? false,
			scanning,
			canRescan: root !== UNSELECTED_ROOT,
			at: measuredAt
		});
	});

	/**
	 * The header's Refresh: measures the picked folder again. Before the first pick there is
	 * nothing to re-measure, and this does nothing — a scan is never started on a folder nobody
	 * chose (Phase 31R).
	 */
	export function rescan() {
		if (root === UNSELECTED_ROOT || scanning) return;
		void startScan();
	}

	let ticker: ReturnType<typeof setInterval> | null = null;
	/**
	 * Whether a progress poll is still in flight.
	 *
	 * The ticker fires every 400 ms whether or not the previous answer has come back. Under load
	 * that is how a backlog of IPC messages forms — each one cheap, but queued behind the last —
	 * and the queue is shared with the calls that actually matter. Skipping a tick loses nothing:
	 * the next one reads the same counter.
	 */
	let pollInFlight = false;

	/**
	 * `''` is the home folder rather than a mount point, which is why it is not in the list.
	 * The placeholder leads the list so the trigger reads as unset until a real choice is made
	 * (Phase 31R); `Select` renders whichever option's `value` matches the current `root`, so
	 * this option disappears from view again the moment a real one is picked.
	 */
	const rootOptions = $derived([
		{ value: UNSELECTED_ROOT, label: t('Select a folder') },
		{ value: '', label: t('Home folder') },
		...filesystems.map((fs) => ({ value: fs.mount_point, label: fs.mount_point === '/' ? t('Whole disk') : fs.mount_point }))
	]);

	/**
	 * Restores the walk the backend already did, if there was one.
	 *
	 * Not a scan: `last_disk_scan` reads memory and returns `null` when nothing has run this
	 * session, which is a different answer from "your home folder is empty" and is why the empty
	 * state is keyed on it rather than on a zero.
	 */
	async function restoreLastScan() {
		if (scan !== null || scanning) return;
		try {
			const cached = await invoke<DiskScan | null>('last_disk_scan');
			if (cached && scan === null && !scanning) {
				scan = cached;
				level = cached.level;
			}
		} catch {
			// Nothing to restore is not a failure worth a toast: the empty state already says so.
		}
	}

	/**
	 * Phase 61D: a restored walk names the folder it measured.
	 *
	 * The tab remounts on every visit, so `root` starts unset while the walk the user started a
	 * minute ago comes back from `last_disk_scan` — the picker read "Select a folder" over a tree
	 * that plainly had one, and Refresh had nothing to re-measure. Once the mount table has
	 * answered (or failed to), the walk's root is matched to its option: a mount point by name,
	 * anything else the home folder, which is the only other place a walk can start.
	 */
	$effect(() => {
		if (root !== UNSELECTED_ROOT || scanning || scan === null) return;
		if (filesystemsScan.result === null && filesystemsScan.error === null) return;
		const measured = scan.summary.root;
		root = filesystems.some((fs) => fs.mount_point === measured) ? measured : '';
	});

	/**
	 * Both opening calls, and the teardown for the progress ticker.
	 *
	 * Reading the mount list used to run during component initialisation, which put an IPC
	 * round trip in front of the first paint — and `list_filesystems` is precisely the call
	 * that can take a second on a machine with a mount that will not answer. The tab now
	 * renders, and the bars fill in behind it. Phase 51: that read now goes through
	 * `filesystemsScan`, shared with `HomeView`, so a revisit within the session issues no
	 * IPC at all rather than re-reading the same mount table.
	 *
	 * The teardown matters as much: the ticker polls every 400 ms, and leaving the tab while a
	 * scan is running used to leave it polling for the rest of the session. Nobody was reading
	 * those answers, and every one of them was a message on the same IPC queue as the calls that
	 * are being read.
	 */
	onMount(() => {
		void ensureScanned(filesystemsScan, 'list_filesystems');
		void restoreLastScan();

		return stopTicker;
	});

	function startTicker() {
		stopTicker();
		pollInFlight = false;
		ticker = setInterval(async () => {
			if (pollInFlight) return;
			pollInFlight = true;
			try {
				const [entries, bytes] = await invoke<[number, number]>('disk_scan_progress');
				progress = { entries, bytes };
			} catch {
				progress = null;
			} finally {
				pollInFlight = false;
			}
		}, 400);
	}

	function stopTicker() {
		if (ticker !== null) {
			clearInterval(ticker);
			ticker = null;
		}
	}

	async function startScan() {
		// Invalidate outstanding folder reads from the tree that this walk replaces.
		openGeneration++;
		scanning = true;
		progress = null;
		startTicker();
		void refreshFilesystems();
		const goneBefore = diskShape.removed;
		try {
			const result = await invoke<DiskScan>('scan_disk', { root: root === '' ? null : root });
			diskShape.scanned(goneBefore);
			scan = result;
			level = result.level;
			measuredAt = new Date();
		} catch (cause) {
			toasts.error(tb(cause));
			scan = null;
			level = null;
			measuredAt = null;
		} finally {
			scanning = false;
			stopTicker();
			progress = null;
		}
	}

	function cancelScan() {
		invoke('cancel_disk_scan').catch(() => {
			// Cancelling is best-effort: the scan finishing on its own is the same outcome.
		});
	}

	/**
	 * The generation `open()` is currently on. Opening a row is a full-tree replacement — unlike
	 * `expand()`, which writes into `DiskTree`'s own per-path `cache` and so can never clobber a
	 * different path's result — so two opens issued back to back could otherwise let the slower
	 * one's response land last and overwrite the view of whatever was opened more recently. Same
	 * capture-before-await, apply-only-if-still-current pattern as `processRefresh.svelte.ts`.
	 */
	let openGeneration = 0;

	/** Opens one level of the tree the walk already produced. No filesystem is read. */
	async function open(path: string) {
		const generation = ++openGeneration;
		try {
			const result = await invoke<DiskLevel>('disk_children', { path });
			if (generation === openGeneration) level = result;
		} catch (cause) {
			if (generation === openGeneration) toasts.error(tb(cause));
		}
	}

	/**
	 * The children of a row expanded in place. Same command as `open`, same stored tree, no
	 * filesystem — the difference is only where the result is drawn.
	 *
	 * The failure is reported here and re-thrown: the toast is this view's job, and restoring
	 * the chevron that claimed to be open is the tree's.
	 */
	async function expand(path: string): Promise<DiskLevel> {
		try {
			return await invoke<DiskLevel>('disk_children', { path });
		} catch (cause) {
			toasts.error(tb(cause));
			throw cause;
		}
	}

	/**
	 * A folder's biggest children, for the parts the mosaic draws inside its tile. Nobody asked for
	 * this one, so a failure is not reported: the tile stays whole.
	 */
	const peek = (path: string) => invoke<DiskLevel>('disk_children', { path, limit: TILE_LIMIT });

	/** Phase 61D.1: the same level with more of its children listed, for the tree's "Show more". */
	async function loadMore(path: string, limit: number): Promise<DiskLevel> {
		try {
			return await invoke<DiskLevel>('disk_children', { path, limit });
		} catch (cause) {
			toasts.error(tb(cause));
			throw cause;
		}
	}

	function requestDelete(entries: DiskEntry[]) {
		pending = entries;
	}

	/**
	 * Deletes exactly what the dialog listed, then re-scans.
	 *
	 * The re-scan is not optional: the backend drops its tree after a deletion, because every
	 * size in it now describes a filesystem that no longer exists.
	 */
	async function confirmDelete() {
		const entries = pending;
		pending = null;
		if (!entries) return;

		try {
			const message = await invoke<string>('delete_disk_items', {
				paths: entries.map((entry) => entry.path)
			});
			toasts.success(message);
			tree?.clearSelection();
			await startScan();
		} catch (cause) {
			toasts.error(tb(cause));
		}
	}
</script>

<!-- The one control this page has: what to measure. Picking a folder starts the walk; the
     header's Refresh measures it again. It sits on the path's line once there is a path. -->
{#snippet picker()}
	<div class="picker">
		<Select
			value={root}
			options={rootOptions}
			ariaLabel={t('Folder to measure')}
			disabled={scanning}
			onChange={(value) => {
				root = value;
				// The placeholder is not a choice — only a real pick starts a scan (Phase 31R).
				if (value !== UNSELECTED_ROOT) void startScan();
			}}
		/>
		{#if scanning}
			<button type="button" class="btn" onclick={cancelScan}>{t('Cancel')}</button>
		{/if}
	</div>
{/snippet}

<div class="disk">
	{#if scanning || scan === null}
		{@render picker()}
	{/if}

	{#if !scanning && scan !== null && !scan.complete}
		<StatusCallout
			tone="warn"
			title={t('This scan was cancelled, so the totals below are incomplete.')}
			message={t('Nothing can be deleted from a partial scan — run it again first.')}
		/>
	{/if}

	<!-- Three states, and never two at once. A scan in progress hides the previous result
	     rather than showing it beside a running measurement: those numbers describe a
	     filesystem the walk is in the middle of re-reading, and a stale total presented as a
	     current one is the failure mode this tab exists to avoid. The skeleton holds the
	     space the tree will take. -->
	{#if scanning}
		<ProgressBar
			label={t('Measuring disk usage')}
			caption={progress === null
				? t('Measuring…')
				: t('Measured {n} items, {size} so far…', { n: progress.entries, size: formatBytes(progress.bytes) })}
		/>
		<Skeleton rows={8} />
	{:else if scan === null}
		<EmptyState
			icon={HardDrive}
			title={t('Select a folder to analyze')}
			description={t('Pick Home folder or a mounted filesystem above and the scan starts right away. Reading sizes needs no authentication; deleting stays limited to your home folder.')}
		/>
	{:else if level}
		<DiskTree
			bind:this={tree}
			{level}
			complete={scan.complete}
			onOpen={open}
			onExpand={expand}
			onPeek={peek}
			onLoadMore={loadMore}
			onRequestDelete={requestDelete}
			lead={picker}
		/>
	{/if}

	{#if filesystems.length > 0}
		<FilesystemBars {filesystems} />
	{/if}

	{#if !scanning && scan !== null}
		<FootnoteBand
			notes={[
				...diskCaveats(scan.summary).map((caveat, index) => ({
					mark: String(index + 1),
					text: caveat.text
				})),
				{
					mark: '',
					text: t('Reading sizes needs no authentication and changes nothing. Deleting is limited to your home folder, and every deletion is listed for you to confirm first.')
				}
			]}
		/>
	{/if}
</div>

{#if pending}
	<DiskDeleteConfirmDialog
		entries={pending}
		onCancel={() => (pending = null)}
		onConfirm={confirmDelete}
	/>
{/if}

<style>
	.disk {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
	}

	.picker {
		display: flex;
		align-items: center;
		gap: var(--space-3);
		min-width: 0;
	}
</style>
