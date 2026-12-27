<script lang="ts">
	import { t } from './i18n/index.svelte';
	import Select from './Select.svelte';

	/**
	 * How often a live view re-reads — Phase 61B.
	 *
	 * A quiet select ("Auto-refresh  5 s") instead of the row of pills it replaces, whose lit "Off"
	 * pill was the brightest thing on Home. Off is one of the options, not a highlighted state: a
	 * paused view says so by its figures standing still and its "updated" time not moving.
	 */
	interface Props {
		/** Milliseconds between polls; `0` is paused. */
		milliseconds: number;
		onChange: (milliseconds: number) => void;
		disabled?: boolean;
	}

	const { milliseconds, onChange, disabled = false }: Props = $props();

	const INTERVALS = [
		{ value: '0', label: t('Off') },
		{ value: '2000', label: '2 s' },
		{ value: '5000', label: '5 s' },
		{ value: '10000', label: '10 s' }
	];

	/** An interval set some other way (an older preferences file) is shown as itself, never as
	 *  the nearest option — reading "Off" while the view kept polling would be a lie. */
	const options = $derived(
		INTERVALS.some((i) => i.value === String(milliseconds))
			? INTERVALS
			: [...INTERVALS, { value: String(milliseconds), label: `${milliseconds / 1000} s` }]
	);
</script>

<div class="refresh-interval">
	<span class="label" aria-hidden="true">{t('Auto-refresh')}</span>
	<Select value={String(milliseconds)} {options} ariaLabel={t('Automatic refresh')} {disabled} onChange={(v) => onChange(Number(v))} />
</div>

<style>
	.refresh-interval {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.label {
		font-size: var(--text-sm);
		color: var(--color-ink-faint);
		white-space: nowrap;
	}

	@media (max-width: 52rem) {
		.refresh-interval :global(.select) {
			min-width: 4.5rem;
		}
	}
</style>
