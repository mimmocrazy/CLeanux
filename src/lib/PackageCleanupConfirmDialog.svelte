<script lang="ts">
	import type { SnapRevision, UnusedRef } from './types';
	import { formatBytes } from './format';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before Phase 4 removes anything.
	 *
	 * Every revision and every ref is named individually — never a count on its own. The
	 * dialog also states the two things the user would otherwise have to know already: that
	 * removing a snap revision leaves the running version and its data alone, and that
	 * flatpak decides the unused set again when the cleanup runs, so it may differ from this
	 * list if something changed in between.
	 */
	interface Props {
		/** Exactly one of these is non-empty; the dialog serves both flows. */
		revisions?: SnapRevision[];
		refs?: UnusedRef[];
		/** Flatpak only: which installation, which decides whether authentication is needed. */
		installation?: 'user' | 'system';
		onCancel: () => void;
		onConfirm: () => void;
	}

	const {
		revisions = [],
		refs = [],
		installation = 'system',
		onCancel,
		onConfirm
	}: Props = $props();

	const isSnap = $derived(revisions.length > 0);
	const snapBytes = $derived(revisions.reduce((sum, r) => sum + r.size_bytes, 0));
	const flatpakBytes = $derived(refs.reduce((sum, r) => sum + (r.size_bytes ?? 0), 0));
	const needsAuthentication = $derived(isSnap || installation === 'system');

	const title = $derived(
		isSnap
			? `Remove ${revisions.length === 1 ? 'this revision' : `${revisions.length} revisions`}?`
			: `Remove ${refs.length === 1 ? 'this runtime' : `${refs.length} runtimes`}?`
	);
	const summary = $derived(
		isSnap
			? `${revisions.length === 1 ? '1 revision' : `${revisions.length} revisions`} · ${formatBytes(snapBytes)}`
			: `${refs.length === 1 ? '1 runtime' : `${refs.length} runtimes`} · ${formatBytes(flatpakBytes)} · ${
					installation === 'user' ? 'your installation' : 'system installation'
				}`
	);

	function displayRef(entry: UnusedRef): string {
		return entry.branch ? `${entry.id}/${entry.branch}` : entry.id;
	}
</script>

<ConfirmDialogShell {title} {summary} size="wide" {onCancel}>
	{#if isSnap}
		<p class="dialog-warning">This cannot be undone.</p>

		<ul class="dialog-list">
			{#each keyed(revisions, (revision) => revision.selector) as { key, item: revision } (key)}
				<li>
					<span class="name">{revision.name}</span>
					<span class="dialog-name dialog-note dialog-mono">
						{revision.version} · revision {revision.revision}
					</span>
					<span class="dialog-figure">{formatBytes(revision.size_bytes)}</span>
				</li>
			{/each}
		</ul>

		<p class="dialog-note">
			The version you currently run is not in this list, and none of the app’s data is
			removed. Each revision is removed with <code>snap remove --revision</code>, one at a
			time, so it is possible for some to succeed and others to fail — you will be told
			which.
		</p>

		<p class="dialog-note">
			Snapd may keep its own copy in its download cache until it prunes it, so the space
			freed can lag behind the figures above.
		</p>
	{:else}
		<p class="dialog-warning">
			This cannot be undone. Reinstalling a runtime later means downloading it again.
		</p>

		<ul class="dialog-list">
			{#each keyed(refs, (entry) => displayRef(entry)) as { key, item: entry } (key)}
				<li>
					<span class="dialog-name dialog-mono">{displayRef(entry)}</span>
					<span class="dialog-figure">
						{entry.size_bytes === null ? '—' : formatBytes(entry.size_bytes)}
					</span>
				</li>
			{/each}
		</ul>

		<p class="dialog-note">
			Flatpak decides which runtimes are unused, and it decides again when the cleanup
			runs. If anything changes in between, what is removed may differ from this list.
		</p>
	{/if}

	{#if needsAuthentication}
		<p class="dialog-note">You will be asked to authenticate.</p>
	{:else}
		<p class="dialog-note">
			This is in your own home folder, so you will not be asked to authenticate.
		</p>
	{/if}

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<button type="button" class="btn btn-destructive" onclick={onConfirm}>Remove</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	.name {
		font-weight: var(--font-weight-semibold);
	}
</style>
