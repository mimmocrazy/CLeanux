<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { brewKindLabel } from './cleanerItems';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { formatBytes } from './format';
	import { keyed } from './keyed';
	import { plural } from './sentence';
	import type { BrewCleanup } from './types';

	/** The confirmation before `brew cleanup`: every path it would remove, in full. */
	interface Props {
		preview: BrewCleanup;
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { preview, onCancel, onConfirm }: Props = $props();

	const total = $derived(preview.items.reduce((sum, item) => sum + (item.size_bytes ?? 0), 0));
	const summary = $derived(`${plural(preview.items.length, 'item', 'items')} · ${formatBytes(total)}`);
</script>

<ConfirmDialogShell title={t('Clean up Homebrew?')} {summary} size="wide" {onCancel}>
	<p class="dialog-warning">{t('This cannot be undone. An old version you want back has to be downloaded again.')}</p>

	<ul class="dialog-list">
		{#each keyed(preview.items, (item) => item.path) as { key, item } (key)}
			<li>
				<span class="dialog-name dialog-mono">{item.path}</span>
				<span class="dialog-figure">
					{item.files_inside === null
						? brewKindLabel(item)
						: tn(item.files_inside, '{n} old file inside', '{n} old files inside')} · {item.size_bytes === null ? '—' : formatBytes(item.size_bytes)}
				</span>
			</li>
		{/each}
	</ul>

	<p class="dialog-note">
		{t('The versions in use stay. If Homebrew would now remove anything that is not in this list, nothing is removed.')}
	</p>
	<p class="dialog-note">{t('Homebrew’s folder is yours, so you will not be asked to authenticate.')}</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>{t('Cancel')}</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>{t('Remove')}</button>
	{/snippet}
</ConfirmDialogShell>
