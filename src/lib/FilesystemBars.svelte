<script lang="ts">
	import { t } from './i18n/index.svelte';
	import type { Filesystem, FilesystemCapacity } from './types';
	import { formatBytes } from './format';
	import { diskColor } from './diskColor';
	import { keyed } from './keyed';

	/**
	 * How full each real filesystem is.
	 *
	 * Context, not decoration: "38 GB in your home folder" means one thing on a 1 TB disk and
	 * something else on a 64 GB one. Pseudo filesystems and snap images are filtered out in the
	 * backend, so every row here is space a person could actually run out of.
	 *
	 * A mount whose size could not be read keeps its row and loses its meter. Rendering the meter
	 * at zero would be a claim — "this disk is empty" — that nobody has established; saying
	 * "capacity unavailable" is the true statement, and the row still tells you the mount exists,
	 * which the previous behaviour (dropping it silently) did not.
	 *
	 * One row per filesystem, the mount over a muted "device · type" line. The grid of little boxes
	 * it used to be made comparing two disks a matter of looking between boxes rather than down a
	 * column — which is the comparison this block exists to make easy.
	 */
	interface Props {
		filesystems: Filesystem[];
	}

	const { filesystems }: Props = $props();

	function percentUsed(capacity: FilesystemCapacity): number {
		if (capacity.total_bytes <= 0) return 0;
		return Math.min(100, Math.round((capacity.used_bytes / capacity.total_bytes) * 100));
	}
</script>

<section class="filesystems bleed" aria-label={t('Filesystems')}>
	<div class="headers">
		<span class="header">{t('Filesystem')}</span>
		<span class="header">{t('Used')}</span>
		<span class="header numeric">{t('Free of total')}</span>
	</div>

	<ul>
		{#each keyed(filesystems, (fs) => fs.mount_point) as { key, item: fs } (key)}
			<li class="row">
				<div class="mount-cell">
					<span class="mount" title={fs.mount_point}>{fs.mount_point}</span>
					<span class="detail" title="{fs.source} · {fs.fs_type}">{fs.source} · {fs.fs_type}</span>
				</div>

				{#if fs.capacity}
					{@const percent = percentUsed(fs.capacity)}
					{@const free = formatBytes(fs.capacity.available_bytes)}
					{@const total = formatBytes(fs.capacity.total_bytes)}
					<div class="usage">
						<div
							class="bar"
							role="meter"
							aria-valuenow={percent}
							aria-valuemin="0"
							aria-valuemax="100"
							aria-label={t('{place} is {percent}% full', { place: fs.mount_point, percent })}
						>
							<div
								class="fill"
								style:width="{percent}%"
								style:background={diskColor(percent)}
							></div>
						</div>
						<span class="percent" style:color={diskColor(percent)}>{percent}%</span>
					</div>

					<span class="numbers">{t('{free} free of {total}', { free, total })}</span>
				{:else}
					<span class="unavailable">{t('capacity unavailable')}</span>
					<span class="numbers">{t('did not answer in time')}</span>
				{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.filesystems {
		display: flex;
		flex-direction: column;
		padding-block: var(--space-2);
	}

	/* One grid contract for the legend and every row beneath it. */
	.headers,
	.row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(6rem, 1.2fr) minmax(0, 14rem);
		align-items: center;
		gap: var(--space-5);
		padding-inline: var(--bleed);
	}

	.headers {
		height: var(--row-height-compact);
	}

	.header {
		color: var(--color-ink-faint);
		font-size: var(--text-xs);
		font-weight: var(--font-weight-medium);
		letter-spacing: var(--tracking-xs);
	}

	.header.numeric {
		text-align: right;
	}

	ul {
		list-style: none;
		margin: 0;
		padding: 0;
	}

	.row {
		min-height: var(--row-height-tall);
	}

	.mount-cell {
		display: flex;
		flex-direction: column;
		min-width: 0;
	}

	.mount {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-sm);
		font-weight: var(--font-weight-medium);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.detail {
		font-size: var(--text-xs);
		color: var(--color-ink-faint);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.numbers {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.numbers {
		text-align: right;
		font-variant-numeric: tabular-nums;
	}

	.usage {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}

	.bar {
		flex: 1;
		height: var(--space-1);
		border-radius: var(--radius-xs);
		background: var(--color-surface-3);
		overflow: hidden;
	}

	/*
	 * Colour by `diskColor()` (Phase 23B/23C; ramp source moved off the shared `loadColor()` in
	 * 24F to the Disk tab's own pink-toward-purple identity, `--metric-disk-ramp-start`/`-end`).
	 * It replaces a binary rule that only turned red past 90% — a jump from nothing to alarm, and
	 * a misuse of `--color-danger`, which marks a consequence, not a reading, on a filesystem
	 * that is merely getting full. A mount at 88% now reads deep purple instead of looking
	 * identical to one at 12%, and `--load-critical` still takes over past 85% exactly as before.
	 * Both the bar and its figure take the same tier, so the state survives at a glance and in a
	 * screenshot, same as the rule this replaces intended.
	 */
	.fill {
		height: 100%;
	}

	.percent {
		min-width: 4ch;
		font-size: var(--text-sm);
		font-variant-numeric: tabular-nums;
		text-align: right;
	}

	/*
	 * Deliberately quiet. A mount that would not report its size is a fact about the mount, not a
	 * problem with the machine — an unmounted external disk and an unreachable share both land
	 * here — so it reads as absent information rather than as an alarm.
	 */
	.unavailable {
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
	}
</style>
