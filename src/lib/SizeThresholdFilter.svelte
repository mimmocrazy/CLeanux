<script lang="ts">
	import { t } from './i18n/index.svelte';
	import Select from './Select.svelte';

	/**
	 * How large a file has to be before the "Large & Old Files" section reports it — Phase 25C.
	 *
	 * Five labelled presets rather than a drag slider: the exact byte value stays easy to reason
	 * about. Phase 61C moved it from a chip row in the list's toolbar to a select in the page
	 * header's filter row, beside the other views' filters — one control, read as "At least 100 MB".
	 */
	interface Props {
		/** Bytes; always one of `PRESETS`, since the backend clamps anything else on the way to
		 * and from disk (`tests/phase-22b/preferences.rs` pins the range). */
		minSizeBytes: number;
		onChange: (bytes: number) => void;
	}

	const { minSizeBytes, onChange }: Props = $props();

	const MB = 1024 * 1024;
	const GB = 1024 * MB;

	/** Every value here is inside the backend's clamp range (50 MB–10 GB), so none of them is
	 * silently rewritten on the way to disk. */
	const PRESETS = [
		{ bytes: 100 * MB, label: '100 MB' },
		{ bytes: 250 * MB, label: '250 MB' },
		{ bytes: 500 * MB, label: '500 MB' },
		{ bytes: 1 * GB, label: '1 GB' },
		{ bytes: 2 * GB, label: '2 GB' }
	];

	const options = PRESETS.map((preset) => ({ value: String(preset.bytes), label: preset.label }));
</script>

<span class="size-threshold">
	<span class="caption" aria-hidden="true">{t('At least')}</span>
	<Select
		value={String(minSizeBytes)}
		{options}
		ariaLabel={t('Minimum file size')}
		onChange={(value) => onChange(Number(value))}
	/>
</span>

<style>
	.size-threshold {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
	}

	.caption {
		font-size: var(--text-sm);
		color: var(--color-ink-muted);
		white-space: nowrap;
	}
</style>
