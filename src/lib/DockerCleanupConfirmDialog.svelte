<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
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
		buildCache ? t('Prune the build cache?') : tn(count, 'Remove this item?', 'Remove {n} items?')
	);
	const summary = $derived(
		buildCache
			? t('{size} was reclaimable at the last scan.', { size: formatBytes(buildCacheBytes) })
			: unknown > 0
				? t('{size} will be freed, plus {items} whose size the daemon never reported.', {
						size: formatBytes(known),
						items: plural(unknown, 'item', 'items')
					})
				: t('{size} will be freed.', { size: formatBytes(known) })
	);
</script>

<ConfirmDialogShell {title} {summary} size="wide" {onCancel}>
	{#if buildCache}
		<p class="dialog-warning">
			{t('This cannot be previewed. The Docker API has no per-record delete for build cache and no dry run, so this removes everything reclaimable at the moment it runs — which may be more than the figure above if a build finished since the scan. Nothing you need is lost: the next build re-does that work instead of reusing it.')}
		</p>
	{:else}
		{#if volumes.length > 0}
			<p class="dialog-warning">
				{volumes.length === 1
					? t('A volume holds data — a database, an upload directory, whatever the container wrote. Nothing refers to it now, and deleting it cannot be undone.')
					: t('Volumes hold data — a database, an upload directory, whatever the container wrote. Nothing refers to them now, and deleting them cannot be undone.')}
			</p>
			<ul class="dialog-list">
				{#each keyed(volumes, (volume) => volume.name) as { key, item: volume } (key)}
					<li>
						<span class="dialog-name" title={volume.mountpoint}>{volume.name}</span>
						<span class="dialog-figure">
							{volume.size_bytes === null ? t('size unknown') : formatBytes(volume.size_bytes)}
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
							{image.tags.length > 0 ? image.tags.join(', ') : t('{id} (untagged)', { id: image.id.slice(0, 19) })}
						</span>
						<span class="dialog-figure">{formatBytes(image.exclusive_bytes)}</span>
					</li>
				{/each}
			</ul>
			<p class="dialog-note">
				{t('Image sizes are what deleting them frees: layers shared with an image you are keeping stay on disk. Any of these can be pulled or built again.')}
			</p>
		{/if}
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>
			{buildCache ? t('Prune') : t('Remove')}
		</button>
	{/snippet}
</ConfirmDialogShell>
