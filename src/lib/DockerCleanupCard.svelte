<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import type { DanglingVolume, Reclaimable, UnusedImage } from './types';
	import { formatBytes } from './format';
	import DiskSlab from './DiskSlab.svelte';
	import FoldGroup from './FoldGroup.svelte';
	import ActionBar from './ActionBar.svelte';
	import ProgressBar from './ProgressBar.svelte';
	import ScanResultRow from './ScanResultRow.svelte';
	import Skeleton from './Skeleton.svelte';
	import { KeyedSelection } from './selectionSet.svelte';
	import { folds } from './stores/folds.svelte';
	import { freedModelFor, toneOfGroup } from './viz/diskModel';
	import { keyed } from './keyed';

	/**
	 * What Docker is holding on to, item by item.
	 *
	 * Two figures here do not mean what they look like, and both are the reason this card exists
	 * rather than a "reclaim 12 GB" button:
	 *
	 * - An image's size includes layers other images still use. What a deletion frees is the
	 *   exclusive part, so that is the number beside it and the number in the total.
	 * - A volume whose size the daemon did not compute is *unknown*, not empty. It is offered
	 *   with a dash and counted separately, because "0 B" would be a claim nobody measured.
	 *
	 * Exited/dead/created containers used to be a fourth category here (24E), with their own
	 * scan-then-confirm removal binding. Phase 60 retired that path: the live container list
	 * above this card (`StackList`/`ContainerRow`, wired up in `DockerView.svelte`) already lets
	 * you select and remove a container in any state, with far more context per row than this
	 * card's terse list ever showed — the two had become two disconnected selections for the
	 * same containers, each with its own "remove" button. This card is disk space only now:
	 * volumes, images, and the build cache.
	 *
	 * The build cache is deliberately apart from the tick boxes: the API has no per-record
	 * delete and no dry-run, so it cannot be previewed the way everything else here is.
	 */
	interface Props {
		reclaimable: Reclaimable | null;
		loading: boolean;
		onScan: () => void;
		onRequestRemove: (volumes: DanglingVolume[], images: UnusedImage[]) => void;
		onRequestPrune: () => void;
	}

	const { reclaimable, loading, onScan, onRequestRemove, onRequestPrune }: Props = $props();

	const volumeSelection = new KeyedSelection<'all', DanglingVolume>(
		['all'],
		(v) => v.name,
		(v) => v.size_bytes ?? 0
	);
	const imageSelection = new KeyedSelection<'all', UnusedImage>(
		['all'],
		(i) => i.id,
		(i) => i.exclusive_bytes
	);

	const selectedVolumes = $derived(volumeSelection.sets.all);
	const selectedImages = $derived(imageSelection.sets.all);

	/** Called by the parent after a removal: the ticked items no longer exist. */
	export function clearSelection() {
		volumeSelection.clear('all');
		imageSelection.clear('all');
	}

	const chosenVolumes = $derived(
		(reclaimable?.volumes ?? []).filter((volume) => selectedVolumes.has(volume.name))
	);
	const chosenImages = $derived(
		(reclaimable?.images ?? []).filter((image) => selectedImages.has(image.id))
	);

	/** Only what is actually known. The unknown ones are reported beside it, never added in. */
	const chosenBytes = $derived(
		chosenVolumes.reduce((sum, volume) => sum + (volume.size_bytes ?? 0), 0) +
			chosenImages.reduce((sum, image) => sum + image.exclusive_bytes, 0)
	);
	const chosenUnknown = $derived(
		chosenVolumes.filter((volume) => volume.size_bytes === null).length
	);
	const totalSelected = $derived(chosenVolumes.length + chosenImages.length);

	/** The three things to free, to scale. A volume of unknown size has no piece: see its row. */
	const model = $derived.by(() => {
		if (reclaimable === null) return null;
		const { volumes, images, build_cache } = reclaimable;
		const cache = { path: 'cache', name: t('Build cache'), size_bytes: build_cache.reclaimable_bytes };
		return freedModelFor([
			{ key: 'build', tone: toneOfGroup('build'), items: [cache] },
			{
				key: 'images',
				tone: toneOfGroup('images'),
				items: images.map((image) => ({ path: image.id, name: label(image), size_bytes: image.exclusive_bytes }))
			},
			{
				key: 'volumes',
				tone: toneOfGroup('volumes'),
				items: volumes.map((volume) => ({ path: volume.name, name: volume.name, size_bytes: volume.size_bytes ?? 0 }))
			}
		]);
	});
	const lifted = $derived(
		new Set([...[...selectedVolumes].map((name) => `volumes:${name}`), ...[...selectedImages].map((id) => `images:${id}`)])
	);
	let hot = $state<string | null>(null);

	/** A piece ticks its row and opens the list it is in. The build cache has no row, only a
	    button that asks first, and pressing the piece is the same as pressing that. */
	function pick({ ids }: { ids: string[] }) {
		if (ids.includes('build:cache')) return onRequestPrune();
		for (const id of ids) {
			const at = id.indexOf(':');
			const [key, item] = [id.slice(0, at), id.slice(at + 1)];
			folds.set(`docker/${key}`, true);
			(key === 'volumes' ? volumeSelection : imageSelection).toggle('all', item);
		}
	}

	/** Largest first, the order the slab is cut in. An unknown size goes last, never as a zero. */
	const volumes = $derived(
		[...(reclaimable?.volumes ?? [])].sort((a, b) => (b.size_bytes ?? -1) - (a.size_bytes ?? -1))
	);
	const images = $derived(
		[...(reclaimable?.images ?? [])].sort((a, b) => b.exclusive_bytes - a.exclusive_bytes)
	);
	const volumeBytes = $derived(volumes.reduce((sum, volume) => sum + (volume.size_bytes ?? 0), 0));
	const imageBytes = $derived(images.reduce((sum, image) => sum + image.exclusive_bytes, 0));

	function label(image: UnusedImage): string {
		return image.tags.length > 0 ? image.tags.join(', ') : t('{id} (untagged)', { id: image.id.slice(0, 19) });
	}

	/**
	 * Ticks what this card can call safe without a second look: the images that have no name left.
	 * A named image may be pulled a container from again, and a volume is somebody's data, so both
	 * are marked "Check first" and both are left alone here.
	 */
	export function selectAllSafe() {
		volumeSelection.clear('all');
		imageSelection.sets = { all: new Set(images.filter((image) => image.dangling).map((image) => image.id)) };
	}

	/**
	 * Phase 35: a one-click "everything reclaimable" shortcut alongside `selectAllSafe`, not in
	 * place of it — this also ticks everything marked "Check first", which `selectAllSafe`
	 * deliberately leaves alone. Equivalent to pressing both per-section master
	 * toggles above at once, but always lands on "all selected" rather than toggling off an
	 * already-fully-selected section.
	 */
	export function selectAllReclaimable() {
		volumeSelection.sets = { all: new Set((reclaimable?.volumes ?? []).map((v) => v.name)) };
		imageSelection.sets = { all: new Set((reclaimable?.images ?? []).map((image) => image.id)) };
	}

	/**
	 * One master toggle per section, alongside `selectAllSafe`'s cross-section convenience above
	 * rather than replacing it — this ticks everything in *one* list (including a check-first
	 * image `selectAllSafe` deliberately leaves alone), the way `CleanupView.svelte`'s own
	 * section headers already do.
	 */
	function toggleAllVolumes() {
		volumeSelection.toggleAll('all', reclaimable?.volumes ?? []);
	}

	function toggleAllImages() {
		imageSelection.toggleAll('all', reclaimable?.images ?? []);
	}

	/** Worth a second line only when it explains a difference: "2 B of it shared" is just noise. */
	function sharesEnough(image: { size_bytes: number; shared_bytes: number }): boolean {
		return image.shared_bytes >= image.size_bytes / 100 && image.shared_bytes > 0;
	}
</script>

<!--
	Phase 64: what Docker could give back is one slab, cut by kind, over the list it stands for:
	three groups, each a heading with its count and its size, and how to read it underneath.
	The header Refresh re-reads it along with the containers; the selection's verb lives in the
	ActionBar, and its red belongs to DockerCleanupConfirmDialog, not to this list.
-->
<section class="cleanup bleed" aria-label={t('Reclaimable space')}>
	{#if reclaimable === null && loading}
		<div class="waiting">
			<ProgressBar label={t('Measuring what Docker holds')} caption={t('Asking Docker for images, volumes and build cache…')} />
			<Skeleton rows={6} />
		</div>
	{:else if reclaimable === null}
		<div class="empty">
			<p>
				{t('Nothing measured yet. Scanning only reads what the daemon already knows; nothing is removed without a preview and your confirmation.')}
			</p>
			<button type="button" class="btn btn-sm" onclick={onScan}>{t('Scan')}</button>
		</div>
	{:else}
		<div class="measure">
			{#if model}
				<div class="picture">
					<DiskSlab
						{model}
						view="slice"
						travels={false}
						selected={lifted}
						{hot}
						onHot={(id) => (hot = id)}
						onPick={pick}
					/>
				</div>
			{/if}
			{#if reclaimable.sizes_unknown > 0}
				<p class="unknown sizes">
					{tn(
						reclaimable.sizes_unknown,
						'{n} item has no size from the daemon, so it is not in this picture.',
						'{n} items have no size from the daemon, so they are not in this picture.'
					)}
				</p>
			{/if}
		</div>

		<FoldGroup id="docker/build" title={t('Build cache')} total={formatBytes(reclaimable.build_cache.reclaimable_bytes)}>
			{#snippet caption()}
				{t('Everything reclaimable goes at once, including what becomes reclaimable after this scan: the Docker API has no way to delete one record, and no dry run. It is the only thing in this tab that cannot show you the exact list first.')}
				{#if reclaimable.build_cache.in_use_bytes > 0}
					{t('{size} still in use by an image stays.', { size: formatBytes(reclaimable.build_cache.in_use_bytes) })}
				{/if}
			{/snippet}
			{#snippet action()}
				<button
					type="button"
					class="btn btn-sm"
					disabled={reclaimable.build_cache.reclaimable_bytes === 0}
					onclick={onRequestPrune}
				>
					{t('Prune build cache…')}
				</button>
			{/snippet}
		</FoldGroup>

		{#if images.length === 0}
			<FoldGroup id="docker/images" title={t('Images nothing is using')} caption={t('None. Every image is behind a container.')} />
		{:else}
			<FoldGroup
				id="docker/images"
				title={t('Images nothing is using')}
				count={images.length}
				total={formatBytes(imageBytes)}
				caption={t('The size is what deleting one frees: layers that other images share stay where they are.')}
				pick={{
					checked: selectedImages.size === images.length,
					some: selectedImages.size > 0,
					ticked: selectedImages.size,
					label: selectedImages.size === images.length ? t('Deselect all') : t('Select all'),
					onChange: toggleAllImages
				}}
			>
				<ul>
					{#each keyed(images, (image) => image.id) as { key, item: image } (key)}
						<ScanResultRow
							checked={selectedImages.has(image.id)}
							onCheckedChange={() => imageSelection.toggle('all', image.id)}
							label={label(image)}
							explanation={sharesEnough(image)
								? t('{size} on disk, {shared} of it shared with other images', {
										size: formatBytes(image.size_bytes),
										shared: formatBytes(image.shared_bytes)
									})
								: undefined}
							size={{ kind: 'bytes', value: image.exclusive_bytes }}
							badge={image.dangling ? 'safe' : 'check-first'}
						/>
					{/each}
				</ul>
			</FoldGroup>
		{/if}

		{#if volumes.length === 0}
			<FoldGroup id="docker/volumes" title={t('Volumes nothing is using')} caption={t('None. Every volume is attached to a container.')} />
		{:else}
			<!-- The caption stands above the list, not under it: it says how to read every row that follows. -->
			<FoldGroup
				id="docker/volumes"
				title={t('Volumes nothing is using')}
				count={volumes.length}
				total={volumes.every((volume) => volume.size_bytes === null) ? '—' : formatBytes(volumeBytes)}
				caption={t("A volume is somebody's data. These are the ones no container refers to any more — that still includes the database of a project you deleted the containers for.")}
				pick={{
					checked: selectedVolumes.size === volumes.length,
					some: selectedVolumes.size > 0,
					ticked: selectedVolumes.size,
					label: selectedVolumes.size === volumes.length ? t('Deselect all') : t('Select all'),
					onChange: toggleAllVolumes
				}}
			>
				<ul>
					{#each keyed(volumes, (volume) => volume.name) as { key, item: volume } (key)}
						<ScanResultRow
							checked={selectedVolumes.has(volume.name)}
							onCheckedChange={() => volumeSelection.toggle('all', volume.name)}
							label={volume.name}
							titleHint={volume.mountpoint}
							size={volume.size_bytes === null
								? { kind: 'unknown' }
								: { kind: 'bytes', value: volume.size_bytes }}
							badge="check-first"
						/>
					{/each}
				</ul>
			</FoldGroup>
		{/if}

		<ActionBar count={totalSelected} size={formatBytes(chosenBytes)}>
			{#if chosenUnknown > 0}
				<span class="unknown">
					{t('+ {items} of unknown size', { items: plural(chosenUnknown, 'item', 'items') })}
				</span>
			{/if}
			<button
				type="button"
				class="btn btn-sm"
				onclick={() => onRequestRemove(chosenVolumes, chosenImages)}
			>
				{t('Remove selected…')}
			</button>
		</ActionBar>
	{/if}
</section>

<style>
	.cleanup {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}

	.waiting {
		display: flex;
		flex-direction: column;
		gap: var(--space-6);
	}

	.measure {
		display: flex;
		flex-direction: column;
		gap: var(--space-3);
		margin-top: var(--space-2);
	}

	.picture {
		height: 5.5rem;
		padding-inline: var(--bleed);
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.unknown,
	.empty p {
		margin: 0;
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.sizes {
		padding-inline: var(--bleed);
	}

	.empty {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		padding: var(--space-4) var(--bleed);
	}
</style>
