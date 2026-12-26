<script lang="ts">
	import type { ResidualPackage } from './types';
	import { formatBytes } from './format';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import HoldToDeleteButton from './HoldToDeleteButton.svelte';
	import { keyed } from './keyed';

	/**
	 * The confirmation step before Phase 3 purges anything.
	 *
	 * Mirrors `CleanupConfirmDialog`, with two additions the cleanup dialog does not need.
	 * Locally modified configuration files are called out first and by name: they are the
	 * only thing this feature can destroy that the user cannot get back. And the dialog says
	 * outright that purging runs each package's own `postrm` script as root — that is what
	 * dpkg does, and leaving it unsaid would be exactly the kind of quiet omission this
	 * project's guiding principle rules out.
	 */
	interface Props {
		packages: ResidualPackage[];
		onCancel: () => void;
		onConfirm: () => void;
	}

	const { packages, onCancel, onConfirm }: Props = $props();

	const totalBytes = $derived(packages.reduce((sum, p) => sum + p.bytes_on_disk, 0));
	const modified = $derived(
		packages.flatMap((pkg) =>
			pkg.conffiles
				.filter((c) => c.state === 'locally_modified')
				.map((c) => ({ package: pkg.name, path: c.path }))
		)
	);
	const filesToDelete = $derived(
		packages.flatMap((pkg) =>
			pkg.conffiles.filter((c) => c.state !== 'already_deleted').map((c) => c.path)
		)
	);
</script>

<ConfirmDialogShell
	title="Purge {packages.length === 1 ? 'this package' : `${packages.length} packages`}?"
	summary="{packages.length === 1 ? '1 package' : `${packages.length} packages`} · {filesToDelete.length === 1
		? '1 file'
		: `${filesToDelete.length} files`} · {formatBytes(totalBytes)}"
	size="wide"
	{onCancel}
>
	<p class="dialog-warning">This cannot be undone.</p>

	{#if modified.length > 0}
		<div class="modified" role="alert">
			<p class="dialog-warning">
				{modified.length === 1
					? 'You edited this configuration file. Purging deletes your version.'
					: `You edited ${modified.length} of these configuration files. Purging deletes your versions.`}
			</p>
			<ul class="dialog-mono">
				{#each keyed(modified, (entry) => entry.path) as { key, item: entry } (key)}
					<li>{entry.path}</li>
				{/each}
			</ul>
		</div>
	{/if}

	<ul class="dialog-list">
		{#each keyed(packages, (pkg) => pkg.selector) as { key, item: pkg } (key)}
			<li class="package">
				<div class="package-row">
					<span class="dialog-name name">{pkg.name}<span class="architecture">:{pkg.architecture}</span></span>
					<span class="dialog-figure">
						{pkg.bytes_on_disk === 0 ? 'database entry only' : formatBytes(pkg.bytes_on_disk)}
					</span>
				</div>

				{#if pkg.conffiles.length > 0 || pkg.info_files.length > 0}
					<ul class="files dialog-mono">
						{#each keyed(pkg.conffiles, (conffile) => conffile.path) as { key, item: conffile } (key)}
							<li class:flagged={conffile.state === 'locally_modified'}>
								{conffile.path}
								{#if conffile.state === 'already_deleted'}
									<span class="note">(already deleted)</span>
								{:else if conffile.state === 'locally_modified'}
									<span class="note">(you edited this)</span>
								{:else if conffile.state === 'unreadable'}
									<span class="note">(could not be read)</span>
								{/if}
							</li>
						{/each}
						{#each keyed(pkg.info_files, (info) => info) as { key, item: info } (key)}
							<li class="bookkeeping">{info}</li>
						{/each}
					</ul>
				{/if}
			</li>
		{/each}
	</ul>

	<p class="dialog-note">
		dpkg runs each package’s own <code>postrm</code> script as root while purging. That script
		comes from the package, not from CLeanux.
	</p>

	<p class="dialog-note">You will be asked to authenticate.</p>

	{#snippet actions()}
		<button type="button" class="btn btn-secondary" onclick={onCancel}>Cancel</button>
		<HoldToDeleteButton {onConfirm} label="Hold to purge" />
	{/snippet}
</ConfirmDialogShell>

<style>
	/* The one thing purging can destroy that cannot be got back, named before the list. */
	.modified ul {
		list-style: none;
		margin: var(--space-1) 0 0;
		padding: 0;
		color: var(--color-ink);
	}

	.package {
		flex-direction: column;
		align-items: stretch;
		gap: var(--space-1);
	}

	.package-row {
		display: flex;
		align-items: baseline;
		gap: var(--space-3);
	}

	.name {
		font-weight: var(--font-weight-semibold);
	}

	.architecture {
		font-weight: var(--font-weight-normal);
		color: var(--color-ink-muted);
	}

	.files {
		list-style: none;
		margin: 0;
		padding: 0;
		color: var(--color-ink-muted);
	}

	.files li {
		padding: var(--space-1) 0 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/* Weight, not red: red is the verb's colour, and this is the line to read before pressing it. */
	.files li.flagged {
		color: var(--color-ink);
		font-weight: var(--font-weight-semibold);
	}

	.note {
		font-family: var(--font-body);
	}
</style>
