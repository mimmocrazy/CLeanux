<script lang="ts">
	import type { DanglingVolume, UnusedImage } from './types';
	import { formatBytes } from './format';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before anything is removed from Docker.
	 *
	 * Two things are said here that a generic "are you sure?" would not say:
	 *
	 * - Volumes are named in full and called what they are. A dangling volume is not rubbish; it
	 *   is the data of a project whose containers are gone, and it is the one thing in this tab
	 *   whose loss cannot be undone by pulling an image again.
	 * - The figure beside an image is what deleting it frees, not what it occupies. The
	 *   difference is the layers other images share, and promising the larger number would
	 *   promise space that never appears.
	 *
	 * The build-cache variant has no list at all — the API offers no per-record delete and no dry
	 * run — and the dialog says so rather than implying a preview it cannot give.
	 */
	interface Props {
		volumes: DanglingVolume[];
		images: UnusedImage[];
		/** True for the build-cache prune, which cannot enumerate what it will take. */
		buildCache: boolean;
		buildCacheBytes?: number;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { volumes, images, buildCache, buildCacheBytes = 0, onCancel, onConfirm }: Props =
		$props();

	const known = $derived(
		volumes.reduce((sum, volume) => sum + (volume.size_bytes ?? 0), 0) +
			images.reduce((sum, image) => sum + image.exclusive_bytes, 0)
	);
	const unknown = $derived(volumes.filter((volume) => volume.size_bytes === null).length);
	const count = $derived(volumes.length + images.length);

	const title = $derived(
		buildCache ? 'Prune the build cache?' : `Remove ${count === 1 ? 'this item' : `${count} items`}?`
	);
	const summary = $derived(
		buildCache
			? `${formatBytes(buildCacheBytes)} was reclaimable at the last scan.`
			: `${formatBytes(known)} will be freed${
					unknown > 0
						? `, plus ${unknown === 1 ? '1 item' : `${unknown} items`} whose size the daemon never reported`
						: ''
				}.`
	);
</script>

<ConfirmDialogShell {title} {summary} size="wide" {onCancel}>
	{#if buildCache}
		<p class="dialog-warning">
			This cannot be previewed. The Docker API has no per-record delete for build cache and no
			dry run, so this removes everything reclaimable at the moment it runs — which may be more
			than the figure above if a build finished since the scan. Nothing you need is lost: the
			next build re-does that work instead of reusing it.
		</p>
	{:else}
		{#if volumes.length > 0}
			<p class="dialog-warning">
				{volumes.length === 1 ? 'A volume holds data' : 'Volumes hold data'} — a database, an
				upload directory, whatever the container wrote. Nothing refers to
				{volumes.length === 1 ? 'it' : 'them'} now, and deleting {volumes.length === 1
					? 'it'
					: 'them'} cannot be undone.
			</p>
			<ul class="dialog-list">
				{#each keyed(volumes, (volume) => volume.name) as { key, item: volume } (key)}
					<li>
						<span class="dialog-name" title={volume.mountpoint}>{volume.name}</span>
						<span class="dialog-figure">
							{volume.size_bytes === null ? 'size unknown' : formatBytes(volume.size_bytes)}
						</span>
					</li>
				{/each}
			</ul>
		{/if}

		{#if images.length > 0}
			<ul class="dialog-list">
				{#each keyed(images, (image) => image.id) as { key, item: image } (key)}
					<li>
						<span class="dialog-name" title={image.id}>
							{image.tags.length > 0 ? image.tags.join(', ') : `${image.id.slice(0, 19)} (untagged)`}
						</span>
						<span class="dialog-figure">{formatBytes(image.exclusive_bytes)}</span>
					</li>
				{/each}
			</ul>
			<p class="dialog-note">
				Image sizes are what deleting them frees: layers shared with an image you are keeping
				stay on disk. Any of these can be pulled or built again.
			</p>
		{/if}
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>
			{buildCache ? 'Prune' : 'Remove'}
		</button>
	{/snippet}
</ConfirmDialogShell>
