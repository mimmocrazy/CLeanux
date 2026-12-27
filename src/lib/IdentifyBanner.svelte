<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import type { ScanSummary } from './types';

	/**
	 * What the scan could *not* see, stated at the top of the tab rather than left implicit.
	 *
	 * Phase 64: one quiet line with its button, not a callout. It is true on every scan of every
	 * ordinary desktop, so it is a caption of the list and not an alert above it.
	 *
	 * Naming the process holding a socket means reading `/proc/<pid>/fd/`, which the kernel
	 * denies for other users — a third of the listening sockets on a typical desktop. A
	 * dashboard that showed only the two thirds it could name would look complete and be
	 * wrong, so the count is always on screen, whether or not the user does anything about it.
	 *
	 * The button is offered only when authenticating would actually change the answer. That is
	 * two separate conditions now, both required (Phase 37): a socket whose holder simply
	 * exited between the two reads has nothing to find (`unattributed_other_user`, as before),
	 * and neither does one whose `/proc/net` inode is 0 — the kernel's own way of saying a
	 * socket never had a file-descriptor owner — however many other-user sockets there are
	 * (`identifiableCount`, i.e. `scan.unattributed_inodes.length`).
	 */
	interface Props {
		summary: ScanSummary;
		/** `scan.unattributed_inodes.length` — sockets an Identify call could act on. */
		identifiableCount: number;
		identifying: boolean;
		/** What the last identify came back with, or null if none has run. */
		outcome: { requested: number; named: number; truncated: boolean } | null;
		onIdentify: () => void;
	}

	const { summary, identifiableCount, identifying, outcome, onIdentify }: Props = $props();

	const canIdentify = $derived(summary.unattributed_other_user > 0 && identifiableCount > 0);
</script>

{#if summary.unattributed > 0}
	<div class="unnamed">
		<p class="detail">
			<strong>
				{t('{n} of {total} sockets could not be attributed to a process.', {
					n: summary.unattributed,
					total: summary.total
				})}
			</strong>
			{#if canIdentify}
				{summary.unattributed_other_user < summary.unattributed
					? tn(
							summary.unattributed_other_user,
							'{n} of them belongs to another user, so the name needs authentication.',
							'{n} of them belong to another user, so the name needs authentication.'
						)
					: tn(
							summary.unattributed,
							'It belongs to another user, so the name needs authentication.',
							'They belong to another user, so the name needs authentication.'
						)}
				{t('Identify only looks; it changes nothing.')}
			{:else if summary.unattributed_other_user > 0}
				{tn(
					summary.unattributed_other_user,
					'The kernel does not associate it with a process, so authenticating would not help.',
					'The kernel does not associate them with a process, so authenticating would not help.'
				)}
			{:else}
				{t('Their holders exited between the two reads, so authenticating would not help.')}
			{/if}
		</p>
		{#if canIdentify}
			<button type="button" class="btn btn-sm btn-secondary" disabled={identifying} onclick={onIdentify}>
				{identifying ? t('Identifying…') : t('Identify')}
			</button>
		{/if}
	</div>
{/if}

{#if outcome}
	<p class="outcome" role="status">
		{#if outcome.named === 0}
			{t('Nothing new could be named out of {n} asked about — those sockets are no longer held by any process.', {
				n: outcome.requested
			})}
		{:else}
			{t('Named {n} of the {total} sockets asked about.', { n: outcome.named, total: outcome.requested })}
			{#if outcome.named < outcome.requested}
				{t('The rest were released between the scan and the check.')}
			{/if}
		{/if}
		{#if outcome.truncated}
			{t('This scan hit a safety limit partway through, so the list above may be incomplete.')}
		{/if}
	</p>
{/if}

<style>
	.unnamed {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
	}

	.unnamed .btn {
		flex: none;
	}

	.detail {
		text-wrap: balance;
	}

	.detail strong {
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.detail,
	.outcome {
		margin: 0;
		font-size: var(--text-sm);
		line-height: var(--leading-normal);
		color: var(--color-ink-muted);
	}
</style>
