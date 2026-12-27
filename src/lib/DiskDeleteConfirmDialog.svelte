<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import type { DiskEntry } from './types';
	import { formatBytes } from './format';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import HoldToDeleteButton from './HoldToDeleteButton.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before the disk viewer deletes anything.
	 *
	 * Mirrors `CleanupConfirmDialog`, with two differences that matter here. The **full path** is
	 * shown, not just the name — in the cleanup tab the category already tells the user where they
	 * are, but in a file browser "Downloads" could be any of several folders, and deleting the
	 * wrong one is exactly the mistake this dialog exists to prevent. And confirmation is
	 * hold-to-delete, not single-click: per DESIGN.md's destructive-friction rule, this is the one
	 * dialog in the app that can reach a user's own uncatalogued files — a document, a photo,
	 * anything with no package manager or cache to redownload it from — so it gets the same extra
	 * half-second of friction as an irreversible dpkg purge, not the lighter click a reinstallable
	 * cache or package artifact gets elsewhere.
	 */
	interface Props {
		entries: DiskEntry[];
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { entries, onCancel, onConfirm }: Props = $props();

	const totalBytes = $derived(entries.reduce((sum, entry) => sum + entry.disk_bytes, 0));
	const directories = $derived(entries.filter((entry) => entry.kind === 'directory'));
</script>

<ConfirmDialogShell
	title={t('Permanently delete {items}, {size}?', {
		items: plural(entries.length, 'item', 'items'),
		size: formatBytes(totalBytes)
	})}
	size="wide"
	{onCancel}
>
	<p class="dialog-warning">
		{t('This does not move anything to Trash. It cannot be undone.')}
		{#if directories.length > 0}
			{tn(
				directories.length,
				'One item is a folder and everything inside will go with it.',
				'{n} items are folders and everything inside will go with it.'
			)}
		{/if}
	</p>

	<ul class="dialog-list">
		{#each keyed(entries, (entry) => entry.path) as { key, item: entry } (key)}
			<li>
				<span class="dialog-name dialog-mono path" title={entry.path}><bdi>{entry.path}</bdi></span>
				<span class="dialog-figure">{formatBytes(entry.disk_bytes)}</span>
			</li>
		{/each}
	</ul>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<HoldToDeleteButton {onConfirm} label={t('Hold to delete')} />
	{/snippet}
</ConfirmDialogShell>

<style>
	/* A long path keeps its end — the file's own name — and loses its start. The `bdi` in the
	   markup keeps the text itself left to right: without it the first slash moved to the end. */
	.path {
		direction: rtl;
		text-align: left;
	}
</style>
