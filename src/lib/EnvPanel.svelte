<script lang="ts">
	import { t, tn } from './i18n/index.svelte';
	import { plural } from './sentence';
	import { tb } from './i18n/backend';
	import ConfirmDialogShell from './ConfirmDialogShell.svelte';
	import StatusCallout from './StatusCallout.svelte';
	import { invoke } from '@tauri-apps/api/core';
	import type { Container, EnvironmentReport } from './types';
	import { keyed } from './keyed';

	/**
	 * A container's environment, with the values whose names look like secrets kept back.
	 *
	 * Two rules the panel exists to keep:
	 *
	 * 1. **A masked value is not in the browser.** It is not hidden with CSS, not held in a
	 *    variable behind a flag, not sent and re-masked. Revealing one asks the backend for that
	 *    single variable, so a screenshot, a devtools panel or a frontend bug has nothing to find.
	 * 2. **The panel says the masking is a guess.** It is decided from the variable's *name*, and
	 *    a secret stored under an unusual name is shown in full. Telling somebody their secrets
	 *    are hidden when the check is a word list would be worse than hiding nothing.
	 *
	 * There is deliberately no "reveal all": it would undo the first rule in one click and put
	 * every secret on screen at once, which is the state this panel exists to avoid.
	 */
	interface Props {
		container: Container;
		onClose: () => void;
	}

	const { container, onClose }: Props = $props();

	let report = $state<EnvironmentReport | null>(null);
	let loading = $state(true);
	let error = $state<string | null>(null);
	/** Values the user asked for by name, held only while the panel is open. */
	let revealed = $state<Record<string, string>>({});
	let revealing = $state<string | null>(null);

	/**
	 * Bumped every time the panel switches container. `load()`/`reveal()` capture it before
	 * their `await` and check it after: a response that lands after a further switch is for a
	 * container this panel has already moved on from, and applying it would overwrite the new
	 * container's state with the old one's.
	 */
	let generation = 0;

	async function load() {
		const gen = generation;
		loading = true;
		try {
			const result = await invoke<EnvironmentReport>('container_environment', {
				id: container.id
			});
			if (gen !== generation) return;
			report = result;
			error = null;
		} catch (cause) {
			if (gen !== generation) return;
			error = tb(cause);
			report = null;
		} finally {
			if (gen === generation) loading = false;
		}
	}

	async function reveal(key: string) {
		const gen = generation;
		revealing = key;
		try {
			const value = await invoke<string>('reveal_container_environment', {
				id: container.id,
				key
			});
			if (gen !== generation) return;
			revealed = { ...revealed, [key]: value };
			error = null;
		} catch (cause) {
			if (gen !== generation) return;
			error = tb(cause);
		} finally {
			if (gen === generation) revealing = null;
		}
	}

	const summary = $derived.by(() => {
		if (!report || report.variables.length === 0) return undefined;
		const count = plural(report.variables.length, 'variable', 'variables');
		return report.masked > 0 ? `${count} · ${tn(report.masked, '{n} hidden|one', '{n} hidden')}` : count;
	});

	function hide(key: string) {
		const { [key]: _dropped, ...rest } = revealed;
		revealed = rest;
	}

	$effect(() => {
		void container.id;
		revealed = {};
		generation += 1;
		load();
	});
</script>

<!-- Phase 64: over the page, not under the list. Below a long list of containers it opened off
     the bottom of the window, and the button that asked for it looked as if it did nothing. -->
<ConfirmDialogShell title={t('Environment of {name}', { name: container.name })} {summary} size="wide" testId="env-panel" onCancel={onClose}>
	{#if loading}
		<p class="muted">{t("Reading the container's configuration…")}</p>
	{:else if error}
		<StatusCallout tone="error" title={error} />
	{/if}

	{#if report}
		{#if report.variables.length === 0}
			<p class="muted">{t('This container has no environment variables set.')}</p>
		{:else}
			{#if report.guessed}
				<p class="caution">
					{t("Which values are hidden is guessed from the variable's")} <em>{t('name')}</em>{t('. A secret stored under an unusual name is shown in full here, and an ordinary value with an alarming name is hidden for nothing. Read it as a precaution, not as a guarantee.')}
				</p>
			{/if}

			<ul class="well">
				{#each keyed(report.variables, (variable) => variable.key) as { key, item: variable } (key)}
					<li data-testid="env-row" data-key={variable.key} data-masked={variable.masked}>
						<span class="key">{variable.key}</span>

						{#if !variable.masked}
							<span class="value">{variable.value}</span>
						{:else if revealed[variable.key] !== undefined}
							<span class="value revealed" data-testid="revealed-value"
								>{revealed[variable.key]}</span
							>
							<button type="button" class="btn btn-sm btn-ghost" onclick={() => hide(variable.key)}>{t('Hide')}</button>
						{:else}
							<span class="value hidden">
								{variable.value_length === null
									? t('hidden')
									: tn(variable.value_length, 'hidden, {n} character', 'hidden, {n} characters')}
							</span>
							{#if variable.value_length !== null && variable.value_length > 0}
								<button
									type="button"
									class="btn btn-sm btn-ghost"
									disabled={revealing === variable.key}
									onclick={() => reveal(variable.key)}
								>
									{revealing === variable.key ? t('Reading…') : t('Reveal')}
								</button>
							{:else}
								<span class="muted empty">{t('set to an empty value')}</span>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	{/if}

	{#snippet actions()}
		<button type="button" class="btn" onclick={onClose}>{t('Close')}</button>
	{/snippet}
</ConfirmDialogShell>

<style>
	ul {
		list-style: none;
		margin: 0;
		padding: var(--space-1) var(--space-4);
		display: flex;
		flex-direction: column;
	}

	li + li {
		border-top: 1px solid var(--color-hairline);
	}

	li {
		display: grid;
		grid-template-columns: minmax(0, 2fr) minmax(0, 3fr) 4.5rem;
		align-items: center;
		gap: var(--space-3);
		min-height: var(--row-height-compact);
		padding: var(--space-1) 0;
		font-size: var(--text-sm);
	}

	.key {
		font-weight: var(--font-weight-medium);
		overflow-wrap: anywhere;
	}

	.value {
		font-family: var(--font-data);
		user-select: text;
		font-size: var(--text-xs);
		overflow-wrap: anywhere;
	}

	.value.hidden,
	.muted {
		color: var(--color-ink-muted);
		font-family: inherit;
		font-style: italic;
	}

	p.muted {
		margin: 0;
		font-size: var(--text-sm);
	}

	.empty {
		font-size: var(--text-xs);
	}

	.caution {
		margin: 0;
		font-size: var(--text-xs);
		color: var(--color-ink-muted);
	}
</style>
