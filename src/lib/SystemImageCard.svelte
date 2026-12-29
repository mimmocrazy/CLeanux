<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { SystemImage } from './types';
	import EmptyState from './EmptyState.svelte';
	import UpgradeList, { type UpgradeGroup } from './UpgradeList.svelte';
	import MonitorCheck from '@lucide/svelte/icons/monitor-check';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';

	/**
	 * The system itself, on Silverblue and Bluefin: one image, replaced whole at a restart.
	 *
	 * Two different things can be waiting, and they ask for different things of you: a version
	 * that is already downloaded needs only a restart, which stays yours to choose, and one that
	 * is not needs a download.
	 */
	interface Props {
		image: SystemImage | null;
		/** Set when `rpm-ostree status` itself failed: that is not "up to date". */
		error?: string | null;
		loading: boolean;
		busy: boolean;
		onRequestDownload: () => void;
	}

	const { image, error = null, loading, busy, onRequestDownload }: Props = $props();

	const line = (to: string) => ({
		id: to,
		name: image?.name ?? '',
		from: image?.running || undefined,
		to: to || t('newer version')
	});

	const groups = $derived.by((): UpgradeGroup[] => {
		const out: UpgradeGroup[] = [];
		if (image && image.ready !== null) {
			out.push({
				key: 'ready',
				title: t('Ready'),
				caption: t('Already downloaded: it starts the next time you restart.'),
				lines: [line(image.ready)]
			});
		}
		if (image && image.offered !== null) {
			out.push({
				key: 'offered',
				title: t('Available'),
				caption: image.busy
					? t('The system is already working on an update. Try again when it has finished.')
					: t('Not downloaded yet.'),
				lines: [line(image.offered)],
				action: download
			});
		}
		return out;
	});
</script>

{#snippet download()}
	<button type="button" class="btn btn-sm" disabled={busy || image?.busy} onclick={onRequestDownload}>
		{t('Download…')}
	</button>
{/snippet}

<section class="manager" aria-label={t('System')}>
	{#if error}
		<EmptyState compact icon={RefreshCw} title={t('The system check failed')} description={error} />
	{:else if image === null}
		<p class="empty">{loading ? t('Asking the system…') : t('Nothing scanned yet.')}</p>
	{:else if groups.length === 0}
		<EmptyState
			compact
			icon={MonitorCheck}
			title={t('No new version known')}
			description={t('This is what the system found the last time it looked.')}
		/>
	{:else}
		<UpgradeList scope="system" {groups} nameLabel={t('System')} installed />
	{/if}
</section>

<style>
	.manager {
		display: flex;
		flex-direction: column;
		gap: var(--space-5);
		min-width: 0;
	}

	.empty {
		margin: 0;
		padding: var(--space-5) 0;
		text-align: center;
		color: var(--color-ink-muted);
		font-size: var(--text-sm);
	}
</style>
