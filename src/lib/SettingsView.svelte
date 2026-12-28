<script lang="ts">
	import { invoke } from '@tauri-apps/api/core';
	import ArrowUpRight from '@lucide/svelte/icons/arrow-up-right';
	import { version } from '../../package.json';
	import { locale, number, t, type LanguageChoice } from './i18n/index.svelte';
	import Segmented from './Segmented.svelte';
	import { appearance, type Appearance } from './stores/appearance.svelte';
	import { UI_SCALE_STEPS, uiScale } from './stores/uiScale.svelte';
	import { toasts } from './toasts.svelte';

	/**
	 * Phase 75 — how CLeanux looks and speaks, and where it comes from.
	 *
	 * Each row is one choice with all of its answers in sight, and a choice is applied where you
	 * stand: there is nothing to save and nothing to restart. The theme is the rail's switch and
	 * the size is what `Ctrl` `+` / `-` moves, so either can be changed from both places and both
	 * always agree.
	 */
	interface Props {
		/** The size is a stored preference, and preferences are the shell's to write. */
		onScaleChange: (scale: number) => void;
	}

	const { onScaleChange }: Props = $props();

	const themes = $derived<{ value: Appearance; label: string }[]>([
		{ value: 'system', label: t('System') },
		{ value: 'light', label: t('Light') },
		{ value: 'dark', label: t('Dark') }
	]);

	/* A language is written in itself: whoever opened the wrong one has to find their own. */
	const languages = $derived<{ value: LanguageChoice; label: string }[]>([
		{ value: 'system', label: t('System') },
		{ value: 'en', label: 'English' },
		{ value: 'it', label: 'Italiano' }
	]);

	const sizes = $derived(
		UI_SCALE_STEPS.map((step) => ({ value: String(step), label: `${number(Math.round(step * 100))}%` }))
	);

	/* The address is in sight before it is opened. The backend is told which of the two, never an
	   address: it has its own list, and nothing else can be opened. */
	const links = $derived([
		{ link: 'website', name: t('Website'), hint: '', address: 'cleanux.pages.dev' },
		{
			link: 'repository',
			name: t('Source code'),
			hint: t('CLeanux is open source. You can report a problem there too.'),
			address: 'github.com/mimmocrazy/CLeanux'
		}
	]);

	async function open(link: string, address: string) {
		const opened = await invoke<boolean>('open_link', { link }).catch(() => false);
		if (!opened) toasts.error(t('The browser did not open. The address is {address}.', { address }));
	}
</script>

<dl class="settings">
	<div class="setting">
		<dt>
			<span class="name">{t('Theme')}</span>
			<span class="hint">{t('System follows the light or dark style of your desktop.')}</span>
		</dt>
		<dd>
			<Segmented options={themes} value={appearance.current} label={t('Theme')} onChange={(value) => appearance.set(value)} />
		</dd>
	</div>
	<div class="setting">
		<dt>
			<span class="name">{t('Language')}</span>
			<span class="hint">{t('System follows your desktop when it is in Italian, and is English otherwise.')}</span>
		</dt>
		<dd>
			<Segmented options={languages} value={locale.choice} label={t('Language')} onChange={(value) => locale.set(value)} />
		</dd>
	</div>
	<div class="setting">
		<dt>
			<span class="name">{t('Interface size')}</span>
			<span class="hint">{t('Also with Ctrl\u00a0+ and Ctrl\u00a0-, from any screen.')}</span>
		</dt>
		<dd>
			<Segmented
				options={sizes}
				value={String(uiScale.scale)}
				label={t('Interface size')}
				onChange={(value) => onScaleChange(uiScale.adopt(Number(value)))}
			/>
		</dd>
	</div>
	<div class="setting">
		<dt><span class="name">{t('Version')}</span></dt>
		<dd class="version">{version}</dd>
	</div>
	{#each links as { link, name, hint, address } (link)}
		<div class="setting">
			<dt>
				<span class="name">{name}</span>
				{#if hint}<span class="hint">{hint}</span>{/if}
			</dt>
			<dd>
				<button type="button" class="btn" onclick={() => open(link, address)}>
					{address}
					<ArrowUpRight size={14} strokeWidth={1.75} aria-hidden="true" />
				</button>
			</dd>
		</div>
	{/each}
</dl>

<style>
	.settings {
		max-width: 52rem;
		margin: 0;
	}

	.setting {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-3) var(--space-6);
		padding: var(--space-5) 0;
	}

	.setting + .setting {
		border-top: 1px solid var(--color-hairline);
	}

	dt {
		display: flex;
		flex: 1 1 18rem;
		flex-direction: column;
		gap: var(--space-1);
		min-width: 0;
	}

	dd {
		margin: 0;
	}

	.name {
		font-size: var(--text-base);
		font-weight: var(--font-weight-medium);
		color: var(--color-ink);
	}

	.hint {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		text-wrap: pretty;
	}

	.version {
		font-size: var(--text-base);
		font-variant-numeric: tabular-nums;
		color: var(--color-ink-muted);
	}
</style>
