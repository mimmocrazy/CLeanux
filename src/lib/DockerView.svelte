<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import { tb } from './i18n/backend';
	import { invoke } from '@tauri-apps/api/core';
	import { listen, type UnlistenFn } from '@tauri-apps/api/event';
	import { onMount, tick } from 'svelte';
	import ActionBar from './ActionBar.svelte';
	import ContainerYard from './ContainerYard.svelte';
	import DeleteContainerDialog from './DeleteContainerDialog.svelte';
	import DeleteContainersDialog from './DeleteContainersDialog.svelte';
	import DockerCleanupCard from './DockerCleanupCard.svelte';
	import DockerCleanupConfirmDialog from './DockerCleanupConfirmDialog.svelte';
	import DockerServiceConfirmDialog from './DockerServiceConfirmDialog.svelte';
	import EmptyState from './EmptyState.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import Skeleton from './Skeleton.svelte';
	import EnvPanel from './EnvPanel.svelte';
	import { isDeletableState } from './format';
	import LogDrawer from './LogDrawer.svelte';
	import MachineFacts from './MachineFacts.svelte';
	import type { DockerSubTab } from './sections';
	import { KeyedSelection } from './selectionSet.svelte';
	import StackActionDialog from './StackActionDialog.svelte';
	import StackList from './StackList.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { dockerListing, dockerReclaimable, dockerStatus, refreshFilesystems } from './stores/scans.svelte';
	import { toasts } from './toasts.svelte';
	import { folds } from './stores/folds.svelte';
	import { reducedMotion } from './spring';
	import { assignTones, type AppTone } from './viz/appTone';
	import { imagesOf } from './viz/containerYard';
	import type {
		Container,
		ContainerListing,
		DanglingVolume,
		DockerStatus,
		Reclaimable,
		StackAction,
		StackMembers,
		StatsEvent,
		StatsSample,
		UnusedImage
	} from './types';

	/**
	 * The "Docker" tab.
	 *
	 * Most of this is unprivileged. Talking to the Docker socket is already root-equivalent — a
	 * container can mount the host filesystem — so an authentication prompt on top of *that*
	 * would be theatre. What the tab does instead is *say* what membership of the `docker` group
	 * means, and refuse to grant it from a button: the command is shown as text for the user to
	 * run themselves.
	 *
	 * Starting or stopping `docker.service` itself (Phase 37) does ask polkit, and is worded as
	 * such: it is a bounded, reversible, audited action, not the permanent group grant above.
	 * Starting has no dialog of its own — the polkit prompt is the confirmation. Stopping does,
	 * because it stops every running container along with the daemon.
	 *
	 * Live figures come from streams the backend opens per container. They are stopped when the
	 * tab goes away, or when the daemon does: a stats stream nobody is looking at is a cgroup read
	 * the daemon performs once a second for nothing.
	 *
	 * As everywhere else in this app, `status` and `error` are separate variables and the
	 * outcome of an action is written **after** the refresh that follows it — a refresh clears
	 * `error`, and writing the outcome first would wipe the message it exists to show.
	 */

	interface Props {
		/** Which half is on screen. The other stays mounted, so what was ticked there stays ticked. */
		view?: DockerSubTab;
	}

	const { view = 'containers' }: Props = $props();

	/** Matches `MAX_LIVE_STREAMS` in the backend; the UI follows what it can and says so. */
	const MAX_LIVE_STREAMS = 20;

	/**
	 * The three findings that survive a tab switch, and the one that must not.
	 *
	 * `status`, `listing` and `reclaimable` are answers about the daemon at a moment: worth
	 * keeping for the session, cheap to re-ask with Refresh. `samples` stays local because it is
	 * fed by a subscription whose lifetime is this component's — caching a subscription is
	 * leaking one.
	 */
	const status = $derived(dockerStatus.result);
	const listing = $derived(dockerListing.result);
	let samples = $state<Record<string, StatsSample>>({});
	let busy = $state<string | null>(null);
	let envTarget = $state<Container | null>(null);
	/** `undefined` means no stack action is in flight; `null` is the group outside any stack. */
	let stackBusy = $state<string | null | undefined>(undefined);
	let stackPending = $state<{ members: StackMembers; action: StackAction } | null>(null);
	/** The daemon has been asked whether it is there, and has not answered yet. */
	let asking = $state(false);
	let loading = $state(false);
	let gone = false;

	const reclaimable = $derived(dockerReclaimable.result);
	let scanning = $state(false);
	let card = $state<DockerCleanupCard | null>(null);
	let pending = $state<{
		volumes: DanglingVolume[];
		images: UnusedImage[];
		buildCache: boolean;
	} | null>(null);

	let logTarget = $state<Container | null>(null);
	let deleteTarget = $state<Container | null>(null);
	let dockerServiceBusy = $state(false);
	let stopDockerPending = $state(false);

	const ready = $derived(status?.availability === 'ready');

	const measurable = $derived(
		(listing?.stacks ?? [])
			.flatMap((stack) => stack.containers)
			.filter((container) => container.state === 'running' || container.state === 'restarting')
	);
	const unfollowed = $derived(Math.max(0, measurable.length - MAX_LIVE_STREAMS));

	/** The container under the pointer, in the picture or in the list: both light it. */
	let hot = $state<string | null>(null);
	/** One colour per image. An image keeps the one it was given while containers come and go. */
	let given: ReadonlyMap<string, AppTone> = new Map();
	const tones = $derived.by(() => (given = assignTones(imagesOf(measurable), new Map(), given)));
	let list = $state<HTMLElement | null>(null);

	/** A crate was pressed: opens its stack if it is folded and brings its row into view. */
	async function findRow(id: string) {
		const stack = listing?.stacks.find(({ containers }) => containers.some((container) => container.id === id));
		if (stack) folds.set(`stacks/${stack.project ?? ' standalone'}`, true);
		await tick();
		const row = [...(list?.querySelectorAll<HTMLElement>('[data-container]') ?? [])].find((one) => one.dataset.container === id);
		row?.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' });
		row?.querySelector<HTMLButtonElement>('.row-verbs button')?.focus({ preventScroll: true });
	}

	/**
	 * Phase 59: bulk removal from the live container list — the same `KeyedSelection` every other
	 * bulk-select list in the app already uses, keyed by container id. A single `'all'` key is
	 * enough: unlike the cleanup card's three independent categories, there is only one list here.
	 */
	const containerSelection = new KeyedSelection<'all', Container>(['all'], (c) => c.id);
	const selectedContainerIds = $derived(containerSelection.sets.all);

	const allContainers = $derived((listing?.stacks ?? []).flatMap((stack) => stack.containers));
	const deletableContainers = $derived(allContainers.filter((container) => isDeletableState(container.state)));
	const chosenContainers = $derived(
		allContainers.filter((container) => selectedContainerIds.has(container.id))
	);

	const master = $derived({
		disabled: deletableContainers.length === 0,
		checked: deletableContainers.length > 0 && chosenContainers.length === deletableContainers.length,
		indeterminate: chosenContainers.length > 0 && chosenContainers.length < deletableContainers.length,
		toggle: () => containerSelection.toggleAll('all', deletableContainers)
	});

	/** The page header's two shortcuts, beside the tabs like the Cleaner's. */
	export function hasReclaimable(): boolean {
		return reclaimable !== null && reclaimable.volumes.length + reclaimable.images.length > 0;
	}

	export function hasSafe(): boolean {
		return reclaimable?.images.some((image) => image.dangling) ?? false;
	}

	export function selectSafe() {
		card?.selectAllSafe();
	}

	export function selectEverything() {
		card?.selectAllReclaimable();
	}

	let containersToRemove = $state<Container[] | null>(null);

	function requestRemoveContainers() {
		containersToRemove = chosenContainers;
	}

	/** Mirrors `processRefresh.terminate()`: every target signalled concurrently, failures
	    collected rather than swallowed, the outcome written only after the refresh that follows
	    it (a refresh clears `error`, and writing the outcome first would wipe this message). */
	async function confirmRemoveContainers() {
		const targets = containersToRemove;
		containersToRemove = null;
		if (!targets || targets.length === 0) return;

		const results = await Promise.allSettled(
			targets.map((target) => invoke('remove_container', { id: target.id }))
		);
		const failures = results.flatMap((result, i) =>
			result.status === 'rejected' ? [`${targets[i].name}: ${result.reason}`] : []
		);

		containerSelection.clear('all');
		await refresh();
		void refreshFilesystems();

		if (failures.length === 0) {
			toasts.success(
				t('Removed {what}.', { what: plural(targets.length, 'container', 'containers') })
			);
		} else {
			toasts.error(
				t('{n} of {total} could not be removed — {first}', {
					n: failures.length,
					total: targets.length,
					first: failures[0]
				})
			);
		}
	}

	/** Returns what it stored, so a caller can branch on it without re-reading the store. */
	async function loadStatus(): Promise<DockerStatus | null> {
		asking = true;
		const token = dockerStatus.begin();
		try {
			const result = await invoke<DockerStatus>('docker_status');
			if (!dockerStatus.current(token)) return null;
			dockerStatus.set(result, token);
			if (result.availability !== 'ready') {
				dockerListing.clear();
				dockerReclaimable.clear();
			}
			return result;
		} catch (cause) {
			if (dockerStatus.current(token)) toasts.error(tb(cause));
			return null;
		} finally {
			asking = false;
		}
	}

	async function checkAgain() {
		if (dockerServiceBusy) return;
		dockerServiceBusy = true;
		try {
			const fresh = await loadStatus();
			if (!gone && fresh?.availability === 'ready') await rescan();
		} finally {
			dockerServiceBusy = false;
		}
	}

	async function refresh() {
		loading = true;
		const token = dockerListing.begin();
		try {
			dockerListing.set(await invoke<ContainerListing>('list_containers'), token);
		} catch (cause) {
			if (dockerListing.current(token)) {
				toasts.error(tb(cause));
				dockerListing.clear(token);
			}
		} finally {
			loading = false;
		}
		if (!gone && dockerListing.current(token)) await followStats();
	}

	/**
	 * Starts `docker.service` through the helper. No confirmation dialog: the polkit prompt this
	 * triggers is the confirmation step, the same as every other single-step privileged toggle in
	 * this app — there is nothing here with the blast radius stopping has.
	 */
	async function startDocker() {
		dockerServiceBusy = true;
		let message: string | null = null;
		let failure: string | null = null;
		try {
			message = await invoke<string>('set_docker_service_active', { active: true });
		} catch (cause) {
			failure = tb(cause);
		}

		const fresh = await loadStatus();
		if (fresh?.availability === 'ready') {
			// Independent: refresh() only touches dockerListing/samples, scanCleanup() only
			// touches dockerReclaimable — no shared read or write.
			await Promise.all([refresh(), scanCleanup()]);
		}
		dockerServiceBusy = false;

		if (failure === null) {
			toasts.success(message!);
		} else {
			toasts.error(failure);
		}
	}

	function requestStopDocker() {
		stopDockerPending = true;
	}

	/** Stops `docker.service` — and, with it, every container the streams above were following. */
	async function confirmStopDocker() {
		stopDockerPending = false;
		dockerServiceBusy = true;
		let message: string | null = null;
		let failure: string | null = null;
		try {
			message = await invoke<string>('set_docker_service_active', { active: false });
		} catch (cause) {
			failure = tb(cause);
		}

		// The daemon these were following just went away; asking it for more would only fail.
		await invoke('stop_container_stream', { kind: 'stats', id: null }).catch(() => {});
		await invoke('stop_container_stream', { kind: 'logs', id: null }).catch(() => {});
		samples = {};

		await loadStatus();
		dockerServiceBusy = false;

		if (failure === null) {
			toasts.success(message!);
		} else {
			toasts.error(failure);
		}
	}

	/**
	 * Opens a stats stream per running container, up to the ceiling.
	 *
	 * Every previous stream is stopped first: after a refresh the list may no longer hold the
	 * containers those streams were following, and events for a row that is gone would pile up
	 * in `samples` for nothing.
	 */
	async function followStats() {
		if (gone) return;
		const currentListing = dockerListing.result;
		try {
			await invoke('stop_container_stream', { kind: 'stats', id: null });
		} catch {
			// Nothing was streaming. Not a condition worth reporting.
		}
		if (gone || currentListing !== dockerListing.result) return;
		samples = {};

		// Concurrent, not sequential: each stream is independent, and opening up to
		// MAX_LIVE_STREAMS of them one at a time was the slowest part of a Docker-tab mount.
		// allSettled means one container that cannot be followed shows dashes; the rest keep
		// their figures — same outcome as the old per-iteration try/catch, just concurrent.
		await Promise.allSettled(
			measurable
				.slice(0, MAX_LIVE_STREAMS)
				.map((container) => invoke('follow_container_stats', { id: container.id }))
		);
	}

	const COULD_NOT = {
		start: 'Could not start {name}: {cause}',
		stop: 'Could not stop {name}: {cause}',
		restart: 'Could not restart {name}: {cause}'
	} as const;

	async function lifecycle(command: string, container: Container, verb: keyof typeof COULD_NOT) {
		busy = container.id;
		let message: string | null = null;
		let failure: string | null = null;
		try {
			message = await invoke<string>(command, { id: container.id });
		} catch (cause) {
			failure = t(COULD_NOT[verb], { name: container.name, cause: tb(cause) });
		}

		// The lock stays on through the refresh, not just the request — see the same pattern in
		// confirmStackAction(). Releasing it the moment the daemon replies would let a click land
		// on a row that still shows pre-action state before refresh() has caught up.
		await refresh();
		busy = null;

		if (failure === null) {
			toasts.success(message!);
		} else {
			toasts.error(failure);
		}
	}

	/**
	 * Asks the backend what a stack action would touch, and shows it.
	 *
	 * The membership is read fresh here rather than taken from `listing`: between the last refresh
	 * and this click somebody can `docker compose up` a sixth service, and a dialog listing the
	 * five that were on screen while the button acts on six would be a quiet lie about scope. The
	 * backend re-reads it again at confirm time for the same reason.
	 */
	async function requestStackAction(project: string | null, action: StackAction) {
		try {
			const members = await invoke<StackMembers>('preview_stack_action', { project, action });
			stackPending = { members, action };
		} catch (cause) {
			toasts.error(tb(cause));
			stackPending = null;
		}
	}

	async function confirmStackAction() {
		const request = stackPending;
		stackPending = null;
		if (!request) return;

		const project = request.members.project;
		stackBusy = project;
		let message: string | null = null;
		let failure: string | null = null;
		try {
			message = await invoke<string>('stack_action', { project, action: request.action });
		} catch (cause) {
			// A partial result arrives here as an error carrying what did succeed. It is shown as
			// an error: a green notice over a stack where two of five failed is false reassurance.
			failure = tb(cause);
		}

		// The lock stays on through the refresh, not just the request: releasing it the moment
		// the daemon replies would let a click land on rows that still show pre-action state,
		// firing a second action against containers whose real state `refresh()` has not shown
		// yet. `refresh()` never throws — see its own try/catch — so this cannot get stuck.
		await refresh();
		stackBusy = undefined;

		if (failure === null) {
			toasts.success(message!);
		} else {
			toasts.error(failure);
		}
	}

	async function scanCleanup() {
		scanning = true;
		const reclaimableToken = dockerReclaimable.begin();
		try {
			dockerReclaimable.set(await invoke<Reclaimable>('scan_docker_cleanup'), reclaimableToken);
		} catch (cause) {
			if (dockerReclaimable.current(reclaimableToken)) {
				toasts.error(tb(cause));
				// A stale list beside a failed scan would describe a daemon nobody measured.
				dockerReclaimable.clear(reclaimableToken);
			}
		}
		scanning = false;
	}

	function requestRemove(volumes: DanglingVolume[], images: UnusedImage[]) {
		pending = { volumes, images, buildCache: false };
	}

	function requestPrune() {
		pending = { volumes: [], images: [], buildCache: true };
	}

	/** Removes exactly what the dialog listed, then re-scans so the figures match the daemon. */
	async function confirmCleanup() {
		const request = pending;
		pending = null;
		if (!request) return;

		let message: string | null = null;
		let failure: string | null = null;
		try {
			message = request.buildCache
				? await invoke<string>('prune_docker_build_cache')
				: await invoke<string>('remove_docker_items', {
						volumes: request.volumes.map((volume) => volume.name),
						images: request.images.map((image) => image.id)
					});
		} catch (cause) {
			failure = tb(cause);
		}

		card?.clearSelection();
		await scanCleanup();
		void refreshFilesystems();

		if (failure === null) {
			toasts.success(message!);
		} else {
			toasts.error(failure);
		}
	}

	/** Deletes exactly the one container the dialog named, then refreshes the list it left. */
	async function confirmDelete() {
		const target = deleteTarget;
		deleteTarget = null;
		if (!target) return;

		let message: string | null = null;
		let failure: string | null = null;
		try {
			message = await invoke<string>('remove_container', { id: target.id });
		} catch (cause) {
			failure = t('Could not delete {name}: {cause}', { name: target.name, cause: tb(cause) });
		}

		await refresh();
		void refreshFilesystems();

		if (failure === null) {
			toasts.success(message!);
		} else {
			toasts.error(failure);
		}
	}

	/**
	 * Phase 61D: the page header's Refresh. Re-reads the container list and the reclaimable
	 * space together — the two reads the toolbar's own Refresh and the card's own Scan used to
	 * split between them.
	 */
	export function rescan() {
		if (loading || scanning) return;
		return Promise.all([refresh(), scanCleanup()]);
	}

	/** Whether either read is in flight — the header's Refresh spins on it. */
	export function refreshing(): boolean {
		return loading || scanning;
	}

	onMount(() => {
		let unlisten: UnlistenFn | null = null;

		(async () => {
			unlisten = await listen<StatsEvent>('docker://stats', (event) => {
				const { id, ...sample } = event.payload;
				samples = { ...samples, [id]: sample };
			});
			if (gone) {
				// The cleanup below already ran and called `unlisten?.()` while this promise was
				// still pending — `unlisten` was still `null` at that point, so it was a no-op.
				// This is the only place left that can release the subscription this call just
				// registered; skipping it leaks a live `docker://stats` listener for the rest of
				// the session every time the tab unmounts before `listen()` settles.
				unlisten();
				return;
			}

			// A revisit already has the answers in the store, and re-asking would only put the
			// same three findings back. The streams still have to be reopened — they were
			// stopped on the way out, and there is no honest way to draw a live figure from a
			// subscription nobody was holding.
			const remembered = dockerStatus.result;
			if (remembered !== null) {
				if (remembered.availability === 'ready') {
					await Promise.all([
						dockerListing.result ? followStats() : refresh(),
						dockerReclaimable.result ? undefined : scanCleanup()
					]);
				}
				return;
			}

			const fresh = await loadStatus();
			if (!gone && fresh?.availability === 'ready') {
				// Independent: refresh() only touches dockerListing/samples, scanCleanup() only
				// touches dockerReclaimable — no shared read or write.
				await Promise.all([refresh(), scanCleanup()]);
			}
		})();

		return () => {
			gone = true;
			unlisten?.();
			// Leaving the tab stops the work: both kinds, every container.
			invoke('stop_container_stream', { kind: 'stats', id: null }).catch(() => {});
			invoke('stop_container_stream', { kind: 'logs', id: null }).catch(() => {});
		};
	});
</script>

<div class="docker">
	{#if !status && asking}
		<div class="waiting">
			<ProgressBar label={t('Asking Docker')} caption={t('Looking for the Docker service…')} />
			<Skeleton rows={6} />
		</div>
	{/if}

	{#if status && !ready}
		<StatusCallout
			tone={status.availability === 'not_installed' ? 'info' : 'warn'}
			title={status.message ? tb(status.message) : t('Docker is not available.')}
		>
			{#if status.fix_command}
				<pre>{status.fix_command}</pre>
				<p class="caution">
					{t('Run that yourself in a terminal, then log out and back in. This app will not run it: adding a user to the')} <code>docker</code> {t('group grants root-equivalent access to the whole machine, and that is not something a button should do on your behalf.')}
				</p>
			{/if}
			<div class="unavailable-actions">
				<button type="button" class="btn btn-sm" disabled={dockerServiceBusy} onclick={checkAgain}>{t('Check again')}</button>
				{#if status.availability === 'not_running'}
					<button
						type="button"
						class="btn btn-sm btn-primary"
						disabled={dockerServiceBusy}
						onclick={startDocker}
					>
						{dockerServiceBusy ? t('Starting…') : t('Start Docker')}
					</button>
				{/if}
			</div>
		</StatusCallout>
	{/if}

	{#if ready}
		{#if status && !status.supported}
			<StatusCallout tone="warn" title={status.message ? tb(status.message) : t('This Docker version is not supported.')} />
		{/if}

		<div class="page" hidden={view !== 'containers'}>
		{#if listing}
			{#if listing.unreadable > 0}
				<StatusCallout
					tone="warn"
					title={tn(
						listing.unreadable,
						'{n} container could not be read and is missing from this list.',
						'{n} containers could not be read and are missing from this list.'
					)}
				/>
			{/if}

			{#if unfollowed > 0}
				<StatusCallout
					tone="info"
					title={t('Live CPU and memory are being read for the first {n} running containers;', { n: MAX_LIVE_STREAMS })}
					message={tn(
						unfollowed,
						'{n} other shows dashes rather than a figure nobody measured.',
						'{n} others show dashes rather than a figure nobody measured.'
					)}
				/>
			{/if}

			{#if listing.stacks.length === 0}
				<EmptyState
					title={t('No containers')}
					description={t('No containers on this machine, running or stopped.')}
					compact
				/>
			{:else}
				<!-- The containers and their selection bar share one section, so the bar's sticky
				     range ends where the list does and never sits over what follows. -->
				{#if measurable.length > 0}
					<ContainerYard
						running={measurable}
						{samples}
						followed={Math.min(measurable.length, MAX_LIVE_STREAMS)}
						{tones}
						{hot}
						onHot={(id) => (hot = id)}
						onPick={findRow}
					/>
				{/if}
				<section class="containers" aria-label={t('Containers')} bind:this={list}>
					<StackList
						stacks={listing.stacks}
						{samples}
						{busy}
						{tones}
						{hot}
						onHot={(id) => (hot = id)}
						{stackBusy}
						{selectedContainerIds}
						{master}
						onToggleContainer={(container) => containerSelection.toggle('all', container.id)}
						onStart={(container) => lifecycle('start_container', container, 'start')}
						onStop={(container) => lifecycle('stop_container', container, 'stop')}
						onRestart={(container) => lifecycle('restart_container', container, 'restart')}
						onLogs={(container) => (logTarget = container)}
						onEnv={(container) => (envTarget = container)}
						onDelete={(container) => (deleteTarget = container)}
						onStackAction={requestStackAction}
					/>
					<ActionBar count={chosenContainers.length} noun={['container', 'containers']}>
						<button type="button" class="btn btn-sm" onclick={requestRemoveContainers}>
							{t('Remove containers…')}
						</button>
					</ActionBar>
				</section>
			{/if}
		{:else if loading}
			<div class="waiting">
				<ProgressBar label={t('Reading containers')} caption={t('Asking Docker for its containers…')} />
				<Skeleton rows={6} />
			</div>
		{/if}

		<MachineFacts
			title={t('The Docker service')}
			facts={[
				{
					label: t('Connected to'),
					text: t('Docker API {version} on', { version: status?.api_version ?? '?' }),
					code: status?.socket ?? undefined,
					action: { label: t('Stop Docker…'), disabled: dockerServiceBusy, run: requestStopDocker }
				}
			]}
		/>
		</div>

		<div class="page" hidden={view !== 'space'}>
			<DockerCleanupCard
				bind:this={card}
				{reclaimable}
				loading={scanning}
				onScan={scanCleanup}
				onRequestRemove={requestRemove}
				onRequestPrune={requestPrune}
			/>
		</div>
	{/if}
</div>

{#if envTarget}
	<EnvPanel container={envTarget} onClose={() => (envTarget = null)} />
{/if}

{#if logTarget}
	<LogDrawer container={logTarget} onClose={() => (logTarget = null)} />
{/if}

{#if deleteTarget}
	<DeleteContainerDialog
		container={deleteTarget}
		onCancel={() => (deleteTarget = null)}
		onConfirm={confirmDelete}
	/>
{/if}

{#if stackPending}
	<StackActionDialog
		members={stackPending.members}
		action={stackPending.action}
		onCancel={() => (stackPending = null)}
		onConfirm={confirmStackAction}
	/>
{/if}

{#if stopDockerPending}
	<DockerServiceConfirmDialog
		runningCount={measurable.length}
		onCancel={() => (stopDockerPending = false)}
		onConfirm={confirmStopDocker}
	/>
{/if}

{#if containersToRemove}
	<DeleteContainersDialog
		containers={containersToRemove}
		onCancel={() => (containersToRemove = null)}
		onConfirm={confirmRemoveContainers}
	/>
{/if}

{#if pending}
	<DockerCleanupConfirmDialog
		volumes={pending.volumes}
		images={pending.images}
		buildCache={pending.buildCache}
		buildCacheBytes={reclaimable?.build_cache.reclaimable_bytes ?? 0}
		onCancel={() => (pending = null)}
		onConfirm={confirmCleanup}
	/>
{/if}

<style>
	.docker,
	.waiting,
	.page {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}

	.page[hidden] {
		display: none;
	}

	code,
	pre {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
	}

	pre {
		margin: 0;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: color-mix(in srgb, var(--color-ink) 5%, transparent);
		overflow-x: auto;
	}

	.caution {
		margin: 0;
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
	}

	.unavailable-actions {
		display: flex;
		gap: var(--space-2);
	}

	.containers {
		display: flex;
		flex-direction: column;
		gap: var(--space-4);
	}
</style>
